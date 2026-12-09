import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ContactFindView, ContactProposal, ContactSource, Language, ManualEdit, ManualInput, ManualNotice, Profile, SimilarTitlesView, Vacancy, VacancyContact, VacancyStatus, VacancyView } from '@bp/shared';
import { AppError } from '../errors.js';
import { abortOnClose } from '../http.js';
import type { LlmQueue } from '../llm/queue.js';
import type { Logger } from '../log.js';
import type { Activity } from '../runtime/activity.js';
import { collect, type CollectInput } from '../research/collect.js';
import { mergeContact, remainingMarks } from '../research/contact-merge.js';
import { collectInputOf, type ResearchJob } from '../research/job.js';
import { isAaHost } from './aa-links.js';
import { emptyProposal, errorResult, logFind, normaliseContact, proposalFromPage, proposalFromText, proposalOf, resultOf, withNameFromPages, type ContactFindDeps } from './contact-find.js';
import type { Companies } from './companies.js';
import { findDuplicate } from './dedup.js';
import { CONTACT_BODY, VACANCY_LIMITS } from './schema.js';
import type { SearchJob } from './search-job.js';
import { jobdetailRefnr } from './sources/arbeitsagentur.js';
import { isPdfPath, MAX_STORED_TEXT, noteUrls, readLinkPdf, readNotePdfs, withPdfBlocks } from './pdf-links.js';
import type { ContactWindow } from './sources/aa-contact-window.js';
import type { PageReader } from './sources/page-reader.js';
import type { PdfFetcher } from './sources/pdf-fetch.js';
import type { SourceDetails, VacancySource } from './sources/types.js';
import type { ApplicationStore } from '../applications/store.js';
import type { VacancyStore } from './store.js';
import { extractManualTask, MANUAL_TEXT_MAX, MANUAL_TEXT_MIN, toManualFields, type ManualOutput } from './tasks/extract-manual.js';
import { similarTitlesInput, similarTitlesTask, toSimilarTitles, type SimilarTitlesOutput } from './tasks/similar-titles.js';
import { NOTE_LABEL, scoreTask, toScore, toScores, type ScoreOutput } from './tasks/score.js';

export interface VacancyRouteDeps {
  store: VacancyStore; source: VacancySource; pageReader: PageReader; pdfFetcher: PdfFetcher; contactWindow: ContactWindow; queue: LlmQueue; job: SearchJob; logger: Logger; activity: Activity;
  profile: () => Profile; language: () => Language;
  /** Company research (0.13.0): started after a pasted link/text, stopped when the card is hidden. */
  research: ResearchJob;
  /** Research the company when an offer becomes a favourite (0.17.0 setting). Absent = off. */
  researchFavorites?: () => boolean;
  /** The companies the person follows (0.14.0). */
  companies: Companies;
  /** The packages, so a contact confirmed on the card also confirms it in the vacancy's unsent package (final review M2). */
  applications?: Pick<ApplicationStore, 'editableByVacancy' | 'get' | 'update'>;
}

const L = VACANCY_LIMITS;
/** One download budget for the note's PDF links, and the most a whole "add by link" may wait for links (spec 0.9.1, A3). */
const PDF_BUDGET_MS = 25_000;
const MANUAL_ADD_BUDGET_MS = 60_000;
const HTTP_URL = '^(https?://.+)?$';
const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } } };
const statusBody = { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { enum: ['new', 'favorite', 'hidden'] } } };
const editBody = {
  type: 'object', additionalProperties: false, required: ['title', 'company', 'locations', 'url', 'contact'],
  properties: {
    title: { type: 'string', minLength: 1, maxLength: L.title },
    company: { type: 'string', maxLength: L.company },
    locations: { type: 'array', maxItems: L.locations, items: { type: 'string', minLength: 1, maxLength: L.location } },
    url: { type: 'string', maxLength: L.url, pattern: HTTP_URL },
    contact: {
      anyOf: [{ type: 'null' }, {
        type: 'object', additionalProperties: false, required: ['email', 'salutation', 'name', 'phone', 'street', 'postcode', 'city'],
        properties: {
          email: { type: 'string', maxLength: L.email }, salutation: { enum: ['', 'Frau', 'Herr'] }, name: { type: 'string', maxLength: L.name },
          phone: { type: 'string', maxLength: L.phone }, street: { type: 'string', maxLength: L.street },
          postcode: { type: 'string', maxLength: L.postcode }, city: { type: 'string', maxLength: L.city },
        },
      }],
    },
  },
};

