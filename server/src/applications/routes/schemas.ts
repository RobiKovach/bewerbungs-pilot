// Request schemas and small reply helpers shared by the application routes (0.18.0 split).
import type { FastifyReply } from 'fastify';
import { VACANCY_ID } from '../../vacancies/schema.js';
import { APPLICATION_ID, PACKAGE_LIMITS as L } from '../schema.js';

/** Offer texts shorter than this are stubs (the full text is on a partner site): the dialog warns. */
export const SHORT_TEXT = 600;

export const LANGUAGE = { enum: ['de', 'en'] };
export const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: APPLICATION_ID.source } } };
export const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'";
export const fileParams = {
  type: 'object', required: ['id', 'fileId'],
  properties: { id: { type: 'string', pattern: APPLICATION_ID.source }, fileId: { type: 'string', pattern: '^[0-9a-f-]{36}$' } },
};

export function sendHtml(reply: FastifyReply, html: string) {
  return reply.header('X-Frame-Options', 'SAMEORIGIN').header('Content-Security-Policy', PREVIEW_CSP)
    .type('text/html; charset=utf-8').send(html);
}
export function sendPdf(reply: FastifyReply, data: Buffer, name: string) {
  return reply.type('application/pdf').header('Content-Disposition', `attachment; filename="${name}"`).send(data);
}

export const newQuery = { type: 'object', required: ['vacancyId'], properties: { vacancyId: { type: 'string', pattern: VACANCY_ID.source } } };
export const createBody = { type: 'object', additionalProperties: false, required: ['vacancyId', 'language'], properties: { vacancyId: { type: 'string', pattern: VACANCY_ID.source }, language: LANGUAGE } };
export const languageBody = { type: 'object', additionalProperties: false, required: ['language'], properties: { language: LANGUAGE } };
export const reviseBody = { type: 'object', additionalProperties: false, required: ['instruction'], properties: { instruction: { type: 'string', minLength: 1, maxLength: L.instruction, pattern: '\\S' } } };
export const refreshBody = { type: 'object', additionalProperties: false, required: ['keepProfil'], properties: { keepProfil: { type: 'boolean' }, keepHeadline: { type: 'boolean' } } };
export const line = (max: number) => ({ type: 'string', maxLength: max });
export const letterBody = {
  type: 'object', additionalProperties: false, minProperties: 1,
  properties: {
    recipient: { type: 'array', maxItems: L.recipientLines, items: line(L.line) },
    subject: { type: 'string', minLength: 1, maxLength: L.subject },
    salutation: line(L.salutation),
    paragraphs: { type: 'array', minItems: L.paragraphsMin, maxItems: L.paragraphsMax, items: { type: 'string', minLength: 1, maxLength: L.paragraph } },
    closing: line(L.closing),
    signature: line(L.signature),
  },
};
export const profilBody = { type: 'object', additionalProperties: false, required: ['profil'], properties: { profil: line(L.profil) } };
export const headlineBody = { type: 'object', additionalProperties: false, required: ['headline'], properties: { headline: { type: 'string', minLength: 1, maxLength: L.headline } } };
export const statusBody = {
  type: 'object', additionalProperties: false, required: ['status', 'date'],
  properties: { status: { enum: ['interview', 'rejected', 'offer', 'withdrawn'] }, date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, note: { type: 'string', maxLength: L.note } },
};
export const sendBody = {
  type: 'object', additionalProperties: false, required: ['to', 'subject', 'body'],
  properties: {
    to: { type: 'string', maxLength: L.address, pattern: '^[^\\s@<>,;"]+@[^\\s@<>,;"]+\\.[^\\s@<>,;"]+$' },
    subject: { type: 'string', minLength: 1, maxLength: L.emailSubject, pattern: '^[^\\r\\n]*\\S[^\\r\\n]*$' },
    body: { type: 'string', minLength: 1, maxLength: L.emailBody, pattern: '\\S' },
  },
};
export const amountField = { type: 'string', minLength: 1, maxLength: L.offerField, pattern: '^[^\\r\\n]*\\S[^\\r\\n]*$' };
export const offerReplyBody = { type: 'object', additionalProperties: false, required: ['offered', 'wanted'], properties: { offered: amountField, wanted: amountField } };
export const offerReplyPatch = { type: 'object', additionalProperties: false, required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: L.offerBody, pattern: '\\S' } } };
// propertyNames: Fastify's ajv strips unknown keys (removeAdditional) instead of refusing them; this route refuses.
export const checkTextBody = {
  type: 'object', additionalProperties: false, propertyNames: { enum: ['subject', 'body'] }, required: ['subject', 'body'],
  properties: { subject: { type: 'string', maxLength: 500 }, body: { type: 'string', maxLength: 20000 } },
};
/** Unsaved editor text: like the save bodies, but empty fields are fine (typing is in progress). */
export const checkPackageBody = {
  type: 'object', additionalProperties: false, propertyNames: { enum: ['letter', 'profil', 'headline'] },
  properties: {
    letter: {
      type: 'object', additionalProperties: false,
      propertyNames: { enum: ['recipient', 'subject', 'salutation', 'paragraphs', 'closing', 'signature'] },
      properties: {
        recipient: { type: 'array', maxItems: L.recipientLines, items: line(L.line) },
        subject: line(L.subject),
        salutation: line(L.salutation),
        paragraphs: { type: 'array', maxItems: L.paragraphsMax, items: line(L.paragraph) },
        closing: line(L.closing),
        signature: line(L.signature),
      },
    },
    profil: line(L.profil),
    headline: line(L.headline),
  },
};
export const attachmentsBody = { type: 'object', additionalProperties: false, required: ['ids'], properties: { ids: { type: 'array', maxItems: L.attachments, uniqueItems: true, items: { type: 'string', maxLength: 64 } } } };
