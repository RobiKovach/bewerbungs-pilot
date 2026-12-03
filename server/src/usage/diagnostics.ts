import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Technical data a person may attach to a problem report (spec 0.18.0 §2). Built only here, from an allowlist: the
 * browser never supplies any of it. Free text (details, messages, URLs, paths, ids) never leaves this machine.
 */
export const MAX_DIAGNOSTICS_BYTES = 16_384;
const MAX_LINES = 50;
const ALLOWED = ['ts', 'level', 'event', 'code', 'reason', 'statusCode', 'provider', 'kind', 'attempt', 'phase', 'step'] as const;
/**
 * Each field has its own shape (0.18.2): a value from a fixed list in our code looks like this; anything else (a sentence, a
 * file name, an address, a host) is dropped. Only the event, which our code always writes itself, may hold a dot.
 */
const SHAPES: Record<string, RegExp> = {
  ts: /^[0-9TZ:.-]{1,32}$/,
  level: /^(warn|error)$/,
  event: /^[A-Za-z][A-Za-z0-9_.]{0,63}$/,
  code: /^[A-Z][A-Z0-9_]{0,63}$/,
  provider: /^(claude|chatgpt)$/,
};
const TOKEN = /^[A-Za-z0-9_-]{1,64}$/;
const NUMBERS = new Set<string>(['statusCode', 'attempt']);
const LOG_FILES = ['app.1.log', 'app.log']; // oldest first

export interface DiagnosticsInput {
  logDir: string;
  version: string;
  provider: string | null;
  mailKind: 'google' | 'smtp' | null;
  schemas: Record<string, number>;
  os?: string;
  node?: string;
}

function readLines(dir: string): string[] {
  const out: string[] = [];
  for (const name of LOG_FILES) {
    try { out.push(...fs.readFileSync(path.join(dir, name), 'utf8').split('\n')); } catch { /* missing or rotating: skip */ }
  }
  return out;
}

function clean(raw: string): string | null {
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  const rec = o as Record<string, unknown>;
  if (rec.level !== 'warn' && rec.level !== 'error') return null;
  const kept: Record<string, unknown> = {};
  for (const k of ALLOWED) {
    const v = rec[k];
    if (NUMBERS.has(k)) { if (typeof v === 'number' && Number.isFinite(v)) kept[k] = v; }
    else if (typeof v === 'string' && (SHAPES[k] ?? TOKEN).test(v)) kept[k] = v;
  }
  return typeof kept.event === 'string' ? JSON.stringify(kept) : null;
}

export function buildDiagnostics(d: DiagnosticsInput): string {
  const data = Object.keys(d.schemas).sort().map((k) => `${k}=${d.schemas[k]}`).join(' ');
  const head = [
    `version: ${d.version}`,
    `windows: ${d.os ?? os.release()}`,
    `node: ${d.node ?? process.version}`,
    `helper: ${d.provider ?? 'none'}`,
    `mail: ${d.mailKind ?? 'none'}`,
    `data: ${data}`,
    '--- log ---',
  ].join('\n') + '\n';
  const entries = readLines(d.logDir).map(clean).filter((l): l is string => l !== null).slice(-MAX_LINES);
  let body = entries.join('\n');
  while (entries.length > 0 && Buffer.byteLength(head + body, 'utf8') > MAX_DIAGNOSTICS_BYTES) {
    entries.shift();
    body = entries.join('\n');
  }
  return head + body;
}
