import { backOnline } from '../vacancies/offline.js';
import crypto from 'node:crypto';
import type { ApplicationStatus, Batch, BatchItem, BatchItemState, BatchView, ErrorCode, Profile, Vacancy } from '@bp/shared';
import type { ApplicationJob } from '../applications/job.js';
import { detectLanguage, englishBelowB2 } from '../applications/language.js';
import { assertPackageReady } from '../applications/readiness.js';
import type { ApplicationStore } from '../applications/store.js';
import { AppError } from '../errors.js';
import type { Logger } from '../log.js';
import type { ResearchJob } from '../research/job.js';
import type { VacancyStore } from '../vacancies/store.js';
import type { OnlineResult } from './online.js';
import { BATCH_SCHEMA_VERSION, type BatchStore } from './store.js';

/** At most this many offers waiting or being prepared (spec 0.16.0, 7.1; Robert 2026-11-27). */
export const BATCH_LIMIT = 10;

const ACTIVE: readonly BatchItemState[] = ['waiting', 'checking', 'researching', 'writing'];
const WORKING: readonly BatchItemState[] = ['checking', 'researching', 'writing'];
/**
 * Problems that would fail every next offer the same way: the batch stops, like the search's scoring (spec 7.2) — the
 * AI ones, and since 0.16.1 no browser for the PDFs and a profile that is no longer ready (one message, not ten).
 */
const STOP_CODES: readonly ErrorCode[] = ['LLM_LIMIT', 'LLM_NOT_CHOSEN', 'LLM_NOT_LOGGED_IN', 'LLM_NOT_INSTALLED', 'BROWSER_MISSING', 'PROFILE_NOT_READY'];
/** Items that still need the person's decision: a new batch keeps them (0.16.1). */
const UNDECIDED: readonly BatchItemState[] = ['offline', 'failed'];
/** A package in one of these has left: the queue shows it as sent. */
const LEFT: ReadonlySet<ApplicationStatus> = new Set(['sent', 'submitted', 'interview', 'rejected', 'offer', 'withdrawn']);
const BUSY_POLL_MS = 100;

export interface BatchJobDeps {
  store: BatchStore;
  vacancies: Pick<VacancyStore, 'get' | 'update' | 'readText'>;
  applications: Pick<ApplicationStore, 'editableByVacancy' | 'list'>;
  packages: Pick<ApplicationJob, 'runForBatch' | 'busyForBatch' | 'whenIdle'>;
  research: Pick<ResearchJob, 'enqueue' | 'whenDone'>;
  online: (v: Vacancy, signal: AbortSignal) => Promise<OnlineResult>;
  profile: () => Profile;
  logger: Logger;
  newId?: () => string;
  now?: () => Date;
}

const codeOf = (err: unknown): ErrorCode => (err instanceof AppError ? err.code : 'UNKNOWN');
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The batch (spec 0.16.0, 7.2–7.3): one offer at a time, in the order ticked — still online? → favourite → company
 * research → package. Its state is on disk after every step, so a closed tab or a restart goes on where it stopped.
 * It never approves, never sends and never opens the Arbeitsagentur captcha window.
 */
export class BatchJob {
  private loop: Promise<void> | null = null;
  /** The offer being worked on right now. */
  private current: string | null = null;
  private ctrl = new AbortController();
  private readonly newId: () => string;
  private readonly now: () => Date;

  constructor(private readonly d: BatchJobDeps) {
    this.newId = d.newId ?? (() => crypto.randomUUID());
    this.now = d.now ?? (() => new Date());
  }

  /** At start-up: a step cut off by the restart runs again from step 1 (every step is safe to repeat). */
  init(): void {
    const b = this.d.store.get();
    if (!b) return;
    let changed = false;
    for (const item of b.items) if (WORKING.includes(item.state)) { item.state = 'waiting'; changed = true; }
    if (changed) this.d.store.save(b);
    this.kick();
  }

  running(): boolean {
    return this.current !== null;
  }

  view(): BatchView {
    const b = this.d.store.get();
    if (!b) return { batch: null };
    const packages = new Map(this.d.applications.list().map((p) => [p.id, p.status]));
    let changed = false;
    for (const item of b.items) {
      if (item.state !== 'ready' || !item.applicationId) continue;
      const status = packages.get(item.applicationId);
      const next: BatchItemState | null = status === undefined ? 'skipped' : LEFT.has(status) ? 'sent' : null;
      if (next) { item.state = next; changed = true; }
    }
    if (changed) this.d.store.save(b);
    return { batch: { ...b, running: this.running() } };
  }

