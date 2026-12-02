// Application routes: previews and PDF downloads. Split from applications/routes.ts in 0.18.0; behaviour unchanged.
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { AppError } from '../../errors.js';
import { bundlePdfs, type BundlePart } from '../pdf.js';
import { cvHtml } from '../render/cv.js';
import { attachmentFileName } from '../render/html.js';
import { letterHtml } from '../render/letter.js';
import type { ApplicationRouteDeps } from '../routes.js';
import type { RouteContext } from './context.js';
import { idParams, fileParams, sendHtml, sendPdf } from './schemas.js';

export function registerFileRoutes(app: FastifyInstance, d: ApplicationRouteDeps, c: RouteContext): void {
  const { now, photoOf, names, chosenDocs } = c;
  app.get('/api/applications/:id/preview/letter', { schema: { params: idParams } }, async (req, reply) =>
    sendHtml(reply, letterHtml(d.store.require((req.params as { id: string }).id), now())));

  app.get('/api/applications/:id/preview/cv', { schema: { params: idParams } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return sendHtml(reply, cvHtml(d.store.require(id), photoOf(id)));
  });

  app.get('/api/applications/:id/pdf/letter', { schema: { params: idParams } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return sendPdf(reply, await d.printer.print(letterHtml(d.store.require(id), now())), names(id).letter);
  });

  app.get('/api/applications/:id/pdf/cv', { schema: { params: idParams } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return sendPdf(reply, await d.printer.print(cvHtml(d.store.require(id), photoOf(id))), names(id).cv);
  });

  app.get('/api/applications/:id/pdf/attachment/:fileId', { schema: { params: fileParams } }, async (req, reply) => {
    const { id, fileId } = req.params as { id: string; fileId: string };
    const doc = chosenDocs(id).find((x) => x.id === fileId);
    if (!doc) throw new AppError('NOT_FOUND', `attachment ${fileId}`);
    return sendPdf(reply, fs.readFileSync(d.files.pathOf(doc)), attachmentFileName(doc));
  });

  app.get('/api/applications/:id/pdf/bundle', { schema: { params: idParams } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = d.store.require(id);
    const parts: BundlePart[] = [
      { name: 'letter', data: await d.printer.print(letterHtml(p, now())) },
      { name: 'cv', data: await d.printer.print(cvHtml(p, photoOf(id))) },
      ...chosenDocs(id).map((doc) => ({ name: doc.label || doc.originalName, data: fs.readFileSync(d.files.pathOf(doc)) })),
    ];
    return sendPdf(reply, await bundlePdfs(parts), names(id).bundle);
  });
}
