// Application routes: list, create, view and edit a package. Split from applications/routes.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import type { ApplicationPackage, DocLanguage, LetterPatch, VacancyContact } from '@bp/shared';
import { AppError } from '../../errors.js';
import { normaliseContact } from '../../vacancies/contact-find.js';
import { CONTACT_BODY } from '../../vacancies/schema.js';
import { touchDraft } from '../job.js';
import { detectLanguage, englishBelowB2 } from '../language.js';
import { buildRecipient, buildSalutation } from '../letter-parts.js';
import { countPages } from '../pdf.js';
import { packageReadiness } from '../readiness.js';
import { applicationStats } from '../stats.js';
import { letterHtml } from '../render/letter.js';
import { toListView } from '../views.js';
import { allowedFor, findPersonalData, packageTexts } from '../personal-data.js';
import type { ApplicationRouteDeps } from '../routes.js';
import type { RouteContext } from './context.js';
import { SHORT_TEXT, idParams, newQuery, createBody, languageBody, reviseBody, refreshBody, letterBody, profilBody, headlineBody, checkTextBody, checkPackageBody, attachmentsBody } from './schemas.js';

export function registerPackageRoutes(app: FastifyInstance, d: ApplicationRouteDeps, c: RouteContext): void {
  const { now, vacancyTextOf, view, editable, startJob, notBusy } = c;
  app.get('/api/applications', async () => toListView(d.store, d.profile(), now()));

  app.get('/api/applications/new', { schema: { querystring: newQuery } }, async (req) => {
    const { vacancyId } = req.query as { vacancyId: string };
    const v = d.vacancies.require(vacancyId);
    const text = d.vacancies.readText(v.id) ?? '';
    const profile = d.profile();
    return {
      suggestedLanguage: detectLanguage(`${v.title}\n${text}`),
      englishBelowB2: englishBelowB2(profile.sections.languages.data.items),
      shortText: text.trim().length < SHORT_TEXT,
      // Only a package that is not sent yet blocks a new one (sent ones stay as a record).
      existingId: d.store.editableByVacancy(v.id)?.id ?? null,
      readiness: packageReadiness(profile),
    };
  });

  app.get('/api/applications/stats', async () => applicationStats(d.store.all(), now()));

  app.get('/api/applications/readiness', async () => packageReadiness(d.profile()));

  app.get('/api/applications/job', async () => d.job.state());

  app.post('/api/applications/job/cancel', async () => {
    if (d.job.cancelMine()) await d.job.whenIdle();
    return d.job.state();
  });

  app.post('/api/applications', { schema: { body: createBody } }, async (req, reply) => {
    const { vacancyId, language } = req.body as { vacancyId: string; language: DocLanguage };
    return reply.code(202).send(startJob({ kind: 'create', vacancyId, language }));
  });

  app.get('/api/applications/:id', { schema: { params: idParams } }, async (req) => view((req.params as { id: string }).id));

  // Text of an email window (send, reminder, replies) checked with the same allowed set as the package; any status.
  app.post('/api/applications/:id/check-text', { schema: { params: idParams, body: checkTextBody } }, async (req) => {
    const p = d.store.require((req.params as { id: string }).id);
    const { subject, body } = req.body as { subject: string; body: string };
    const texts = [{ text: subject, where: { part: 'email', field: 'subject' } as const }, { text: body, where: { part: 'email', field: 'body' } as const }];
    return { warnings: findPersonalData(texts, allowedFor(p, d.profile(), vacancyTextOf(p))) };
  });

  // The whole package as the editor shows it right now, unsaved text included: the warning follows typing (nothing is stored).
  app.post('/api/applications/:id/check-package', { schema: { params: idParams, body: checkPackageBody } }, async (req) => {
    const p = d.store.require((req.params as { id: string }).id);
    const { letter, profil, headline } = req.body as { letter?: LetterPatch; profil?: string; headline?: string };
    const shown: ApplicationPackage = {
      ...p,
      letter: { ...p.letter, ...letter },
      cv: { ...p.cv, ...(profil === undefined ? {} : { profil }), ...(headline === undefined ? {} : { headline }) },
    };
    return { warnings: findPersonalData(packageTexts(shown), allowedFor(p, d.profile(), vacancyTextOf(p))) };
  });

  app.patch('/api/applications/:id/letter', { schema: { params: idParams, body: letterBody } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    const patch = req.body as LetterPatch;
    const draft = d.store.require(id);
    draft.letter = { ...draft.letter, ...patch };
    // A hand edit is never lost because no browser is installed: pages 0 = "not counted" (approve recounts).
    let counted = 0;
    try {
      counted = await countPages(await d.printer.print(letterHtml(draft, now())));
    } catch {
      // Any print failure (no browser, browser crash, timeout): keep the edit, count again at approve.
    }
    notBusy(id);
    d.store.update(id, (p) => { p.letter = { ...p.letter, ...patch, pages: counted }; touchDraft(p, now()); });
    return view(id);
  });

  // The employer contact the person checked and saved (0.9.1 B5): kept in the package and on the card, the letter's
  // address block and salutation follow it, and an approved package becomes a draft again ("check the letter").
  app.put('/api/applications/:id/contact', { schema: { params: idParams, body: CONTACT_BODY } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    const contact = normaliseContact(req.body as VacancyContact | null);
    const draft = d.store.require(id);
    draft.vacancy = { ...draft.vacancy, contact };
    const letter = { recipient: buildRecipient(draft.vacancy), salutation: buildSalutation(contact, draft.language) };
    draft.letter = { ...draft.letter, ...letter };
    let counted = 0;
    try {
      counted = await countPages(await d.printer.print(letterHtml(draft, now())));
    } catch {
      // Same as a hand edit of the letter: never lost for want of a browser; approve recounts.
    }
    notBusy(id);
    // Saved by the person: nothing in the contact counts as found by the app any more (spec 3.2, section 7).
    d.store.update(id, (p) => {
      p.vacancy = { ...p.vacancy, contact };
      delete p.vacancy.contactAuto;
      p.letter = { ...p.letter, ...letter, pages: counted };
      touchDraft(p, now());
    });
    if (d.vacancies.get(draft.vacancyId)) d.vacancies.update(draft.vacancyId, (v) => { v.contact = contact; delete v.contactAuto; });
    return view(id);
  });

  app.patch('/api/applications/:id/cv-profil', { schema: { params: idParams, body: profilBody } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    const { profil } = req.body as { profil: string };
    d.store.update(id, (p) => { p.cv.profil = profil; p.cv.profilEditedByHand = true; touchDraft(p, now()); });
    return view(id);
  });

  app.patch('/api/applications/:id/cv-headline', { schema: { params: idParams, body: headlineBody } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    const { headline } = req.body as { headline: string };
    if (headline.trim() === '') throw new AppError('BAD_REQUEST', 'headline is empty');
    d.store.update(id, (p) => { p.cv.headline = headline.trim(); p.cv.headlineEditedByHand = true; touchDraft(p, now()); });
    return view(id);
  });

  app.patch('/api/applications/:id/attachments', { schema: { params: idParams, body: attachmentsBody } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    const { ids } = req.body as { ids: string[] };
    const current = d.store.require(id);
    const allowed = new Set([...d.profile().documents.map((doc) => doc.id), ...current.attachments]);
    const unknown = ids.filter((x) => !allowed.has(x));
    if (unknown.length > 0) throw new AppError('BAD_REQUEST', `${unknown.length} unknown document id(s)`);
    d.store.update(id, (p) => { p.attachments = ids; touchDraft(p, now()); });
    return view(id);
  });

  app.post('/api/applications/:id/revise', { schema: { params: idParams, body: reviseBody } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { instruction } = req.body as { instruction: string };
    notBusy(id);
    return reply.code(202).send(startJob({ kind: 'revise', applicationId: id, instruction: instruction.trim() }));
  });

  app.post('/api/applications/:id/refresh-cv', { schema: { params: idParams, body: refreshBody } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { keepProfil, keepHeadline } = req.body as { keepProfil: boolean; keepHeadline?: boolean };
    notBusy(id);
    return reply.code(202).send(startJob({ kind: 'refreshCv', applicationId: id, keepProfil, keepHeadline: keepHeadline ?? false }));
  });

  app.post('/api/applications/:id/recreate', { schema: { params: idParams, body: languageBody } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { language } = req.body as { language: DocLanguage };
    notBusy(id);
    return reply.code(202).send(startJob({ kind: 'recreate', applicationId: id, language }));
  });
}
