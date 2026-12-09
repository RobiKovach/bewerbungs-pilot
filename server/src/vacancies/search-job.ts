import { backOnline } from './offline.js';
import crypto from 'node:crypto';
import type { ErrorCode, FilterReason, Language, Profile, SearchState, SearchWarning, TitleRun, Vacancy, WishesData } from '@bp/shared';
import { CorruptJsonError, readJson, writeJsonAtomic } from '../data/atomic.js';
import { AppError } from '../errors.js';
import type { LlmQueue } from '../llm/queue.js';
import type { Logger } from '../log.js';
import { fitsWishes, type Companies } from './companies.js';
import { findDuplicate } from './dedup.js';
import { filterHits } from './filter.js';
import { isFullyRemote } from './remote-check.js';
import type { RemoteRejects } from './remote-rejects.js';
import type { OfferKind, SearchQuery, SourceDetails, SourceHit, VacancySource, WorkTime } from './sources/types.js';
import type { VacancyStore } from './store.js';
import { SCORE_BATCH, scoreTask, toScores, type ScoreInput, type ScoreOutput } from './tasks/score.js';

export const MAX_QUERIES = 30;
export const MAX_NEW_PER_SEARCH = 50;
export const MAX_STALE_CHECKS = 100;
/** Texts of Germany-wide remote offers read per search for the full-remote check (0.19.0); not part of maxNew. */
export const MAX_REMOTE_DETAILS = 40;
/**
 * Remote queries across Germany per search (0.19.0), counted apart from MAX_QUERIES so many titles and kinds near the city
 * cannot crowd them out; only for job offers ("work"), unless the wish is remote only (then they are the whole search).
 */
export const MAX_REMOTE_QUERIES = 15;
const WORK_TIMES: readonly WorkTime[] = ['fulltime', 'parttime', 'minijob'];

export function assertWishesComplete(w: WishesData): void {
  const titles = w.jobTitles.some((t) => t.trim());
  const where = w.locations.some((l) => l.trim()) || w.remote === 'remote';
  if (!titles || !where) throw new AppError('WISHES_INCOMPLETE', `titles=${titles} where=${where}`);
}

const cleanTitles = (w: WishesData) => [...new Set(w.jobTitles.map((t) => t.trim()).filter(Boolean))];

export function planQueries(w: WishesData, publishedWithinDays: number): { queries: SearchQuery[]; truncated: boolean } {
  const titles = cleanTitles(w);
  const places: (string | null)[] = w.remote === 'remote' ? [] : [...new Set(w.locations.map((l) => l.trim()).filter(Boolean))];
  // 0.19.0: remote offers from all of Germany, after the city queries, with their own cap.
  const remoteDe = w.remote !== 'onsite';
  const workTimes = WORK_TIMES.filter((t) => w.employmentTypes.includes(t));
  const kinds: OfferKind[] = [];
  if (workTimes.length > 0 || !w.employmentTypes.some((t) => t === 'apprenticeship' || t === 'internship')) kinds.push('work');
  if (w.employmentTypes.includes('apprenticeship')) kinds.push('apprenticeship');
  if (w.employmentTypes.includes('internship')) kinds.push('internship');
  const city: SearchQuery[] = [];
  const remote: SearchQuery[] = [];
  const add = (jobTitle: string, location: string | null, kind: OfferKind, isRemote: boolean) => (isRemote ? remote : city).push({
    jobTitle, location, radiusKm: location === null ? null : w.radiusKm, kind, workTimes: kind === 'work' ? workTimes : [],
    publishedWithinDays, includeTemporaryAgencies: w.includeTemporaryAgencies, remoteDe: isRemote,
  });
  for (const jobTitle of titles) for (const location of places) for (const kind of kinds) add(jobTitle, location, kind, false);
  const remoteKinds = places.length > 0 && kinds.includes('work') ? ['work' as const] : kinds;
  if (remoteDe) for (const jobTitle of titles) for (const kind of remoteKinds) add(jobTitle, null, kind, true);
  const remoteCap = places.length > 0 ? MAX_REMOTE_QUERIES : MAX_QUERIES;
  return { queries: [...city.slice(0, MAX_QUERIES), ...remote.slice(0, remoteCap)], truncated: city.length > MAX_QUERIES || remote.length > remoteCap };
}

