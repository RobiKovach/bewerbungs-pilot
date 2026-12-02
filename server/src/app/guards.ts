// Who may call us, security headers and the error answers. Split from app.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import { AppError, httpStatusFor } from '../errors.js';
import { keyMatches, readCookie } from '../runtime/launch-key.js';
import type { AppDeps } from '../app.js';

/**
 * Routes anyone on this PC may call without the launch key — matched against the route Fastify chose
 * (`req.routeOptions.url`), never the raw URL. `/` and `/*` are the web files (no personal data in them);
 * the Google callback arrives from accounts.google.com, so the SameSite=Strict cookie is not sent with it
 * (it is protected by state + PKCE and shows fixed texts only).
 */
export const PUBLIC_ROUTES = new Set(['/open', '/launch/:part', '/launch/:part/ready.svg', '/api/health', '/oauth/google/callback', '/', '/*']);
/** What works while the data is from a newer app version: looking, updating, restoring a backup, quitting — nothing that reads or writes the data. */
export const NEWER_DATA_ROUTES = /^\/api\/(health|data-state|settings|updates|backups|feedback|shutdown|launch-code|demo)(\/|$)/;

export const errorBody = (code: string, detailsForLog: string, reason?: string, params?: Record<string, string | number>) => ({
  error: { code, detailsForLog, ...(reason ? { reason } : {}), ...(params ? { params } : {}) },
});

export function registerGuards(app: FastifyInstance, deps: AppDeps): void {
  // Only this PC's browser tab may talk to us: foreign Host = DNS rebinding; a custom header on
  // writes cannot be sent cross-site without a CORS preflight, which we never allow. Decided by
  // method alone (not by matching the request path against '/api/') because the path can be
  // percent-encoded or given in absolute-form and still route to an API handler after decoding.
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').toLowerCase();
    if (!deps.allowedHosts().includes(host)) {
      return reply.code(403).send(errorBody('BAD_REQUEST', `host not allowed: ${host}`));
    }
    // Other programs and other Windows users on this PC can reach 127.0.0.1 too; only the launch key
    // (readable from server.json by this Windows user alone) tells the person's own browser tab apart.
    // An unmatched route (the not-found handler) has no routeOptions.url and therefore needs the key.
    const route = req.routeOptions.url;
    if (!(route !== undefined && PUBLIC_ROUTES.has(route))) {
      const given = req.headers['x-bp-key'];
      const key = typeof given === 'string' ? given : readCookie(req.headers.cookie, deps.session.cookieName);
      if (!keyMatches(key, deps.session.key)) {
        return reply.code(httpStatusFor('NO_SESSION')).send(errorBody('NO_SESSION', 'missing or wrong launch key'));
      }
    }
    if (route?.startsWith('/api/') && !NEWER_DATA_ROUTES.test(route) && deps.dataState?.newer()) {
      return reply.code(httpStatusFor('DATA_NEWER')).send(errorBody('DATA_NEWER', 'the data was written by a newer app version'));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-bp-client'] !== '1') {
      return reply.code(403).send(errorBody('BAD_REQUEST', 'missing X-BP-Client header'));
    }
  });

  // No other website may show our pages inside a frame (clickjacking), and the browser must not guess
  // content types. default-src 'self' covers the Vite build: one external module script + one stylesheet,
  // no inline <script>/<style>, no fonts from elsewhere (React's style={...} goes through CSSOM, which CSP does
  // not restrict). Images additionally allow blob: (img-src below); nothing is loaded from other sites.
  app.addHook('onSend', async (_req, reply, payload) => {
    if (!reply.hasHeader('X-Frame-Options')) reply.header('X-Frame-Options', 'DENY');
    // img-src blob: = the photo the person just picked, shown in the cropper before it is uploaded.
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'");
    reply.header('X-Content-Type-Options', 'nosniff');
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      deps.logger.warn('app_error', { code: err.code, ...(err.reason ? { reason: err.reason } : {}), details: err.detailsForLog, url: req.url });
      return reply.code(httpStatusFor(err.code)).send(errorBody(err.code, err.detailsForLog, err.reason, err.params));
    }
    const e = err as Error & { validation?: unknown; statusCode?: number };
    if (e.validation) {
      deps.logger.warn('validation_error', { message: e.message, url: req.url });
      return reply.code(400).send(errorBody('BAD_REQUEST', e.message));
    }
    // Fastify's own client-error paths (malformed JSON, missing/wrong content-type, payload too
    // large, ...) throw plain errors with a statusCode but no `validation` property.
    if (typeof e.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 500) {
      deps.logger.warn('client_error', { statusCode: e.statusCode, message: e.message, url: req.url });
      return reply.code(e.statusCode).send(errorBody('BAD_REQUEST', e.message));
    }
    deps.logger.error('unhandled_error', { message: e.message, stack: e.stack, url: req.url });
    return reply.code(500).send(errorBody('UNKNOWN', e.message));
  });
}
