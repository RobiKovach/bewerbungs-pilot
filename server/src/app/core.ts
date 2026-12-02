// Health, data state, demo, settings, AI helper and shutdown routes. Split from app.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import type { DataState, LlmCheck } from '@bp/shared';
import { dataProblems, dismissDataProblems } from '../data/health.js';
import { PROVIDER_IDS, PUBLISHED_WITHIN_DAYS, SUPPORTED_LANGUAGES, settingsView, type Language, type ProviderId, type SettingsPatch } from '../data/settings.js';
import { AppError } from '../errors.js';
import { helloTask } from '../prompts/hello.js';
import type { AppDeps } from '../app.js';

const settingsPatchSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    language: { type: 'string', enum: [...SUPPORTED_LANGUAGES] },
    onboarding: {
      type: 'object',
      additionalProperties: false,
      properties: {
        currentStep: { type: ['string', 'null'], maxLength: 64 },
        completed: { type: 'boolean' },
        flow: { type: 'string', enum: ['classic', 'simple'] },
        attachmentsAsked: { type: 'boolean' },
      },
    },
    llm: {
      type: 'object', additionalProperties: false, required: ['provider'],
      properties: { provider: { type: 'string', enum: [...PROVIDER_IDS] } },
    },
    vacancies: {
      type: 'object',
      additionalProperties: false,
      minProperties: 1,
      properties: { publishedWithinDays: { type: 'integer', enum: [...PUBLISHED_WITHIN_DAYS] }, dailySearch: { type: 'boolean' }, researchFavorites: { type: 'boolean' } },
    },
    updates: {
      type: 'object', additionalProperties: false, required: ['check'],
      properties: { check: { type: 'boolean' } },
    },
    usage: {
      type: 'object', additionalProperties: false,
      properties: { ping: { type: 'boolean' }, noticeShown: { type: 'boolean', const: true } },
    },
  },
} as const;

const languageBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['language'],
  properties: { language: { type: 'string', enum: [...SUPPORTED_LANGUAGES] } },
} as const;

export function registerCoreRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/health', async () => ({ ok: true, app: 'bewerbungs-pilot', version: deps.version, demo: deps.demo?.active === true }));

  app.get('/api/data-state', async (): Promise<DataState> => {
    const newer = deps.dataState?.newer() ?? false;
    return { newer, problems: newer ? [] : dataProblems(deps.backup.paths) };
  });
  app.post('/api/data-state/dismiss', async () => {
    dismissDataProblems(deps.backup.paths);
    return { ok: true };
  });

  app.post('/api/demo', { schema: { body: languageBodySchema } }, async (req) => {
    const start = deps.demo?.start;
    if (deps.demo?.active || !start) throw new AppError('BAD_REQUEST', 'the demo cannot be started from here');
    return start((req.body as { language: Language }).language);
  });

  app.get('/api/settings', async () => settingsView(deps.settings.get()));

  app.patch('/api/settings', { schema: { body: settingsPatchSchema } }, async (req) =>
    settingsView(deps.settings.patch(req.body as SettingsPatch)),
  );

  /** No `provider` (or empty) = the current helper; an unknown name is a mistake, never silently the current one. */
  const providerOf = (raw: unknown): ProviderId | null => {
    if (raw === undefined || raw === '') return null;
    const id = PROVIDER_IDS.find((x) => x === raw);
    if (!id) throw new AppError('BAD_REQUEST', 'unknown provider');
    return id;
  };

  app.get('/api/llm/check', async (req): Promise<LlmCheck> => {
    const q = req.query as { refresh?: string; provider?: string };
    const id = providerOf(q.provider) ?? deps.providers.currentId();
    // No helper chosen yet: answer (not throw) so the Settings page can still render.
    if (!id) return { provider: null, availability: { ok: false, reason: 'error' }, queue: deps.queue.status() };
    return { provider: id, availability: await deps.providers.get(id).checkAvailable({ refresh: q.refresh === '1' }), queue: deps.queue.status() };
  });

  app.post('/api/llm/test', { schema: { body: languageBodySchema } }, async (req, reply) => {
    const { language } = req.body as { language: Language };
    const ctrl = new AbortController();
    // Tab closed / "Cancel" clicked before we answered -> stop Claude.
    reply.raw.on('close', () => { if (!reply.raw.writableFinished) ctrl.abort(); });
    return deps.queue.run<{ greeting: string }>(helloTask(language), ctrl.signal);
  });

  app.get('/api/llm/install', async () => deps.install.status());
  app.post('/api/llm/install', {
    // Fastify's Ajv strips unknown keys by default; here an extra key (e.g. a package name) must be refused, not ignored.
    preValidation: async (req) => {
      const b = req.body;
      if (b && typeof b === 'object' && Object.keys(b).some((k) => k !== 'provider')) throw new AppError('BAD_REQUEST', 'only { provider } is accepted');
    },
    schema: { body: { type: 'object', additionalProperties: false, required: ['provider'], properties: { provider: { type: 'string', enum: [...PROVIDER_IDS] } } } },
  }, async (req, reply) => {
    deps.activity.refuseDuringUpdate();
    return reply.code(202).send(deps.install.start((req.body as { provider: ProviderId }).provider));
  });

  app.post('/api/llm/open-login', async (req) => {
    const id = providerOf((req.body as { provider?: string } | undefined)?.provider) ?? deps.providers.currentId();
    if (!id) throw new AppError('LLM_NOT_CHOSEN', 'no AI helper chosen');
    const p = deps.providers.get(id);
    if (!p.openLogin) throw new AppError('BAD_REQUEST', 'provider has no sign-in window');
    p.openLogin();
    return { ok: true };
  });

  app.post('/api/shutdown', async (_req, reply) => {
    reply.raw.once('finish', deps.onShutdown);
    reply.send({ ok: true });
    return reply;
  });
}