/** Pasted text for "find contact" (the fallback when the page could not be read). */
export const CONTACT_PASTE_MAX = 20_000;
const findBody = { type: 'object', additionalProperties: false, required: ['from'], properties: { from: { enum: ['aa', 'partner'] } } };
const parseBody = { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string', minLength: 1, maxLength: CONTACT_PASTE_MAX } } };

const manualBody = {
  type: 'object', additionalProperties: false,
  properties: { text: { type: 'string', maxLength: MANUAL_TEXT_MAX }, url: { type: 'string', maxLength: VACANCY_LIMITS.url, pattern: HTTP_URL } },
};
const isHttpUrl = (s: string) => { try { return ['http:', 'https:'].includes(new URL(s).protocol); } catch { return false; } };

const companyBody = {
  type: 'object', additionalProperties: false, required: ['url', 'name'],
  properties: { url: { type: 'string', minLength: 1, maxLength: L.url }, name: { type: 'string', maxLength: 120, pattern: '\\S' } },
};
const declineBody = { type: 'object', additionalProperties: false, required: ['key'], properties: { key: { type: 'string', minLength: 1, maxLength: 200 } } };
const seenBody = { type: 'object', additionalProperties: false, required: ['startedAt'], properties: { startedAt: { type: ['string', 'null'], maxLength: 40 } } };

const ALLOWED: Record<VacancyStatus, readonly VacancyStatus[]> = {
  new: ['favorite', 'hidden'],
  favorite: ['new', 'hidden'],
  stale: ['hidden'],
  hidden: ['new'],
};

/** Card fields as the source now describes the offer (used when a compacted card comes back). */
export function refill(v: Vacancy, d: SourceDetails): void {
  v.title = d.title || v.title;
  v.company = d.company || v.company;
  v.locations = d.locations;
  v.remote = d.remote;
  v.employment = d.employment;
  v.salaryText = d.salaryText;
  v.publishedAt = d.publishedAt;
  v.url = d.url;
  if (d.partnerUrl) v.partnerUrl = d.partnerUrl;
  else delete v.partnerUrl;
}

export async function registerVacancyRoutes(app: FastifyInstance, d: VacancyRouteDeps): Promise<void> {
  const view = (vacancy: Vacancy): VacancyView => ({ vacancy });
  const duplicateError = (existing: Vacancy) => new AppError('VACANCY_DUPLICATE', existing.id, undefined, { id: existing.id });

  app.get('/api/vacancies', async () => ({ vacancies: d.store.list() }));

  app.get('/api/vacancies/search', async () => d.job.state());

  app.post('/api/vacancies/search', async (_req, reply) => {
    d.activity.refuseDuringRestore();
    d.job.start();
    return reply.code(202).send(d.job.state());
  });

  app.post('/api/vacancies/search/stop', async () => {
    d.job.stop();
    await d.job.whenIdle();
    return d.job.state();
  });

  const companiesView = () => ({ companies: d.companies.list(), suggestions: d.companies.suggestions(d.store.list()), limitReached: d.companies.limitReached() });

  app.get('/api/companies', async () => companiesView());

  // "No" to a suggested board (0.19.0): only a board that is suggested right now can be declined.
  app.post('/api/companies/suggestions/decline', { schema: { body: declineBody } }, async (req) => {
    d.activity.refuseDuringRestore();
    const { key } = req.body as { key: string };
    if (!d.companies.suggestions(d.store.list()).some((s) => s.key === key)) throw new AppError('BAD_REQUEST', 'not a suggested board', 'companyLink');
    d.companies.decline(key);
    return companiesView();
  });

  app.post('/api/companies', { schema: { body: companyBody } }, async (req, reply) => {
    d.activity.refuseDuringRestore();
    const { url, name } = req.body as { url: string; name: string };
    await d.companies.add(url, name, abortOnClose(reply));
    return companiesView();
  });

  app.delete('/api/companies/:id', { schema: { params: idParams } }, async (req) => {
    d.activity.refuseDuringRestore();
    d.companies.remove((req.params as { id: string }).id);
    return companiesView();
  });

  app.post('/api/vacancies/search/seen', { schema: { body: seenBody } }, async (req) => {
    d.job.seen((req.body as { startedAt: string | null }).startedAt);
    return d.job.state();
  });

  app.post('/api/vacancies/similar-titles', async (_req, reply): Promise<SimilarTitlesView> => {
    const profile = d.profile();
    const known = similarTitlesInput(profile);
    if (Object.values(known).every((list) => list.length === 0)) throw new AppError('WISHES_INCOMPLETE', 'nothing in the profile to start from');
    const out = await d.queue.run<SimilarTitlesOutput>(similarTitlesTask(profile, d.language()), abortOnClose(reply));
    return { titles: toSimilarTitles(out, d.profile().sections.wishes.data.jobTitles) };
  });

  app.get('/api/vacancies/:id/text', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    d.store.require(id);
    return { text: d.store.readText(id) ?? '' };
  });

  app.post('/api/vacancies/:id/text/refresh', { schema: { params: idParams } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const v = d.store.require(id);
    if (v.source !== 'arbeitsagentur' || !v.sourceId) throw new AppError('CONFLICT', 'only Arbeitsagentur offers can be reloaded');
    const found = await d.source.details(v.sourceId, abortOnClose(reply));
    if (!found) return view(d.store.update(id, (x) => { if (x.status === 'new') x.status = 'stale'; }));
    d.store.writeText(id, found.text);
    return view(d.store.update(id, (x) => refill(x, found)));
  });

  app.post('/api/vacancies/:id/status', { schema: { params: idParams, body: statusBody } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { status } = req.body as { status: VacancyStatus };
    const v = d.store.require(id);
    if (!ALLOWED[v.status].includes(status)) throw new AppError('CONFLICT', `${v.status} → ${status} not allowed`);
    if (status === 'hidden') {
      d.store.update(id, (x) => { x.status = 'hidden'; x.hiddenAt = new Date().toISOString(); });
      // A hidden card is not researched further (nothing is written into it but the stopped state).
      d.research.cancel(id);
      return view(d.store.require(id));
    }
    if (v.status === 'hidden' && v.source === 'arbeitsagentur' && v.sourceId && !v.hasText) {
      // Compacted while hidden: the offer's text and fields have to come from the source again.
      const found = await d.source.details(v.sourceId, abortOnClose(reply));
      if (!found) return view(d.store.update(id, (x) => { x.status = 'stale'; x.hiddenAt = null; }));
      d.store.writeText(id, found.text);
      return view(d.store.update(id, (x) => {
        refill(x, found);
        x.status = 'new'; x.hiddenAt = null; x.score = null; x.scoreState = 'notScored';
      }));
    }
    const saved = d.store.update(id, (x) => { x.status = status; x.hiddenAt = null; });
    // 0.17.0: a new favourite gets its company research (contact from the company's own site) by itself, once.
    if (status === 'favorite' && saved.research == null && d.researchFavorites?.()) d.research.enqueue(id);
    return view(saved);
  });

  // "Keep" on a removed favourite (0.17.0): the warning goes for this card; it comes back only if the offer is
  // removed again after being online.
  app.post('/api/vacancies/:id/offline-keep', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    const v = d.store.require(id);
    if (!v.offline) throw new AppError('CONFLICT', 'the offer is not marked as removed');
    return view(d.store.update(id, (x) => { x.offlineKept = true; }));
  });

  app.post('/api/vacancies/:id/score', { schema: { params: idParams } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const v = d.store.require(id);
    if (v.scoreState === 'pending') throw new AppError('CONFLICT', 'the running search is about to score this card');
    const text = d.store.readText(id);
    // '' is a real, scoreable text (a partner-stub offer whose batch scoring failed) — only a missing
    // text file (readText returns null) means there is nothing to send to Claude.
    if (text === null) throw new AppError('CONFLICT', 'no text to score');
    const language = d.language();
    const task = scoreTask([{ id, title: v.title, company: v.company, locations: v.locations, remote: v.remote, employment: v.employment, salaryText: v.salaryText, text, ...(v.initiative ? { initiative: true } : {}) }], d.profile(), language);
    const r = await d.queue.runTagged<ScoreOutput>(task, abortOnClose(reply));
    const score = toScores(r.value, [id], new Date().toISOString(), r.provider, language).get(id);
    return view(d.store.update(id, (x) => { x.score = score ?? x.score; x.scoreState = score ? 'scored' : 'failed'; }));
  });

  app.patch('/api/vacancies/:id', { schema: { params: idParams, body: editBody } }, async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as ManualEdit;
    if (d.store.require(id).source !== 'manual') throw new AppError('CONFLICT', 'only pasted offers can be edited');
    const saved = d.store.update(id, (x) => {
      x.title = body.title.trim(); x.company = body.company.trim(); x.locations = body.locations.map((l) => l.trim());
      x.url = body.url.trim(); x.contact = body.contact;
      // The person saved the contact: nothing in it counts as found by the app any more.
      delete x.contactAuto;
    });
    confirmInPackage(id, body.contact);
    return view(saved);
  });

  // "Find contact" (0.9.1 B5): a proposal only — nothing is saved until the person presses "Зберегти" (PUT …/contact).
  const contactDeps: ContactFindDeps = { queue: d.queue, pageReader: d.pageReader, logger: d.logger, language: d.language };

  app.post('/api/vacancies/:id/contact/find', { schema: { params: idParams, body: findBody } }, async (req, reply): Promise<ContactFindView> => {
    const { id } = req.params as { id: string };
    const { from } = req.body as { from: ContactSource };
    const v = d.store.require(id);
    const signal = abortOnClose(reply);
    // Not an Arbeitsagentur offer (0.13.0, spec 3.2): the contact part of the company research, as a proposal only.
    if (v.source !== 'arbeitsagentur') {
      if (from === 'aa') throw new AppError('BAD_REQUEST', 'only Arbeitsagentur offers open the AA window');
      return collectProposal(v, collectInputOf(v), signal);
    }
    if (from === 'partner') {
      if (!v.partnerUrl) throw new AppError('BAD_REQUEST', 'this offer has no partner page');
      return readPage(v.partnerUrl, signal);
    }
    if (v.source !== 'arbeitsagentur' || !v.sourceId) throw new AppError('BAD_REQUEST', 'only Arbeitsagentur offers open the AA window');
    // The window logs its own result (source 'aa'): only the follow-up page read is logged here.
    const seen = await d.contactWindow.readContact(v.sourceId, signal);
    if ('cancelled' in seen) return { cancelled: true };
    const found = await proposalFromText(seen.text, contactDeps, signal);
    if (resultOf(found) === 'ok') return found;
    // Only a link to the employer's site after the captcha: the contact part of the research from that link (Ruling R6).
    const link = seen.links.find((l) => !isAaHost(l));
    if (!link) return found;
    try {
      const fromLink = await collectProposal(v, { ...collectInputOf(v), partnerUrl: link, skipVacancyPage: true }, signal);
      return resultOf(fromLink) === 'ok' || !found.found.length ? fromLink : found;
    } catch (err) {
      if (signal.aborted) throw err;
      return found.found.length ? found : emptyProposal();
    }
  });

  app.post('/api/vacancies/:id/contact/parse', { schema: { params: idParams, body: parseBody } }, async (req, reply): Promise<ContactProposal> => {
    const { id } = req.params as { id: string };
    d.store.require(id);
    const found = await proposalFromText((req.body as { text: string }).text, contactDeps, abortOnClose(reply));
    logFind(d.logger, 'paste', resultOf(found));
    return found;
  });

  app.put('/api/vacancies/:id/contact', { schema: { params: idParams, body: CONTACT_BODY } }, async (req) => {
    const { id } = req.params as { id: string };
    d.store.require(id);
    const contact = normaliseContact(req.body as VacancyContact | null);
    // Saved by the person: the "found automatically — check" marks go (spec 3.2).
    const saved = d.store.update(id, (x) => { x.contact = contact; delete x.contactAuto; });
    // The contact is saved already: a package that cannot be written must not turn this into an error. Its marks stay,
    // so the send window keeps warning — the safe side.
    try {
      confirmInPackage(id, contact);
    } catch (err) {
      d.logger.warn('contact.confirm_package_failed', { code: err instanceof AppError ? err.code : 'UNKNOWN' });
    }
    return view(saved);
  });

  /**
   * The person confirmed the card's contact: in the vacancy's unsent package the same values lose their "found
   * automatically" marks too, so the send window stops warning (spec section 7). The package's own contact copy is
   * not changed — a value the person changed on the card keeps its mark there.
   */
  function confirmInPackage(vacancyId: string, contact: VacancyContact | null): void {
    const s = d.applications?.editableByVacancy(vacancyId);
    const p = s ? d.applications?.get(s.id) : undefined;
    if (!s || !p || !(p.vacancy.contactAuto ?? []).length) return;
    const left = remainingMarks(p.vacancy.contactAuto, p.vacancy.contact, contact);
    if (left.length === (p.vacancy.contactAuto ?? []).length) return;
    d.applications?.update(s.id, (x) => {
      if (left.length) x.vacancy.contactAuto = left;
      else delete x.vacancy.contactAuto;
    });
  }

  /**
   * The contact part of the company research (no news, no AI summary): what the pages say, plus the values that
   * differ from fields the card already has. Nothing is written — the person checks and saves.
   */
  async function collectProposal(v: Vacancy, input: CollectInput, signal: AbortSignal): Promise<ContactProposal> {
    try {
      const c = await collect(input, 'contact', { reader: d.pageReader, fetchNews: null, now: () => new Date() }, signal);
      const contact = await withNameFromPages(c.contact, c.pages, contactDeps, signal);
      const found = proposalOf(contact);
      const { differing } = mergeContact(v.contact, contact, v.contactAuto);
      const result = Object.keys(differing).length ? { ...found, differing } : found;
      logFind(d.logger, 'partner', resultOf(result));
      return result;
    } catch (err) {
      logFind(d.logger, 'partner', errorResult(err, signal));
      throw err;
    }
  }

  /** A page off the AA site with the headless reader; logged as 'partner' with its result. */
  async function readPage(url: string, signal: AbortSignal): Promise<ContactProposal> {
    try {
      const found = await proposalFromPage(url, contactDeps, signal);
      logFind(d.logger, 'partner', resultOf(found));
      return found;
    } catch (err) {
      logFind(d.logger, 'partner', errorResult(err, signal));
      throw err;
    }
  }

  app.post('/api/vacancies/manual', { schema: { body: manualBody } }, async (req, reply) => {
    const signal = abortOnClose(reply);
    const body = req.body as ManualInput;
    const rawText = body.text ?? '';
    const text = rawText.trim();
    const url = (body.url ?? '').trim();
    if (url && !isHttpUrl(url)) throw new AppError('BAD_REQUEST', 'link must be http(s)');
    const now = new Date().toISOString();
    const base = { id: crypto.randomUUID(), addedManually: true, foundAt: now, status: 'new' as const, hiddenAt: null, hasText: false };

    const refnr = url ? jobdetailRefnr(url) : null;
    if (refnr) {
      const known = findDuplicate(d.store.list(), { sourceId: refnr, title: '', company: '' });
      if (known) throw duplicateError(known);
      const found = await d.source.details(refnr, signal);
      if (!found) throw new AppError('VACANCY_NOT_FOUND', `offer ${refnr} is gone`, 'offerGone');
      const twin = findDuplicate(d.store.list(), found);
      if (twin) throw duplicateError(twin);
      const card: Vacancy = {
        ...base, source: 'arbeitsagentur', sourceId: refnr, title: found.title, company: found.company, locations: found.locations,
        remote: found.remote, employment: found.employment, salaryText: found.salaryText, publishedAt: found.publishedAt,
        url: found.url, contact: null, scoreState: 'failed', score: null, ...(found.partnerUrl ? { partnerUrl: found.partnerUrl } : {}),
      };
      // A short text next to the link is the person's note: it goes in front of the offer text (scored and stored).
      // Longer pasted text is ignored here — the API's own text is the offer.
      const note = text.length < MANUAL_TEXT_MIN ? text : '';
      const offerText = note ? `${NOTE_LABEL} ${note}\n\n${found.text}` : found.text;
      const language = d.language();
      const r = await d.queue.runTagged<ScoreOutput>(scoreTask([{ ...card, text: offerText }], d.profile(), language), signal);
      const score = toScores(r.value, [card.id], new Date().toISOString(), r.provider, language).get(card.id);
      // Re-check right before adding: the Claude call above waits in the shared queue (behind a running
      // search's batches, potentially minutes), and that search is quite likely to add this very offer
      // in the meantime. Without this, both cards would land in the store with the same sourceId.
      const raceTwin = findDuplicate(d.store.list(), found);
      if (raceTwin) throw duplicateError(raceTwin);
      const addedAa = view(d.store.add({ ...card, score: score ?? null, scoreState: score ? 'scored' : 'failed' }, offerText));
      startResearch(addedAa.vacancy);
      return addedAa;
    }

    // A link without (enough) pasted text: the app opens the page itself; pasted text always wins (spec, section 6a).
    // A short text next to the link is the person's note (e.g. which position on the page, or "Initiativbewerbung"):
    // the AI gets it with the page, and the card keeps it in front of the page text.
    let offerText = text;
    let note = '';
    let stored = rawText;
    let notices: ManualNotice[] = [];
    if (text.length < MANUAL_TEXT_MIN && url) {
      // No AI helper chosen: say so now, not after reading the page for up to 25 s.
      d.queue.current();
      const started = Date.now();
      offerText = await readLink(url, signal);
      note = text;
      // PDF links in the note (spec 0.9.1, A2) share one budget, so adding a card never waits much over a minute.
      const urls = note ? noteUrls(note, url) : [];
      const budget = Math.min(PDF_BUDGET_MS, MANUAL_ADD_BUDGET_MS - (Date.now() - started));
      const pdfs = urls.length ? await readNotePdfs(d.pdfFetcher, urls, signal, budget) : { blocks: [], notices: [] };
      notices = pdfs.notices;
      const combined = withPdfBlocks(offerText, pdfs.blocks);
      offerText = combined.forAi;
      stored = note ? `${NOTE_LABEL} ${note}\n\n${combined.stored}` : combined.stored;
    } else if (text.length < MANUAL_TEXT_MIN) {
      throw new AppError('BAD_REQUEST', `pasted text has ${text.length} characters`, 'pastedTooShort', { min: MANUAL_TEXT_MIN });
    }
    const language = d.language();
    const { value: out, provider } = await d.queue.runTagged<ManualOutput>(extractManualTask(offerText, d.profile(), language, note), signal);
    const { initiative, ...fields } = toManualFields(out, note ? `${note}\n${offerText}` : offerText);
    if ((!out.isVacancy && !initiative) || !fields.title) throw new AppError('NOT_A_VACANCY', 'the AI helper found no job offer in the pasted text');
    const twin = findDuplicate(d.store.list(), { sourceId: null, title: fields.title, company: fields.company });
    if (twin) throw duplicateError(twin);
    const added = view(d.store.add({
      ...base, ...fields, ...(initiative ? { initiative: true } : {}), source: 'manual', sourceId: null, publishedAt: '', url, scoreState: 'scored',
      score: toScore(out, new Date().toISOString(), provider, language),
    }, stored));
    // A pasted text without a link is researched only when it names the company (spec 3.3).
    if (url || added.vacancy.company.trim()) startResearch(added.vacancy);
    return notices.length ? { ...added, notices } : added;
  });

  /** Adding a card never waits for, nor fails because of, its research. */
  function startResearch(v: Vacancy): void {
    try {
      d.research.enqueue(v.id);
    } catch (err) {
      d.logger.warn('research.not_started', { code: err instanceof AppError ? err.code : 'UNKNOWN' });
    }
  }

  /**
   * The text behind the link field: a link ending in .pdf is downloaded as a PDF; any other link is opened in the
   * browser, and only if that page cannot be read is the link tried once as a PDF (servers that send a PDF without
   * the extension). A PDF that is a scan → `pdfNoText`; otherwise the page reader's own error.
   */
  async function readLink(url: string, signal: AbortSignal): Promise<string> {
    if (isPdfPath(url)) {
      const text = await readLinkPdf(d.pdfFetcher, url, signal);
      if (text === null) throw new AppError('BAD_REQUEST', 'pdf link not readable', 'pageUnreadable');
      return text.slice(0, MAX_STORED_TEXT);
    }
    try {
      const page = await d.pageReader.read(url, signal);
      // The browser reader refuses (and logs) a too short page itself; this only guards other readers.
      if (page.length < MANUAL_TEXT_MIN) throw new AppError('BAD_REQUEST', `page text has ${page.length} characters`, 'pageUnreadable');
      return page;
    } catch (err) {
      if (!(err instanceof AppError && err.reason === 'pageUnreadable')) throw err;
      const text = await readLinkPdf(d.pdfFetcher, url, signal);
      if (text === null) throw err;
      return text.slice(0, MAX_STORED_TEXT);
    }
  }
}
