import crypto from 'node:crypto';
import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import type { Language, Story, StoryInput } from '@bp/shared';
import { AppError, httpStatusFor, type ErrorReason } from '../errors.js';
import type { LlmQueue } from '../llm/queue.js';
import type { Logger } from '../log.js';
import { registerClaudeRoutes } from './claude-routes.js';
import { registerFileRoutes } from './file-routes.js';
import { FILE_RULES, type ProfileFiles } from './files.js';
import { isCvSectionId, isSectionId, LIMITS, SECTION_IDS, STORY_KINDS, validateSectionData } from './schema.js';
import { applyHumanEdit, confirmSection, takeExtraction, withoutIds } from './sections.js';
import type { ProfileStore } from './store.js';
import { setProposal, toView, withSection } from './view.js';

export interface ProfileRouteDeps {
  store: ProfileStore;
  files: ProfileFiles;
  queue: LlmQueue;
  /** Language of free text Claude writes: the person's UI language. */
  language: () => Language;
  logger: Logger;
}

const storyFields = {
  title: { type: 'string', minLength: 1, maxLength: LIMITS.name },
  text: { type: 'string', minLength: 1, maxLength: LIMITS.text },
  kind: { enum: [...STORY_KINDS] },
  disclosure: { enum: ['ok', 'never'] },
};
const newStoryBody = { type: 'object', additionalProperties: false, required: ['title', 'text', 'kind', 'disclosure'], properties: storyFields };
const storyBody = {
  type: 'object', additionalProperties: false, required: ['title', 'text', 'kind', 'disclosure', 'confirmed'],
  properties: { ...storyFields, confirmed: { type: 'boolean' } },
};
const sectionBody = { type: 'object', additionalProperties: false, required: ['data'], properties: { data: {} } };
const confirmAllBody = { type: 'object', additionalProperties: false, required: ['wishes'], properties: { wishes: {} } };
/** `seen` = the proposal the page showed, as `withoutIds()` builds it. */
const acceptBody = { type: 'object', additionalProperties: false, required: ['seen'], properties: { seen: { type: 'string' } } };
const wizardBody = {
  type: 'object', additionalProperties: false, required: ['step'],
  properties: { step: { enum: [1, 2, 3, 4] }, completed: { type: 'boolean' } },
};
const neverMentionBody = { type: 'array', maxItems: LIMITS.neverMention, items: { type: 'string', maxLength: LIMITS.name } };

const trimStory = (s: StoryInput): StoryInput => ({ title: s.title.trim(), text: s.text.trim(), kind: s.kind, disclosure: s.disclosure });

function sectionParam(params: unknown) {
  const { id } = params as { id: string };
  if (!isSectionId(id)) throw new AppError('NOT_FOUND', `section ${id}`);
  return id;
}

function cvSectionParam(params: unknown) {
  const { id } = params as { id: string };
  if (!isCvSectionId(id)) throw new AppError('NOT_FOUND', `no CV proposal for section ${id}`);
  return id;
}