/**
 * The new offers one search takes: round-robin over the job titles (1st title's first offer, 2nd title's first, …),
 * so with several titles the first one cannot fill every slot. A title with fewer offers drops out of the rotation;
 * within one title the order stays as the source returned it. `titleOf` is the title whose query found the offer first.
 */
export function takeFairly<T>(passed: readonly T[], titleOf: (h: T) => string, titles: readonly string[], limit: number): T[] {
  const groups = new Map<string, T[]>(titles.map((t) => [t, []]));
  for (const h of passed) {
    const t = titleOf(h);
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t)!.push(h);
  }
  const lists = [...groups.values()];
  const out: T[] = [];
  for (let i = 0; out.length < limit && lists.some((l) => i < l.length); i++) {
    for (const l of lists) if (i < l.length && out.length < limit) out.push(l[i]);
  }
  return out;
}

/** The group of the followed companies beside the job titles (which are trimmed, so never start with a line break). */
const COMPANIES = '\ncompanies';

function removedByBoard(v: Vacancy): void {
  if (v.status === 'new') v.status = 'stale';
  else if (v.status === 'favorite') { v.offline = true; v.offlineHow = 'board'; }
}


/** Pasted-link favourites checked per search (0.17.0): each check opens the page in the browser. */
export const MAX_PAGE_CHECKS = 10;

export function idleState(): SearchState {
  return {
    state: 'idle', phase: null, found: 0, filteredOut: {}, afterFilter: 0, toScore: 0, scored: 0, moreAvailable: 0,
    warnings: [], error: null, startedAt: null, finishedAt: null, titleRuns: [],
  };
}

/**
 * The days in a row each title brought nothing new, after one more finished search. Only titles in `searched` (queried
 * without an error) count, at most once a day; a title no longer wished for is forgotten.
 */
export function nextTitleRuns(old: readonly TitleRun[], wished: readonly string[], searched: ReadonlySet<string>, withNew: ReadonlySet<string>, day: string): TitleRun[] {
  return wished.flatMap((title) => {
    const before = old.find((r) => r.title === title);
    if (!searched.has(title)) return before ? [before] : [];
    if (withNew.has(title)) return [{ title, runs: 0, day }];
    if (before?.day === day) return [before];
    return [{ title, runs: (before?.runs ?? 0) + 1, day }];
  });
}

export interface SearchJobDeps {
  store: VacancyStore; source: VacancySource; queue: LlmQueue; logger: Logger;
  profile: () => Profile; language: () => Language; publishedWithinDays: () => number;
  stateFile: string;
  /** The followed companies' own boards (0.14.0). */
  companies?: Pick<Companies, 'readAll'>;
  newId?: () => string; now?: () => Date;
  /** Pause between two details requests (ms). Default 300; tests pass 0. */
  pauseMs?: number;
  /** Is a pasted-link offer still online (0.17.0, the batch's page check)? Absent = such offers are not checked. */
  online?: (v: Vacancy, signal: AbortSignal) => Promise<'online' | 'gone' | 'unknown'>;
  /** The person sent or submitted an application for this vacancy: its page is not checked (0.17.0). */
  applied?: (vacancyId: string) => boolean;
  /**
   * Is the background browser free (no company research running or waiting)? A page check waits for the same browser
   * lane, and would hold the search for minutes for nothing (0.17.0 final review I2). Absent = always free.
   */
  browserFree?: () => boolean;
  /** Remote offers the full-remote check turned down (0.19.0). Absent = nothing remembered. */
  remoteRejects?: Pick<RemoteRejects, 'has' | 'add'>;
}