  add(vacancyIds: string[]): BatchView {
    assertPackageReady(this.d.profile());
    for (const id of vacancyIds) {
      const v = this.d.vacancies.get(id);
      if (!v || v.status === 'hidden') throw new AppError('BAD_REQUEST', `vacancy ${id} cannot be prepared`);
    }
    let b = this.view().batch as Batch | null;
    // Everything of the last batch is done: the new ticks start a fresh one, which keeps the offers that still need a
    // decision (gone from the board, could not be prepared) so their lines are not lost.
    if (b && !b.items.some((i) => ACTIVE.includes(i.state) || i.state === 'ready')) {
      const keep = b.items.filter((i) => UNDECIDED.includes(i.state));
      b = keep.length > 0 ? { ...b, id: this.newId(), createdAt: this.now().toISOString(), items: keep, paused: null } : null;
    }
    const known = new Set(b?.items.map((i) => i.vacancyId) ?? []);
    const fresh = [...new Set(vacancyIds)].filter((id) => !known.has(id));
    const active = b?.items.filter((i) => ACTIVE.includes(i.state)).length ?? 0;
    if (active + fresh.length > BATCH_LIMIT) throw new AppError('CONFLICT', `${active} + ${fresh.length} > ${BATCH_LIMIT}`, 'batchFull');
    if (fresh.length > 0) {
      const next: Batch = b ? { ...b } : { schemaVersion: BATCH_SCHEMA_VERSION, id: this.newId(), createdAt: this.now().toISOString(), items: [], paused: null };
      next.items = [...next.items, ...fresh.map((vacancyId): BatchItem => ({ vacancyId, state: 'waiting', applicationId: null, error: null, note: null }))];
      this.d.store.save(next);
      this.kick();
    }
    return this.view();
  }

  /** The current step finishes; nothing new starts until resume. */
  stop(): BatchView {
    this.change((b) => { if (b.items.some((i) => ACTIVE.includes(i.state))) b.paused = 'stopped'; });
    return this.view();
  }

  resume(): BatchView {
    this.change((b) => {
      b.paused = null;
      for (const i of b.items) if (i.state === 'waiting') i.error = null;
    });
    this.kick();
    return this.view();
  }

  skip(vacancyId: string): BatchView {
    this.changeItem(vacancyId, ['ready', 'failed', 'offline', 'waiting'], (i) => { i.state = 'skipped'; });
    return this.view();
  }

  retry(vacancyId: string): BatchView {
    this.changeItem(vacancyId, ['failed'], (i) => { i.state = 'waiting'; i.error = null; });
    this.kick();
    return this.view();
  }

  createAnyway(vacancyId: string): BatchView {
    this.changeItem(vacancyId, ['offline'], (i) => { i.state = 'waiting'; i.force = true; });
    this.kick();
    return this.view();
  }

  /** "Done" on the summary: only when nothing waits, runs or waits for review. */
  clear(): BatchView {
    const b = this.view().batch;
    if (!b) return { batch: null };
    if (b.items.some((i) => ACTIVE.includes(i.state) || i.state === 'ready')) throw new AppError('CONFLICT', 'the batch is not finished', 'batchRunning');
    this.d.store.remove();
    return { batch: null };
  }

  /** Stops what runs now (the app is closing); the next start goes on from the file. */
  abort(): void {
    this.ctrl.abort();
    this.ctrl = new AbortController();
  }

  async whenIdle(): Promise<void> {
    while (this.loop) await this.loop;
  }

  private kick(): void {
    if (this.loop) return;
    this.loop = this.runLoop().finally(() => {
      this.loop = null;
      // Something was added in the moment the loop was ending.
      const b = this.d.store.get();
      if (b && !b.paused && b.items.some((i) => i.state === 'waiting')) this.kick();
    });
  }

  private async runLoop(): Promise<void> {
    for (;;) {
      const b = this.d.store.get();
      if (!b || b.paused) return;
      const item = b.items.find((i) => i.state === 'waiting');
      if (!item) return;
      await this.runItem(item.vacancyId);
    }
  }

  private async runItem(id: string): Promise<void> {
    this.current = id;
    try {
      const v = this.d.vacancies.get(id);
      if (!v || v.status === 'hidden') { this.setItem(id, { state: 'skipped' }); return; }
      if (!this.item(id)?.force) {
        this.setItem(id, { state: 'checking' });
        const online = await this.d.online(v, this.ctrl.signal);
        // Hidden by the person while it was checked: that wins (0.16.1).
        if (this.skippedIfHidden(id)) return;
        if (online === 'gone') {
          // The person chose it: it stays a favourite with the "removed from the board" mark, so "Create anyway" works.
          this.d.vacancies.update(id, (x) => { x.status = 'favorite'; x.offline = true; x.offlineHow = x.source === 'manual' ? 'page' : 'board'; });
          this.setItem(id, { state: 'offline' });
          return;
        }
        // Its own check found it online: an earlier "removed" mark was wrong or is out of date (final review I1).
        if (online === 'online') this.d.vacancies.update(id, backOnline);
      }
      if (this.backToWaitingIfStopped(id)) return;
      this.d.vacancies.update(id, (x) => { x.status = 'favorite'; });
      if (!(await this.research(id))) return;
      if (this.backToWaitingIfStopped(id)) return;
      await this.writePackage(id, v);
      // Hidden while the package was written: the package stays under "Applications", but not in the review queue.
      if (this.item(id)?.state === 'ready') this.skippedIfHidden(id);
    } catch (err) {
      this.d.logger.warn('batch.item_failed', { code: codeOf(err) });
      this.setItem(id, { state: 'failed', error: codeOf(err) });
    } finally {
      this.current = null;
    }
  }

