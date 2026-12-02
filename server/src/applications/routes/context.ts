// Helpers every application route module shares: made once per app, so the send locks are one set (0.18.0 split).
import fs from 'node:fs';
import type { ApplicationPackage } from '@bp/shared';
import { AppError } from '../../errors.js';
import { type ApplicationJob } from '../job.js';
import { assertEditable } from '../status.js';
import { countPages } from '../pdf.js';
import { fileNames } from '../render/html.js';
import { letterHtml } from '../render/letter.js';
import { toView } from '../views.js';
import type { ApplicationRouteDeps } from '../routes.js';

export function routeContext(d: ApplicationRouteDeps) {
  const now = d.now ?? (() => new Date());
  /**
   * The package's own copy of the offer text (kept when the vacancy is hidden or compacted), else the live one.
   * Only used for the warnings: a locked file (antivirus, OneDrive) must never fail the package view → null.
   */
  const vacancyTextOf = (p: ApplicationPackage): string | null => {
    try {
      return d.store.readVacancyText(p.id) || d.vacancies.readText(p.vacancyId);
    } catch {
      return null;
    }
  };
  const view = (id: string) => {
    const p = d.store.require(id);
    return toView(p, d.profile(), now(), vacancyTextOf(p), d.vacancies.get(p.vacancyId));
  };
  const editable = (id: string) => assertEditable(d.store.require(id));
  /** Packages with an email in flight: nothing may change them until SMTP answers. */
  const sending = new Set<string>();
  /** Marks the package as sending and tells `activity` (a restore waits for it); returns the unlock. */
  const lockSend = (id: string) => {
    sending.add(id);
    const end = d.activity.begin('send');
    return () => { sending.delete(id); end(); };
  };
  const startJob = (req: Parameters<ApplicationJob['start']>[0]) => {
    d.activity.refuseDuringRestore();
    return d.job.start(req);
  };
  const notBusy = (id: string) => {
    if (sending.has(id)) throw new AppError('CONFLICT', 'this package is being sent', 'packageSending');
    if (d.job.busyWith(id)) throw new AppError('CONFLICT', 'a job is working on this package', 'packageBusy');
  };
  const pagesOf = async (id: string) => countPages(await d.printer.print(letterHtml(d.store.require(id), now())));

  const photoOf = (id: string) => {
    const file = d.store.photoPath(id);
    return file ? { data: fs.readFileSync(file), ext: file.endsWith('.png') ? '.png' as const : '.jpg' as const } : null;
  };
  const names = (id: string) => { const p = d.store.require(id); return fileNames(p.snapshot.personal.fullName, p.vacancy.company, p.language); };
  /** Chosen attachments that still exist in the profile, with their files (spec, section 5: deleted ones are left out). */
  const chosenDocs = (id: string) => {
    const p = d.store.require(id);
    return d.profile().documents.filter((doc) => p.attachments.includes(doc.id) && d.files.exists(doc));
  };

  const mailReady = async () => d.settings.get().mail !== null && (await d.secrets.load()) !== null;
  return { now, vacancyTextOf, view, editable, sending, lockSend, startJob, notBusy, pagesOf, photoOf, names, chosenDocs, mailReady };
}

export type RouteContext = ReturnType<typeof routeContext>;