/** AI errors that end the whole scoring phase instead of failing one batch. */
const STOPS_SCORING: ReadonlySet<ErrorCode> = new Set<ErrorCode>(['LLM_LIMIT', 'LLM_NOT_CHOSEN', 'LLM_NOT_INSTALLED', 'LLM_NOT_LOGGED_IN']);

const isCancel = (err: unknown, signal: AbortSignal) => signal.aborted || (err instanceof AppError && err.code === 'LLM_CANCELLED');

/** Finds, filters, stores and scores offers in the background (spec, section 3). One search at a time. */
export class SearchJob {
  private current: SearchState = idleState();
  private ctrl: AbortController | null = null;
  private running: Promise<void> = Promise.resolve();
  /** Cards created by the current run, in order. */
  private created: string[] = [];
  private readonly newId: () => string;
  private readonly now: () => Date;
  private readonly pauseMs: number;
  private pageChecks: Pick<SearchJobDeps, 'online' | 'applied' | 'browserFree'>;

  constructor(private readonly d: SearchJobDeps) {
    this.newId = d.newId ?? (() => crypto.randomUUID());
    this.now = d.now ?? (() => new Date());
    this.pauseMs = d.pauseMs ?? 300;
    this.pageChecks = { online: d.online, applied: d.applied, browserFree: d.browserFree };
  }

  init(): void {
    let saved: SearchState | null = null;
    try {
      saved = readJson<SearchState>(this.d.stateFile);
    } catch (err) {
      if (!(err instanceof CorruptJsonError)) throw err;
      this.d.logger.warn('search_state_corrupt', {});
    }
    this.current = saved && typeof saved === 'object' && typeof saved.state === 'string' ? { ...idleState(), ...saved } : idleState();
    if (!isTitleRuns(this.current.titleRuns)) this.current.titleRuns = [];
    if (this.current.state === 'running') {
      this.current = { ...this.current, state: 'interrupted', phase: null, finishedAt: this.stamp() };
      this.persist();
    }
    const pending = this.d.store.list().filter((v) => v.scoreState === 'pending').map((v) => v.id);
    this.d.store.updateMany(pending, (v) => { v.scoreState = 'notScored'; });
    this.d.store.compactHidden();
  }

  state(): SearchState {
    return structuredClone(this.current);
  }

  /** `maxNew`: the most offers taken in; `automatic`: the daily search (its result is announced until seen). */
  start(opts: { maxNew?: number; automatic?: boolean } = {}): void {
    if (this.current.state === 'running') throw new AppError('SEARCH_ALREADY_RUNNING', 'a search is running');
    assertWishesComplete(this.d.profile().sections.wishes.data);
    this.ctrl = new AbortController();
    this.created = [];
    this.set({ ...idleState(), state: 'running', startedAt: this.stamp(), titleRuns: this.current.titleRuns ?? [], automatic: opts.automatic === true });
    this.d.logger.info('search_started', {});
    this.running = this.run(this.ctrl.signal, opts.maxNew ?? MAX_NEW_PER_SEARCH).catch((err: unknown) => this.finishWithError(err, this.ctrl?.signal));
  }

  /** The person has seen (or closed) the result of that daily search. */
  seen(startedAt: string | null): void {
    if (this.current.automatic && this.current.startedAt === startedAt && this.current.state !== 'running') this.set({ automatic: false });
  }

  stop(): void {
    this.ctrl?.abort();
  }

  whenIdle(): Promise<void> {
    return this.running;
  }

