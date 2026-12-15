// Application routes: reminders and replies to a rejection or an offer. Split from applications/routes.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import type { ApplicationPackage } from '@bp/shared';
import { AppError } from '../../errors.js';
import { abortOnClose } from '../../http.js';
import { followUpEmail, rejectionReply, replySubject } from '../../mail/compose.js';
import { selfCopy } from '../../mail/mailer.js';
import { addEvent } from '../status.js';
import { followUpOpen } from '../follow-up.js';
import { packageContext } from '../tasks/context.js';
import { offerReplyTask, offerReplyViolationKinds, offerReplyViolations } from '../tasks/offer-reply.js';
import { withFeedback } from '../tasks/revise-letter.js';
import { PACKAGE_LIMITS as L, validatePackage } from '../schema.js';
import type { ApplicationRouteDeps } from '../routes.js';
import type { RouteContext } from './context.js';
import { idParams, sendBody, offerReplyBody, offerReplyPatch } from './schemas.js';

export function registerReplyRoutes(app: FastifyInstance, d: ApplicationRouteDeps, c: RouteContext): void {
  const { now, view, lockSend, notBusy, mailReady } = c;
  // ---- Reminders ("write again") and replies to a rejection / an offer ----
  const replyAllowed = (p: ApplicationPackage) => p.status === 'rejected' || p.status === 'offer';
  const draftTo = (p: ApplicationPackage) => p.sentEmail?.to ?? p.vacancy.contact?.email ?? '';
  const followUpDone = () => new AppError('CONFLICT', 'a reminder was already sent, marked or dismissed', 'followUpDone');

  /** A reminder or a reply: no attachments, same lock / "sent but not saved" rules as the application email. */
  const sendExtra = async (id: string, kind: 'followUp' | 'reply', allowed: (p: ApplicationPackage) => boolean, mail: { to: string; subject: string; body: string }) => {
    d.activity.refuseDuringRestore();
    notBusy(id);
    const key = `${id}:${kind}`;
    if (d.sentUnsaved.has(key)) throw new AppError('CONFLICT', 'this email was already sent (not saved)', 'sentNotSaved');
    const start = d.store.require(id);
    if (!allowed(start)) throw new AppError('CONFLICT', `${kind} not possible now`, kind === 'followUp' ? 'followUpDone' : undefined);
    const config = d.settings.get().mail;
    if (!config) throw new AppError('MAIL_NOT_CONFIGURED', 'no mailbox connected');
    const unlock = lockSend(id);
    try {
      const secret = await d.secrets.load();
      if (secret === null) throw new AppError('MAIL_NOT_CONFIGURED', 'no secret saved');
      const probe = structuredClone(start);
      addEvent(probe, kind, now().toISOString(), { to: mail.to, messageId: '' });
      if (validatePackage(probe) !== null) throw new AppError('CONFLICT', 'the email could not be recorded on this package', start.history.length >= L.history ? 'historyFull' : undefined);
      const sentEntry = start.history.find((h) => h.kind === 'sent');
      const original = sentEntry?.messageId;
      // SMTP: In-Reply-To with the real Message-ID. Gmail API: Gmail rewrites Message-ID, so join its conversation instead.
      const { messageId, threadId } = await d.mailer.send(config, secret, {
        from: { name: config.senderName, address: config.address }, to: mail.to, ...selfCopy(config), subject: mail.subject, text: mail.body, attachments: [],
        ...(original && /^<[^<>\s]+@[^<>\s]+>$/.test(original) ? { inReplyTo: original } : {}),
        ...(config.kind === 'google' && sentEntry?.threadId ? { threadId: sentEntry.threadId } : {}),
      });
      try {
        d.store.update(id, (p) => {
          if (!allowed(p)) throw new AppError('CONFLICT', 'package changed', 'packageChanged');
          addEvent(p, kind, now().toISOString(), { to: mail.to, messageId: messageId.slice(0, L.messageId), ...(threadId ? { threadId } : {}) });
        });
      } catch {
        d.sentUnsaved.add(key);
        d.logger.error('application_extra_sent_unsaved', { id, kind });
        throw new AppError('CONFLICT', 'the email was sent but the package could not be saved', 'sentNotSaved');
      }
      d.logger.info('application_extra_sent', { id, kind });
      return view(id);
    } catch (err) {
      if (!(err instanceof AppError && err.reason === 'sentNotSaved')) d.logger.warn('application_extra_send_failed', { id, kind, code: err instanceof AppError ? err.code : 'UNKNOWN' });
      throw err;
    } finally {
      unlock();
    }
  };

  app.get('/api/applications/:id/follow-up-draft', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    const p = d.store.require(id);
    if (!followUpOpen(p)) throw followUpDone();
    const email = followUpEmail(p);
    return { to: draftTo(p), subject: email.subject, body: email.text, mailReady: await mailReady() };
  });

  app.post('/api/applications/:id/follow-up/send', { schema: { params: idParams, body: sendBody } }, async (req) => {
    const { id } = req.params as { id: string };
    return sendExtra(id, 'followUp', followUpOpen, req.body as { to: string; subject: string; body: string });
  });

  for (const [path, kind] of [['mark', 'followUp'], ['dismiss', 'followUpDismissed']] as const) {
    app.post(`/api/applications/:id/follow-up/${path}`, { schema: { params: idParams } }, async (req) => {
      const { id } = req.params as { id: string };
      notBusy(id);
      if (!followUpOpen(d.store.require(id))) throw followUpDone();
      d.store.update(id, (p) => addEvent(p, kind, now().toISOString()));
      return view(id);
    });
  }

  app.get('/api/applications/:id/reply-draft', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    const p = d.store.require(id);
    if (!replyAllowed(p)) throw new AppError('CONFLICT', 'there is nothing to reply to');
    const mail = p.status === 'rejected' ? rejectionReply(p) : { subject: replySubject(p), text: p.offerReply?.body ?? '' };
    return { to: draftTo(p), subject: mail.subject, body: mail.text, mailReady: await mailReady() };
  });

  app.post('/api/applications/:id/reply/send', { schema: { params: idParams, body: sendBody } }, async (req) => {
    const { id } = req.params as { id: string };
    return sendExtra(id, 'reply', replyAllowed, req.body as { to: string; subject: string; body: string });
  });

  // ---- Offer reply written by Claude (a request, not a background job; the package changes only on success) ----
  const replying = new Set<string>();

  app.post('/api/applications/:id/offer-reply', { schema: { params: idParams, body: offerReplyBody } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { offered, wanted } = req.body as { offered: string; wanted: string };
    if (!/\d/.test(wanted)) throw new AppError('BAD_REQUEST', 'the wanted amount has no number');
    notBusy(id);
    if (replying.has(id)) throw new AppError('CONFLICT', 'a reply is being written', 'packageBusy');
    const start = d.store.require(id);
    if (start.status !== 'offer') throw new AppError('CONFLICT', 'only a package with an offer can get an offer reply');
    replying.add(id);
    try {
      const ctx = packageContext(d.profile(), start.language, false);
      const signal = abortOnClose(reply);
      const task = offerReplyTask(ctx, start, offered, wanted);
      // AI errors (LLM_LIMIT, LLM_NOT_CHOSEN …) are thrown by the queue and go straight to the person — never retried.
      let answer = await d.queue.runTagged<{ body: string }>(task, signal);
      let violations = offerReplyViolations(answer.value.body, wanted, ctx);
      if (violations.length > 0) {
        answer = await d.queue.runTagged<{ body: string }>(withFeedback(task, violations), signal);
        violations = offerReplyViolations(answer.value.body, wanted, ctx);
      }
      if (violations.length > 0) throw new AppError('LLM_BAD_OUTPUT', offerReplyViolationKinds(violations));
      const { value: { body }, provider } = answer;
      const at = now().toISOString();
      d.store.update(id, (q) => {
        if (q.status !== 'offer') throw new AppError('CONFLICT', 'status changed', 'packageChanged');
        q.offerReply = { offered, wanted, body: body.trim(), createdAt: q.offerReply?.createdAt ?? at, updatedAt: at };
        q.writtenBy = provider;
      });
      d.logger.info('offer_reply', { id, result: 'ok' });
      return view(id);
    } catch (err) {
      d.logger.warn('offer_reply', { id, result: err instanceof AppError ? err.code : 'UNKNOWN' });
      throw err;
    } finally {
      replying.delete(id);
    }
  });

  app.patch('/api/applications/:id/offer-reply', { schema: { params: idParams, body: offerReplyPatch } }, async (req) => {
    const { id } = req.params as { id: string };
    const { body } = req.body as { body: string };
    notBusy(id);
    const p = d.store.require(id);
    if (p.status !== 'offer' || !p.offerReply) throw new AppError('CONFLICT', 'there is no offer reply to edit');
    d.store.update(id, (q) => { q.offerReply = { ...q.offerReply!, body: body.trim(), updatedAt: now().toISOString() }; });
    return view(id);
  });
}
