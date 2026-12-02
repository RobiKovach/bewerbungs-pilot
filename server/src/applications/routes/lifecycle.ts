// Application routes: approve, status, copy and delete. Split from applications/routes.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import type { ApplicationPackage, OutcomeStatus } from '@bp/shared';
import { AppError } from '../../errors.js';
import { touchDraft } from '../job.js';
import { addStatus, canUndo, dateToIso, isFrozen, undoLast } from '../status.js';
import type { ApplicationRouteDeps } from '../routes.js';
import type { RouteContext } from './context.js';
import { idParams, statusBody } from './schemas.js';

export function registerLifecycleRoutes(app: FastifyInstance, d: ApplicationRouteDeps, c: RouteContext): void {
  const { now, view, editable, notBusy, pagesOf, photoOf } = c;
  app.post('/api/applications/:id/approve', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    // Always recount: the stored number may be stale or 0 ("not counted").
    const pages = await pagesOf(id);
    notBusy(id);
    if (pages !== 1) {
      d.store.update(id, (p) => { p.letter.pages = pages; });
      throw new AppError('LETTER_TOO_LONG', `${pages} pages`);
    }
    d.store.update(id, (p) => { const at = now().toISOString(); p.letter.pages = 1; addStatus(p, 'approved', at); p.approvedAt = at; });
    return view(id);
  });

  // Re-counts the letter's pages with the current layout (a stored number can be stale after an app update). Only `pages` changes.
  app.post('/api/applications/:id/recount', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    const pages = await pagesOf(id);
    notBusy(id);
    d.store.update(id, (p) => { p.letter.pages = pages; });
    return view(id);
  });

  app.post('/api/applications/:id/unapprove', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    editable(id);
    notBusy(id);
    d.store.update(id, (p) => touchDraft(p, now()));
    return view(id);
  });

  app.post('/api/applications/:id/submitted', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    notBusy(id);
    if (d.store.require(id).status !== 'approved') throw new AppError('CONFLICT', 'only an approved package can be marked as submitted');
    d.store.update(id, (p) => addStatus(p, 'submitted', now().toISOString()));
    return view(id);
  });

  app.post('/api/applications/:id/status', { schema: { params: idParams, body: statusBody } }, async (req) => {
    const { id } = req.params as { id: string };
    notBusy(id);
    const { status, date, note } = req.body as { status: OutcomeStatus; date: string; note?: string };
    if (!isFrozen(d.store.require(id))) throw new AppError('CONFLICT', 'the package was not sent yet');
    const at = dateToIso(date, now());
    const text = note?.trim();
    d.store.update(id, (p) => { addStatus(p, status, at, text ? { note: text } : {}); p.updatedAt = now().toISOString(); });
    return view(id);
  });

  app.post('/api/applications/:id/status/undo', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    notBusy(id);
    const current = d.store.require(id);
    if (!canUndo(current)) throw new AppError('CONFLICT', 'nothing to undo');
    // Undoing "submitted" makes the package editable again: only one editable package per vacancy (a copy may exist).
    const probe = structuredClone(current);
    undoLast(probe, now().toISOString());
    const other = isFrozen(probe) ? undefined : d.store.editableByVacancy(current.vacancyId);
    if (other && other.id !== id) throw new AppError('CONFLICT', 'the vacancy already has a package that was not sent', 'draftExists', { id: other.id });
    d.store.update(id, (p) => undoLast(p, now().toISOString()));
    return view(id);
  });

  // "Copy as a new draft": a sent package stays untouched; the copy (same letter, CV, attachments, language) can be
  // edited and sent again. Only one package per vacancy may be edited at a time.
  app.post('/api/applications/:id/copy', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    notBusy(id);
    const source = d.store.require(id);
    if (!isFrozen(source)) throw new AppError('CONFLICT', 'only a sent package can be copied');
    const job = d.job.state();
    if (job.state === 'running' && job.vacancyId === source.vacancyId) throw new AppError('CONFLICT', 'a job is working on this vacancy', 'packageBusy');
    const open = d.store.editableByVacancy(source.vacancyId);
    if (open) throw new AppError('CONFLICT', 'the vacancy already has a package that was not sent', 'draftExists', { id: open.id });
    const at = now().toISOString();
    const copy: ApplicationPackage = {
      ...structuredClone(source),
      id: d.newId?.() ?? crypto.randomUUID(),
      status: 'draft', createdAt: at, updatedAt: at, approvedAt: null, history: [], sentAt: null, sentEmail: null, offerReply: null,
    };
    const saved = d.store.save(copy, { vacancyText: d.store.readVacancyText(source.id), photo: photoOf(source.id) });
    d.logger.info('application_copied', { id, copyId: saved.id });
    return view(saved.id);
  });

  app.delete('/api/applications/:id', { schema: { params: idParams } }, async (req) => {
    const { id } = req.params as { id: string };
    notBusy(id);
    d.store.remove(id);
    return { ok: true };
  });
}