  private async run(signal: AbortSignal, maxNew: number): Promise<void> {
    this.d.store.compactHidden();
    const profile = this.d.profile();
    const wishes = profile.sections.wishes.data;
    const warnings = new Set<SearchWarning>();

    // 1. Queries
    this.set({ phase: 'querying' });
    const { queries, truncated } = planQueries(wishes, this.d.publishedWithinDays());
    if (truncated) warnings.add('tooManyQueries');
    const hits = new Map<string, SourceHit>();
    const titleOf = new Map<string, string>();
    const failedTitles = new Set<string>();
    let failures = 0;
    let lastError: unknown = null;
    // 0.19.0: which offers a city query found, and which the Germany-wide remote search.
    const cityIds = new Set<string>();
    const remoteFound = new Set<string>();
    for (const q of queries) {
      try {
        for (const h of await this.d.source.search(q, signal)) {
          (q.remoteDe ? remoteFound : cityIds).add(h.sourceId);
          if (!hits.has(h.sourceId)) { hits.set(h.sourceId, h); titleOf.set(h.sourceId, q.jobTitle); }
        }
      } catch (err) {
        if (isCancel(err, signal)) throw err;
        failures++;
        failedTitles.add(q.jobTitle);
        lastError = err;
        warnings.add('someQueriesFailed');
        this.d.logger.warn('search_query_failed', { code: err instanceof AppError ? err.code : 'UNKNOWN' });
      }
    }
    // Offers already in the list are not read again (SmartRecruiters reads a text per offer).
    const known = new Set(this.d.store.list().map((v) => v.sourceId).filter(Boolean));
    const feeds = await this.d.companies?.readAll(signal, (o) => fitsWishes(o, wishes) && !known.has(o.sourceId)) ?? { offers: [], readKeys: [], failed: 0, listed: [] };
    if (feeds.failed > 0) warnings.add('someCompaniesFailed');
    // Arbeitsagentur is down, but at least one company could be read: the search goes on with that.
    if (queries.length > 0 && failures === queries.length && feeds.readKeys.length === 0) throw lastError;
    const onBoard = new Set(feeds.listed);
    const companyOffers = new Map(feeds.offers.filter((o) => fitsWishes(o, wishes)).map((o) => [o.sourceId, o]));
    for (const [id, o] of companyOffers) { hits.set(id, o); titleOf.set(id, COMPANIES); }

    // An offer a city query also found is a city offer: no text check, no remote mark.
    const remoteOnly = new Set([...remoteFound].filter((id) => !cityIds.has(id) && !companyOffers.has(id)));

    // 2. Filter + limit
    const { passed, rejected } = filterHits([...hits.values()], profile, this.d.store.list(), { remoteOnly });
    const filteredOut: Partial<Record<FilterReason, number>> = {};
    for (const r of rejected) filteredOut[r.reason] = (filteredOut[r.reason] ?? 0) + 1;
    this.set({ phase: 'details' });
    // By turns across the titles (final review I3): the first title's remote offers cannot take the whole budget.
    const remoteFirst = takeFairly(passed.filter((h) => remoteOnly.has(h.sourceId)), (h) => titleOf.get(h.sourceId) ?? '', [...new Set(queries.map((q) => q.jobTitle))], Infinity);
    const remote = await this.checkRemote(remoteFirst, remoteOnly, filteredOut, warnings, signal);
    const kept = passed.filter((h) => !remoteOnly.has(h.sourceId) || remote.checked.has(h.sourceId));
    const titles = [...new Set(queries.map((q) => q.jobTitle))];
    const take = takeFairly(kept, (h) => titleOf.get(h.sourceId) ?? '', companyOffers.size > 0 ? [...titles, COMPANIES] : titles, maxNew);
    let toScore = take.length;
    this.set({ found: hits.size, filteredOut, afterFilter: kept.length, toScore, moreAvailable: kept.length - take.length + remote.waiting, warnings: [...warnings] });

    // 3. Texts → cards
    this.set({ phase: 'details' });
    for (const [i, h] of take.entries()) {
      // A company's board already gave the whole text.
      const fromCompany = companyOffers.get(h.sourceId);
      // A company's board, or the remote check, already gave the text.
      const own = fromCompany ?? remote.checked.get(h.sourceId);
      if (!own && i > 0 && this.pauseMs > 0) await pause(this.pauseMs, signal);
      if (signal.aborted) throw new AppError('LLM_CANCELLED', 'search stopped', 'cancelledByUser');
      let full;
      try {
        full = own ?? await this.d.source.details(h.sourceId, signal);
      } catch (err) {
        if (isCancel(err, signal)) throw err;
        warnings.add('someQueriesFailed');
        full = null;
      }
      if (!full || findDuplicate(this.d.store.list(), full)) {
        toScore--;
        this.set({ toScore, warnings: [...warnings] });
        continue;
      }
      let card;
      try {
        card = this.d.store.add(this.cardFrom(full, fromCompany ? 'company' : 'arbeitsagentur', remoteOnly.has(h.sourceId)), full.text);
      } catch (err) {
        if (isCancel(err, signal)) throw err;
        toScore--;
        warnings.add('someQueriesFailed');
        this.d.logger.warn('search_offer_skipped', { code: err instanceof AppError ? err.code : 'UNKNOWN' });
        this.set({ toScore, warnings: [...warnings] });
        continue;
      }
      this.created.push(card.id);
    }

    // 4. Scores
    this.set({ phase: 'scoring' });
    let scored = 0;
    for (let i = 0; i < this.created.length; i += SCORE_BATCH) {
      const ids = this.created.slice(i, i + SCORE_BATCH);
      const batch = ids.map((id) => this.d.store.get(id)).filter((v): v is Vacancy => v !== undefined && v.scoreState === 'pending');
      if (batch.length > 0) await this.scoreBatch(batch, profile, signal);
      scored += ids.length;
      this.set({ scored });
    }

    // 5. Removed offers
    this.set({ phase: 'staleCheck' });
    const back = this.d.store.list().filter((v) => v.offline && v.sourceId && (hits.has(v.sourceId) || onBoard.has(v.sourceId))).map((v) => v.id);
    this.d.store.updateMany(back, backOnline);
    const gone = this.d.store.list()
      .filter((v) => v.source === 'company' && v.sourceId && !onBoard.has(v.sourceId) && feeds.readKeys.some((k) => v.sourceId?.startsWith(k))).map((v) => v.id);
    this.d.store.updateMany(gone, removedByBoard);
    const createdSet = new Set(this.created);
    const candidates = this.d.store.list()
      .filter((v) => (v.status === 'new' || v.status === 'favorite') && v.source === 'arbeitsagentur' && v.sourceId && !hits.has(v.sourceId) && !createdSet.has(v.id))
      // Favourites first: that is where a removed offer costs the person an application.
      .sort((a, b) => Number(b.status === 'favorite') - Number(a.status === 'favorite') || a.foundAt.localeCompare(b.foundAt))
      .slice(0, MAX_STALE_CHECKS);
    for (const [i, v] of candidates.entries()) {
      if (i > 0 && this.pauseMs > 0) await pause(this.pauseMs, signal);
      try {
        const online = await this.d.source.isOnline(v.sourceId as string, signal);
        // A favourite stays where the person put it, only marked; a new offer moves to "removed".
        if (!online) {
          this.d.store.updateMany([v.id], removedByBoard);
        } else if (v.offline) this.d.store.updateMany([v.id], backOnline);
      } catch (err) {
        if (isCancel(err, signal)) throw err;
        warnings.add('staleCheckFailed');
      }
    }
    await this.checkPastedLinks(signal);

    const searched = new Set(titles.filter((t) => !failedTitles.has(t)));
    const withNew = new Set(kept.map((h) => titleOf.get(h.sourceId) ?? ''));
    const titleRuns = nextTitleRuns(this.current.titleRuns ?? [], cleanTitles(wishes), searched, withNew, this.stamp().slice(0, 10));
    this.set({ state: 'done', phase: null, warnings: [...warnings], finishedAt: this.stamp(), titleRuns });
    this.d.logger.info('search_finished', { found: hits.size, toScore, scored });
  }