export async function registerProfileRoutes(app: FastifyInstance, d: ProfileRouteDeps): Promise<void> {
  // One file per request; per-kind size limits are set in receiveUpload. defCharset keeps names like
  // "Резюме.pdf" intact (the installed @fastify/multipart's BusboyConfig has no defParamCharset option;
  // defCharset already defaults to 'utf8', named here to keep the intent explicit).
  await app.register(multipart, {
    defCharset: 'utf8',
    limits: { fileSize: FILE_RULES.cv.maxBytes, files: 1, fields: 0, parts: 1 },
  });

  app.get('/api/profile', async () => toView(d.store.get()));

  app.put('/api/profile/wizard', { schema: { body: wizardBody } }, async (req) => {
    const { step, completed } = req.body as { step: 1 | 2 | 3 | 4; completed?: boolean };
    return toView(d.store.update((p) => {
      p.wizard.step = step;
      if (completed && p.wizard.completedAt === null) p.wizard.completedAt = new Date().toISOString();
    }));
  });

  app.put('/api/profile/sections/:id', { schema: { body: sectionBody } }, async (req) => {
    const id = sectionParam(req.params);
    const { data } = req.body as { data: unknown };
    const problem = validateSectionData(id, data);
    if (problem) throw new AppError('BAD_REQUEST', `${id}: ${problem}`);
    return toView(d.store.update((p) => {
      withSection(p, id, (s) => applyHumanEdit(s, data, new Date().toISOString()));
      // The person typed in exactly what the new CV says: nothing is left to choose.
      if (isCvSectionId(id)) {
        const proposal: unknown = p.cvProposals[id];
        if (proposal !== undefined && withoutIds(proposal) === withoutIds(data)) setProposal(p, id, null);
      }
    }));
  });

  app.post('/api/profile/sections/:id/confirm', async (req) => {
    const id = sectionParam(req.params);
    const at = new Date().toISOString();
    return toView(d.store.update((p) => withSection(p, id, (s) => confirmSection(s, at))));
  });

  // The short welcome steps (0.16.0): one "All correct" on the summary confirms every section and saves the wishes.
  // A CV proposal waiting for a choice stays; the confirmation only says the person looked at what is there now.
  app.post('/api/profile/confirm-all', { schema: { body: confirmAllBody } }, async (req) => {
    const { wishes } = req.body as { wishes: unknown };
    const problem = validateSectionData('wishes', wishes);
    if (problem) throw new AppError('BAD_REQUEST', `wishes: ${problem}`);
    const at = new Date().toISOString();
    return toView(d.store.update((p) => {
      withSection(p, 'wishes', (s) => applyHumanEdit(s, wishes, at));
      for (const id of SECTION_IDS) withSection(p, id, (s) => confirmSection(s, at));
      if (p.wizard.completedAt === null) p.wizard.completedAt = at;
    }));
  });

  // The person's choice about what a new CV says for a section they had worked on (see applyExtraction).
  // "Take the new version": the section becomes exactly what Claude read, marked and unconfirmed, like an untouched one.
  // Only the version the person saw may be taken: if a newer CV changed the proposal meanwhile, the answer is CONFLICT
  // with the current view, so the page can show the new version first.
  app.post('/api/profile/sections/:id/proposal/accept', { schema: { body: acceptBody } }, async (req, reply) => {
    const id = cvSectionParam(req.params);
    const { seen } = req.body as { seen: string };
    const current: unknown = d.store.get().cvProposals[id];
    if (current === undefined) throw new AppError('NOT_FOUND', `no CV proposal for ${id}`);
    if (withoutIds(current) !== seen) {
      const detailsForLog = `CV proposal for ${id} changed since it was shown`;
      d.logger.warn('app_error', { code: 'CONFLICT', details: detailsForLog, url: req.url });
      const reason: ErrorReason = 'proposalChanged';
      return reply.code(httpStatusFor('CONFLICT')).send({ error: { code: 'CONFLICT', detailsForLog, reason }, view: toView(d.store.get()) });
    }
    return toView(d.store.update((p) => {
      withSection(p, id, () => takeExtraction(current));
      setProposal(p, id, null);
    }));
  });

  // "Keep mine": the proposal is dropped; the section, its marks and its confirmation stay as they are.
  app.post('/api/profile/sections/:id/proposal/reject', async (req) => {
    const id = cvSectionParam(req.params);
    return toView(d.store.update((p) => {
      if (p.cvProposals[id] === undefined) throw new AppError('NOT_FOUND', `no CV proposal for ${id}`);
      setProposal(p, id, null);
    }));
  });

  app.post('/api/profile/stories', { schema: { body: newStoryBody } }, async (req) => {
    const input = trimStory(req.body as StoryInput);
    return toView(d.store.update((p) => {
      if (p.stories.length >= LIMITS.stories) throw new AppError('BAD_REQUEST', 'too many stories');
      // Written by the person themselves, so nothing to check.
      p.stories.push({ id: crypto.randomUUID(), ...input, confirmed: true });
    }));
  });

  app.put('/api/profile/stories/:id', { schema: { body: storyBody } }, async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as Omit<Story, 'id'>;
    return toView(d.store.update((p) => {
      const i = p.stories.findIndex((s) => s.id === id);
      if (i === -1) throw new AppError('NOT_FOUND', `story ${id}`);
      p.stories[i] = { id, ...trimStory(body), confirmed: body.confirmed };
    }));
  });

  app.delete('/api/profile/stories/:id', async (req) => {
    const { id } = req.params as { id: string };
    return toView(d.store.update((p) => {
      if (!p.stories.some((s) => s.id === id)) throw new AppError('NOT_FOUND', `story ${id}`);
      p.stories = p.stories.filter((s) => s.id !== id);
    }));
  });

  app.put('/api/profile/never-mention', { schema: { body: neverMentionBody } }, async (req) => {
    const items = [...new Set((req.body as string[]).map((s) => s.trim()).filter(Boolean))];
    return toView(d.store.update((p) => { p.neverMention = items; }));
  });

  // "Skip these questions": forgets the pending follow-up questions; no stories, no Claude.
  app.delete('/api/profile/followups', async () => toView(d.store.update((p) => { p.pendingQuestions = []; })));

  await registerFileRoutes(app, d);
  await registerClaudeRoutes(app, d);
}
