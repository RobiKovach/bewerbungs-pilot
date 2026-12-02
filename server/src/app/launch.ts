// Opening the app: the shortcut key, the "Starting…" tab and a second click. Split from app.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import { AppError } from '../errors.js';
import { keyMatches } from '../runtime/launch-key.js';
import { LAUNCH_CODE, LAUNCH_PROBE, LaunchCodes, sizedSvg } from '../runtime/launch-code.js';
import type { AppDeps } from '../app.js';

export const launchCodeParams = { type: 'object', required: ['code'], properties: { code: { type: 'string', pattern: LAUNCH_CODE.source } } } as const;
export const launchProbeParams = { type: 'object', required: ['part'], properties: { part: { type: 'string', pattern: LAUNCH_PROBE.source } } } as const;
export const launchTokenParams = { type: 'object', required: ['part'], properties: { part: { type: 'string', pattern: LAUNCH_CODE.source } } } as const;

export function registerLaunchRoutes(app: FastifyInstance, deps: AppDeps): void {
  // The shortcut opens /open?key=…: the right key becomes a session cookie (no Expires = gone when the
  // browser closes; a restart makes a new key anyway). A wrong or missing key just goes on to the app,
  // which then shows "open via the shortcut".
  app.get('/open', async (req, reply) => {
    const { key } = req.query as { key?: string };
    if (keyMatches(typeof key === 'string' ? key : undefined, deps.session.key)) {
      reply.header('Set-Cookie', `${deps.session.cookieName}=${deps.session.key}; HttpOnly; SameSite=Strict; Path=/`);
    }
    return reply.code(303).header('Location', '/').send();
  });

  // "Starting…" tab (0.12.0, runtime/launch-code.ts): the local page asks every port about the public part of its code;
  // only the server that knows the whole code can answer with the right image size…
  const launchCodes = deps.launchCodes ?? new LaunchCodes(Number(new URL(deps.origin()).port) || 80);
  const sessionCookie = () => `${deps.session.cookieName}=${deps.session.key}; HttpOnly; SameSite=Strict; Path=/`;
  app.get('/launch/:part/ready.svg', { schema: { params: launchProbeParams } }, async (req, reply) => {
    const size = launchCodes.probe((req.params as { part: string }).part);
    reply.header('Cache-Control', 'no-store');
    if (!size) return reply.code(404).send();
    return reply.type('image/svg+xml').send(sizedSvg(size));
  });
  // …and then the page sends the secret part here, once: it becomes the session cookie, like /open?key=… (a used or
  // wrong one just goes on to the app, which then shows "open via the shortcut").
  app.get('/launch/:part', { schema: { params: launchTokenParams } }, async (req, reply) => {
    const { part: token } = req.params as { part: string };
    if (launchCodes.redeem(token)) reply.header('Set-Cookie', sessionCookie());
    return reply.code(303).header('Cache-Control', 'no-store').header('Location', '/').send();
  });
  // A second click on the shortcut while the app runs: the new process hands its code to this one (with the key).
  const launchCodeBody = { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string', pattern: LAUNCH_CODE.source } } } as const;
  app.post('/api/launch-code', { schema: { body: launchCodeBody } }, async (req) => {
    if (!launchCodes.register((req.body as { code: string }).code)) throw new AppError('CONFLICT', 'too many launch codes');
    return { ok: true };
  });
  // The second click gave up waiting and opened the browser itself: its late page must not open another tab.
  app.delete('/api/launch-code', { schema: { body: launchCodeBody } }, async (req) => {
    launchCodes.cancel((req.body as { code: string }).code);
    return { ok: true };
  });
  app.get('/api/launch-code/:code', { schema: { params: launchCodeParams } }, async (req) => {
    const { code } = req.params as { code: string };
    return { redeemed: launchCodes.redeemed(code), seen: launchCodes.seen(code) };
  });
}