  /**
   * Pasted-link favourites (0.17.0): the batch's page check, at most MAX_PAGE_CHECKS, oldest check first. A guess, so
   * `gone` only marks (offlineHow 'page') and never hides; `unknown` and a failing check change nothing, quietly.
   */
  private async checkPastedLinks(signal: AbortSignal): Promise<void> {
    const online = this.pageChecks.online;
    if (!online) return;
    const applied = this.pageChecks.applied;
    const due = this.d.store.list()
      .filter((v) => v.status === 'favorite' && v.source === 'manual' && v.url !== '' && v.initiative !== true && !applied?.(v.id))
      // In turn (final review I4): never checked first, then the longest unchecked.
      .sort((a, b) => (a.pageCheckedAt ?? '').localeCompare(b.pageCheckedAt ?? ''))
      .slice(0, MAX_PAGE_CHECKS);
    for (const [i, v] of due.entries()) {
      // Checked before each page: the browser lane may have been taken meanwhile; the rest waits for the next search.
      if (this.pageChecks.browserFree?.() === false) break;
      if (i > 0 && this.pauseMs > 0) await pause(this.pauseMs, signal);
      let result: 'online' | 'gone' | 'unknown';
      try {
        result = await online(v, signal);
      } catch (err) {
        if (isCancel(err, signal)) throw err;
        result = 'unknown';
      }
      const checkedAt = new Date().toISOString();
      this.d.store.updateMany([v.id], (x) => { x.pageCheckedAt = checkedAt; });
      if (result === 'gone') this.d.store.updateMany([v.id], (x) => { x.offline = true; x.offlineHow = 'page'; });
      // Decided on the card as it is now, not as read before the check (0.17.1, M6): a mark set meanwhile goes too.
      else if (result === 'online') this.d.store.updateMany([v.id], (x) => { if (x.offline) backOnline(x); });
    }
  }

