import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDiagnostics, MAX_DIAGNOSTICS_BYTES } from '../src/usage/diagnostics.js';

const dirs: string[] = [];
function logDir(files: Record<string, string[]>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-diag-'));
  dirs.push(dir);
  for (const [name, lines] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), lines.map((l) => l + '\n').join(''), 'utf8');
  return dir;
}
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const base = { version: '0.18.0', provider: 'chatgpt', mailKind: 'google' as const, schemas: { vacancies: 7, package: 8 }, os: '10.0.26200', node: 'v24.1.0' };
const line = (o: Record<string, unknown>) => JSON.stringify({ ts: '2026-12-02T10:00:00.000Z', ...o });

describe('buildDiagnostics', () => {
  it('keeps only allowed fields of warn/error lines', () => {
    const dir = logDir({ 'app.log': [
      line({ level: 'warn', event: 'app_error', code: 'BAD_REQUEST', reason: 'packageChanged', details: 'skills: "WordPress" in Bewerbung', url: '/api/applications/c307cff6-1111-4222-8333-444455556666/send' }),
      line({ level: 'info', event: 'server_started', port: 4280 }),
      line({ level: 'error', event: 'open_login_failed', provider: 'chatgpt', path: 'C:\\Users\\dd-00-kovrob1\\x', email: 'max@muster.de' }),
    ] });
    const out = buildDiagnostics({ ...base, logDir: dir });
    expect(out).toContain('app_error');
    expect(out).toContain('BAD_REQUEST');
    expect(out).toContain('packageChanged');
    expect(out).toContain('open_login_failed');
    for (const bad of ['WordPress', 'c307cff6', 'dd-00-kovrob1', 'max@muster.de', 'details', '"url"', 'server_started']) expect(out).not.toContain(bad);
  });

  it('starts with the system lines', () => {
    const out = buildDiagnostics({ ...base, logDir: logDir({}) });
    expect(out.split('\n').slice(0, 6)).toEqual(['version: 0.18.0', 'windows: 10.0.26200', 'node: v24.1.0', 'helper: chatgpt', 'mail: google', 'data: package=8 vacancies=7']);
    expect(out).toContain('--- log ---');
  });

  it('drops allowed fields with free text', () => {
    const out = buildDiagnostics({ ...base, logDir: logDir({ 'app.log': [line({ level: 'warn', event: 'x', code: 'some long message with spaces', kind: 'Lebenslauf Max.pdf' })] }) });
    expect(out).not.toContain('some long message');
    expect(out).not.toContain('Lebenslauf');
    expect(out).toContain('"event":"x"');
  });

  it('0.18.2: each field has its own shape — codes in capitals, a known helper, no dots or colons in free tokens', () => {
    const out = buildDiagnostics({ ...base, logDir: logDir({ 'app.log': [
      line({ level: 'warn', event: 'a1', code: 'kovach.de', provider: 'max-mustermann', kind: 'Lebenslauf.pdf', reason: 'mail:smtp.gmx.net', phase: 'sending', statusCode: '500' }),
      line({ level: 'error', event: 'research.write_failed', code: 'LLM_LIMIT', provider: 'chatgpt', reason: 'packageChanged', attempt: 2 }),
    ] }) });
    for (const bad of ['kovach.de', 'max-mustermann', 'Lebenslauf', 'smtp.gmx', '"statusCode":"500"']) expect(out).not.toContain(bad);
    for (const good of ['"phase":"sending"', 'research.write_failed', '"code":"LLM_LIMIT"', '"provider":"chatgpt"', '"reason":"packageChanged"', '"attempt":2']) expect(out).toContain(good);
  });

  it('keeps the last 50, reading app.1.log before app.log', () => {
    const mk = (from: number) => Array.from({ length: 30 }, (_, i) => line({ level: 'warn', event: `e${from + i}` }));
    const out = buildDiagnostics({ ...base, logDir: logDir({ 'app.1.log': mk(0), 'app.log': mk(30) }) });
    const events = out.split('--- log ---\n')[1].trim().split('\n').map((l) => JSON.parse(l).event);
    expect(events).toHaveLength(50);
    expect(events[0]).toBe('e10');
    expect(events[49]).toBe('e59');
  });

  it('survives a missing dir and broken lines', () => {
    expect(() => buildDiagnostics({ ...base, logDir: path.join(os.tmpdir(), 'bp-no-such-dir-xyz') })).not.toThrow();
    const out = buildDiagnostics({ ...base, logDir: logDir({ 'app.log': ['{broken', line({ level: 'warn', event: 'ok' })] }) });
    expect(out).toContain('"event":"ok"');
  });

  it(`stays within ${MAX_DIAGNOSTICS_BYTES} bytes, dropping the oldest first`, () => {
    const v = 'A'.repeat(64);
    const lines = Array.from({ length: 50 }, (_, i) => line({ level: 'error', event: `ev${i}`.padEnd(64, 'x'), code: v, reason: v, provider: v, kind: v, phase: v, step: v, statusCode: 500, attempt: 2 }));
    const out = buildDiagnostics({ ...base, logDir: logDir({ 'app.log': lines }) });
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(MAX_DIAGNOSTICS_BYTES);
    expect(out).toContain('ev49');
    expect(out).not.toContain('"event":"ev0x');
  });
});
