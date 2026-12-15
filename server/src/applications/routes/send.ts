// Application routes: sending the application by email. Split from applications/routes.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import type { ApplicationPackage } from '@bp/shared';
import { AppError } from '../../errors.js';
import { applicationEmail } from '../../mail/compose.js';
import { selfCopy } from '../../mail/mailer.js';
import { addStatus, assertEditable } from '../status.js';
import { cvHtml } from '../render/cv.js';
import { attachmentFileName, fileNames } from '../render/html.js';
import { letterHtml } from '../render/letter.js';
import { PACKAGE_LIMITS as L, validatePackage } from '../schema.js';
import type { ApplicationRouteDeps } from '../routes.js';
import type { RouteContext } from './context.js';
import { idParams, sendBody } from './schemas.js';

export function registerSendRoutes(app: FastifyInstance, d: ApplicationRouteDeps, c: RouteContext): void {
  const { now, view, lockSend, notBusy, photoOf, chosenDocs, mailReady } = c;
  // ---- Sending by email ----
  const docFileName = attachmentFileName;
  /**
   * Makes names unique within one email (a repeat gets _2, _3 … before the extension, case-insensitive) and keeps every
   * name within the stored limit: the base is shortened, the extension and the _n suffix stay.
   */
  const uniqueNames = <T extends { filename: string }>(files: T[]): T[] => {
    const used = new Set<string>();
    return files.map((f) => {
      const ext = /\.[A-Za-z0-9]{1,8}$/.exec(f.filename)?.[0] ?? '';
      const base = f.filename.slice(0, f.filename.length - ext.length);
      const fit = (suffix: string) => `${base.slice(0, L.fileName - suffix.length - ext.length).replace(/_+$/, '')}${suffix}${ext}`;
      let name = fit('');
      for (let n = 2; used.has(name.toLowerCase()); n++) name = fit(`_${n}`);
      used.add(name.toLowerCase());
      return { ...f, filename: name };
    });
  };
  /** What a successful send records on the package (also run on a copy before sending, to refuse what could not be saved). */
  const markSent = (p: ApplicationPackage, at: string, email: { to: string; subject: string; body: string; messageId: string; threadId?: string; attachments: string[] }) => {
    addStatus(p, 'sent', at, { to: email.to, messageId: email.messageId.slice(0, L.messageId), ...(email.threadId ? { threadId: email.threadId } : {}) });
    p.sentAt = at;
    p.sentEmail = { to: email.to, subject: email.subject, body: email.body, attachments: email.attachments };
  };
  /** The PDFs that would go into the email, freshly printed, with their file names. */
  const mailAttachments = async (id: string) => {
    const p = d.store.require(id);
    const n = fileNames(p.snapshot.personal.fullName, p.vacancy.company, p.language);
    return uniqueNames([
      { filename: n.letter, content: await d.printer.print(letterHtml(p, now())) },
      { filename: n.cv, content: await d.printer.print(cvHtml(p, photoOf(id))) },
      ...chosenDocs(id).map((doc) => ({ filename: docFileName(doc), content: fs.readFileSync(d.files.pathOf(doc)) })),
    ]);
  };


  app.get('/api/applications/:id/send-draft', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    const p = d.store.require(id);
    assertEditable(p);
    const email = applicationEmail(p);
    const attachments = (await mailAttachments(id)).map((a) => ({ name: a.filename, size: a.content.length }));
    return {
      to: p.vacancy.contact?.email ?? '', subject: email.subject, body: email.text, attachments,
      totalSize: attachments.reduce((sum, a) => sum + a.size, 0),
      mailReady: await mailReady(),
    };
  });

  app.post('/api/applications/:id/send', { schema: { params: idParams, body: sendBody } }, async (req) => {
    const { id } = req.params as { id: string };
    const { to, subject, body } = req.body as { to: string; subject: string; body: string };
    // Every check and the lock come before the first await: two quick requests can never both pass.
    // During a restore the mailbox settings and the saved key may belong to different mailboxes for a moment.
    d.activity.refuseDuringRestore();
    notBusy(id);
    if (d.sentUnsaved.has(id)) throw new AppError('CONFLICT', 'this package was already sent (not saved)', 'sentNotSaved');
    const start = d.store.require(id);
    assertEditable(start);
    if (start.status !== 'approved') throw new AppError('CONFLICT', 'only an approved package can be sent');
    const config = d.settings.get().mail;
    if (!config) throw new AppError('MAIL_NOT_CONFIGURED', 'no mailbox connected');
    const unlock = lockSend(id);
    try {
      const password = await d.secrets.load();
      if (password === null) throw new AppError('MAIL_NOT_CONFIGURED', 'no password saved');
      const attachments = await mailAttachments(id);
      // Nothing may have changed the package while it was printed (no await between this check and the send call).
      if (d.job.busyWith(id)) throw new AppError('CONFLICT', 'a job is working on this package', 'packageBusy');
      const current = d.store.require(id);
      if (current.status !== 'approved' || current.updatedAt !== start.updatedAt) throw new AppError('CONFLICT', 'the package changed while it was being prepared', 'packageChanged');
      const email = { to, subject, body, attachments: attachments.map((a) => a.filename) };
      // Refuse before sending whatever could not be saved afterwards (a full history, a field over its limit).
      const probe = structuredClone(current);
      markSent(probe, now().toISOString(), { ...email, messageId: '' });
      if (validatePackage(probe) !== null) {
        throw new AppError('CONFLICT', 'the sent email could not be recorded on this package', current.history.length >= L.history ? 'historyFull' : undefined);
      }
      const { messageId, threadId } = await d.mailer.send(config, password, {
        from: { name: config.senderName, address: config.address }, to, ...selfCopy(config), subject, text: body, attachments,
      });
      const at = now().toISOString();
      try {
        d.store.update(id, (p) => {
          if (p.status !== 'approved') throw new AppError('CONFLICT', 'package is no longer approved', 'packageChanged');
          markSent(p, at, { ...email, messageId, threadId });
        });
      } catch (err) {
        // The email went out: it must never go out a second time, even though the package could not record it.
        d.sentUnsaved.add(id);
        d.logger.error('application_sent_unsaved', { id, code: err instanceof AppError ? err.code : 'UNKNOWN' });
        throw new AppError('CONFLICT', 'the email was sent but the package could not be saved', 'sentNotSaved');
      }
      d.logger.info('application_sent', { id });
      return view(id);
    } catch (err) {
      if (!(err instanceof AppError && err.reason === 'sentNotSaved')) {
        d.logger.warn('application_send_failed', { id, code: err instanceof AppError ? err.code : 'UNKNOWN' });
      }
      throw err;
    } finally {
      unlock();
    }
  });
}