  /** The page check and the "applied" test for pasted-link favourites, given once the app's page reader exists. */
  usePageChecks(checks: Pick<SearchJobDeps, 'online' | 'applied' | 'browserFree'>): void {
    this.pageChecks = { ...checks };
  }

  private async scoreBatch(batch: Vacancy[], profile: Profile, signal: AbortSignal): Promise<void> {
    const inputs: ScoreInput[] = batch.map((v) => ({
      id: v.id, title: v.title, company: v.company, locations: v.locations, remote: v.remote, employment: v.employment,
      salaryText: v.salaryText, text: this.d.store.readText(v.id) ?? '',
    }));
    const ids = batch.map((v) => v.id);
    try {
      const language = this.d.language();
      const r = await this.d.queue.runTagged<ScoreOutput>(scoreTask(inputs, profile, language), signal);
      const scores = toScores(r.value, ids, this.stamp(), r.provider, language);
      this.d.store.updateMany(ids, (v) => {
        const s = scores.get(v.id);
        v.score = s ?? null;
        v.scoreState = s ? 'scored' : 'failed';
      });
    } catch (err) {
      if (isCancel(err, signal)) throw err;
      // Neither comes back during this search: stop instead of burning the next batches (spec §8). finishWithError
      // marks the cards still pending (this batch included) as notScored and keeps the code for the page.
      if (err instanceof AppError && STOPS_SCORING.has(err.code)) throw err;
      this.d.logger.warn('search_batch_failed', { code: err instanceof AppError ? err.code : 'UNKNOWN', size: ids.length });
      this.d.store.updateMany(ids, (v) => { v.scoreState = 'failed'; });
    }
  }