  /** false = the item ended here (gone meanwhile or the batch stopped on an AI problem). */
  private async research(id: string): Promise<boolean> {
    const card = this.d.vacancies.get(id);
    if (card?.research?.state === 'done') return true;
    this.setItem(id, { state: 'researching' });
    // Queued or running already (a pasted link starts its research when added): wait for it, never start it again —
    // starting again would stop a running one.
    const pending = card?.research?.state === 'queued' || card?.research?.state === 'running';
    if (!pending) this.d.research.enqueue(id);
    await this.d.research.whenDone(id);
    const after = this.d.vacancies.get(id);
    if (!after || after.status === 'hidden') { this.setItem(id, { state: 'skipped' }); return false; }
    const code = after.research?.state === 'failed' ? after.research.error : null;
    if (code && STOP_CODES.includes(code)) { this.pauseWith(id, code); return false; }
    // Any other research problem: the package is written without the facts.
    return true;
  }

  private async writePackage(id: string, v: Vacancy): Promise<void> {
    this.setItem(id, { state: 'writing' });
    const existing = this.d.applications.editableByVacancy(id);
    if (existing) { this.setItem(id, { state: 'ready', applicationId: existing.id, error: null }); return; }
    // Anything the person started goes first (spec 7.2): wait until the package job is free.
    while (this.d.packages.busyForBatch()) {
      await this.d.packages.whenIdle();
      await sleep(BUSY_POLL_MS);
    }
    const text = this.d.vacancies.readText(id) ?? '';
    const language = detectLanguage(text || v.title);
    const out = await this.d.packages.runForBatch({ vacancyId: id, language });
    if (out.kind === 'preempted') { this.setItem(id, { state: 'waiting' }); return; }
    if (out.kind === 'failed') {
      if (STOP_CODES.includes(out.code)) { this.pauseWith(id, out.code); return; }
      const made = out.code === 'PACKAGE_EXISTS' ? this.d.applications.editableByVacancy(id) : undefined;
      if (made) { this.setItem(id, { state: 'ready', applicationId: made.id, error: null }); return; }
      this.setItem(id, { state: 'failed', error: out.code });
      return;
    }
    const lowEnglish = language === 'en' && englishBelowB2(this.d.profile().sections.languages.data.items);
    this.setItem(id, { state: 'ready', applicationId: out.applicationId, error: null, note: lowEnglish ? 'englishBelowB2' : null });
  }

  private skippedIfHidden(id: string): boolean {
    const v = this.d.vacancies.get(id);
    if (v && v.status !== 'hidden') return false;
    this.setItem(id, { state: 'skipped' });
    return true;
  }

  private backToWaitingIfStopped(id: string): boolean {
    if (this.d.store.get()?.paused !== 'stopped') return false;
    this.setItem(id, { state: 'waiting' });
    return true;
  }

  private pauseWith(id: string, code: ErrorCode): void {
    this.change((b) => {
      b.paused = code;
      const item = b.items.find((i) => i.vacancyId === id);
      if (item) { item.state = 'waiting'; item.error = code; }
    });
  }

  private item(id: string): BatchItem | undefined {
    return this.d.store.get()?.items.find((i) => i.vacancyId === id);
  }

  private setItem(id: string, change: Partial<BatchItem>): void {
    this.change((b) => {
      const item = b.items.find((i) => i.vacancyId === id);
      if (item) Object.assign(item, change);
    });
    if (change.state) this.d.logger.info('batch.item', { state: change.state });
  }

  private changeItem(id: string, from: readonly BatchItemState[], change: (i: BatchItem) => void): void {
    if (!this.d.store.get()) throw new AppError('NOT_FOUND', 'no batch');
    this.change((b) => {
      const item = b.items.find((i) => i.vacancyId === id);
      if (!item) throw new AppError('NOT_FOUND', `batch item ${id}`);
      if (!from.includes(item.state)) throw new AppError('CONFLICT', `batch item is ${item.state}`, 'batchRunning');
      change(item);
    });
  }

  private change(fn: (b: Batch) => void): void {
    const b = this.d.store.get();
    if (!b) return;
    fn(b);
    this.d.store.save(b);
  }
}
