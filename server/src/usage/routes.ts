import type { FastifyInstance } from 'fastify';
import type { Language } from '@bp/shared';
import type { SettingsStore } from '../data/settings.js';
import { findPersonalData, normEmail } from '../applications/personal-data.js';
import { AppError } from '../errors.js';
import type { Logger } from '../log.js';
import { buildDiagnostics, type DiagnosticsInput } from './diagnostics.js';

const TIMEOUT_MS = 10_000;
const MAX_TEXT = 5000;
// Same as cloud/src/validate.ts: one @, no spaces or control characters, a dot in the domain.
const EMAIL = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u;

export interface UsageRouteDeps {
  settings: SettingsStore;
  version: string;
  /** Base URL of our cloud service. */
  url: string;
  fetch?: typeof fetch;
  logger: Logger;
  /** Inputs for the optional technical data of a problem report (0.18.0); the version is added here. */
  diagnostics: () => Omit<DiagnosticsInput, 'version'>;
}

const feedbackSchema = {
  type: 'object', additionalProperties: false, required: ['kind', 'email', 'text'],
  properties: {
    kind: { type: 'string', enum: ['problem', 'idea'] },
    email: { type: 'string', maxLength: 254 },
    text: { type: 'string', minLength: 1, maxLength: 5000 },
    diagnostics: { type: 'boolean' },
  },
} as const;

/** Unsaved feedback text: empty fields are fine (typing is in progress). */
const checkSchema = {
  type: 'object', additionalProperties: false, propertyNames: { enum: ['text', 'email'] }, required: ['text', 'email'],
  properties: { text: { type: 'string', maxLength: 20000 }, email: { type: 'string', maxLength: 254 } },
} as const;

export async function registerUsageRoutes(app: FastifyInstance, d: UsageRouteDeps): Promise<void> {
  const fetchFn = d.fetch ?? fetch;
  const diagnosticsText = () => buildDiagnostics({ ...d.diagnostics(), version: d.version });

  // Exactly the text a report would carry, so the person can see it before ticking the box.
  app.get('/api/feedback/diagnostics', async () => ({ text: diagnosticsText() }));

  // Feedback goes to the developer, so profile data is NOT allowed here: only the address typed in the dialog is.
  app.post('/api/feedback/check-text', { schema: { body: checkSchema } }, async (req) => {
    const { text, email } = req.body as { text: string; email: string };
    const allowed = { emails: normEmail(email) === '' ? [] : [normEmail(email)], phones: [], postalCodes: [], birthDates: [], links: [] };
    return { warnings: findPersonalData([{ text, where: { part: 'email', field: 'body' } }], allowed) };
  });

  app.post('/api/feedback', {
    // Fastify's Ajv strips unknown keys; here they are refused instead (same as POST /api/updates/dismiss).
    preValidation: async (req) => {
      const b = req.body;
      if (b && typeof b === 'object' && Object.keys(b).some((k) => k !== 'kind' && k !== 'email' && k !== 'text' && k !== 'diagnostics')) {
        throw new AppError('BAD_REQUEST', 'only { kind, email, text, diagnostics } is accepted');
      }
    },
    schema: { body: feedbackSchema },
  }, async (req) => {
    const b = req.body as { kind: string; email: string; text: string; diagnostics?: boolean };
    // The same rules as the cloud service: a typo is told here, not as a service error.
    const email = b.email.trim();
    if (!EMAIL.test(email) || b.text.trim() === '' || Array.from(b.text).length > MAX_TEXT) throw new AppError('BAD_REQUEST', 'invalid email or text');
    const s = d.settings.get();
    const language: Language = s.language ?? 'en';
    const base = { installId: s.usage.installId, version: d.version, language, email, kind: b.kind, text: b.text };
    const send = async (payload: object): Promise<Response> => {
      try {
        // Works whatever the usage ping setting says: the person is writing to us on purpose.
        return await fetchFn(`${d.url}/v1/feedback`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw new AppError('FEEDBACK_FAILED', 'offline', 'offline');
      }
    };
    let res: Response;
    if (b.diagnostics === true) {
      res = await send({ ...base, diagnostics: diagnosticsText() });
      if (res.ok) return { diagnostics: 'sent' };
      // A cloud service from before 0.18.0 refuses the 7th field: the report itself still matters more.
      if (res.status === 400) {
        d.logger.warn('feedback_diagnostics_refused', { statusCode: 400 });
        res = await send(base);
        if (res.ok) return { diagnostics: 'dropped' };
      }
    } else {
      res = await send(base);
      if (res.ok) return { diagnostics: 'none' };
    }
    const limit = res.status === 429;
    throw new AppError('FEEDBACK_FAILED', `${limit ? 'limit' : 'server'} (HTTP ${res.status})`, limit ? 'limit' : 'server');
  });
}