  /**
   * Germany-wide remote offers (0.19.0): their text is read here, in a budget of its own (not maxNew), and only the
   * (almost) fully remote ones go on. Turned-down offers are remembered; unreadable or over-budget ones just wait.
   */
  private async checkRemote(
    passed: readonly SourceHit[], remoteOnly: ReadonlySet<string>, filteredOut: Partial<Record<FilterReason, number>>,
    warnings: Set<SearchWarning>, signal: AbortSignal,
  ): Promise<{ checked: Map<string, SourceDetails>; waiting: number }> {
    const checked = new Map<string, SourceDetails>();
    const turnedDown: string[] = [];
    let read = 0;
    let waiting = 0;
    const no = () => { filteredOut.notFullyRemote = (filteredOut.notFullyRemote ?? 0) + 1; };
    try {
      for (const h of passed) {
        if (!remoteOnly.has(h.sourceId)) continue;
        if (this.d.remoteRejects?.has(h.sourceId)) { no(); continue; }
        if (read >= MAX_REMOTE_DETAILS) { waiting++; continue; }
        if (read > 0 && this.pauseMs > 0) await pause(this.pauseMs, signal);
        if (signal.aborted) throw new AppError('LLM_CANCELLED', 'search stopped', 'cancelledByUser');
        read++;
        let full: SourceDetails | null = null;
        try {
          full = await this.d.source.details(h.sourceId, signal);
        } catch (err) {
          if (isCancel(err, signal)) throw err;
          warnings.add('someQueriesFailed');
        }
        if (!full) continue;
        if (isFullyRemote(full.title, full.text, full.remote)) checked.set(h.sourceId, full);
        else { turnedDown.push(h.sourceId); no(); }
      }
    } finally {
      this.d.remoteRejects?.add(turnedDown);
    }
    return { checked, waiting };
  }

  private cardFrom(h: SourceDetails, source: Vacancy['source'], remoteDe = false): Vacancy {
    return {
      ...(remoteDe ? { remoteDe: true as const } : {}),
      id: this.newId(), source, sourceId: h.sourceId, addedManually: false, title: h.title, company: h.company,
      locations: h.locations, remote: h.remote, employment: h.employment, salaryText: h.salaryText, publishedAt: h.publishedAt,
      foundAt: this.stamp(), url: h.url, contact: null, hasText: false, status: 'new', scoreState: 'pending', score: null, hiddenAt: null,
      ...(h.partnerUrl ? { partnerUrl: h.partnerUrl } : {}),
    };
  }

  private finishWithError(err: unknown, signal: AbortSignal | undefined): void {
    const pending = this.created.filter((id) => this.d.store.get(id)?.scoreState === 'pending');
    try {
      this.d.store.updateMany(pending, (v) => { v.scoreState = 'notScored'; });
    } catch (e) {
      this.d.logger.error('search_cleanup_failed', { message: String(e) });
    }
    if (signal && isCancel(err, signal)) {
      this.set({ state: 'stopped', phase: null, finishedAt: this.stamp() });
      this.d.logger.info('search_stopped', {});
      return;
    }
    const code = err instanceof AppError ? err.code : 'UNKNOWN';
    // Capped and kept only in the persisted/returned state, never in the log: validation errors echo card data
    // (see toHit's clipping comment), so a log line must carry the code only.
    const detailsForLog = (err instanceof AppError ? err.detailsForLog : String(err)).slice(0, 300);
    this.set({ state: 'failed', phase: null, error: { code, detailsForLog }, finishedAt: this.stamp() });
    this.d.logger.error('search_failed', { code });
  }

  private set(patch: Partial<SearchState>): void {
    this.current = { ...this.current, ...patch };
    this.persist();
  }

  private persist(): void {
    try {
      writeJsonAtomic(this.d.stateFile, this.current);
    } catch (err) {
      this.d.logger.warn('search_state_write_failed', { message: String(err) });
    }
  }

  private stamp(): string {
    return this.now().toISOString();
  }
}

function isTitleRuns(x: unknown): x is TitleRun[] {
  return Array.isArray(x) && x.every((r: unknown) => {
    const t = r as Partial<TitleRun> | null;
    return typeof t === 'object' && t !== null && typeof t.title === 'string' && typeof t.runs === 'number' && typeof t.day === 'string';
  });
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}
