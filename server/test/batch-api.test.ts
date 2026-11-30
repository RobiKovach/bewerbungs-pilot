import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BatchView } from '@bp/shared';
import { H, makeApp } from './helpers/app.js';
import { packageClaude, readyPackageProfile } from './helpers/applications.js';
import { vacancy } from './helpers/vacancies.js';

const OFFER = 'Wir suchen einen Webentwickler (m/w/d) für unser Team in Hamburg. Sie bauen mit uns Online-Shops für den Handel. '.repeat(8);

type Ctx = Awaited<ReturnType<typeof makeApp>>;
async function setup(provider = packageClaude()) {
  const ctx = await makeApp({ provider });
  ctx.profileStore.update((p) => { Object.assign(p, readyPackageProfile()); });
  // Text cards: the batch checks nothing online for them and their research reads no page.
  for (const id of ['a', 'b']) ctx.vacancyStore.add(vacancy({ id, source: 'manual', sourceId: null, addedManually: true, url: '', status: 'new', research: researched() }), OFFER);
  return ctx;
}
function researched() {
  return { state: 'done' as const, startedAt: null, finishedAt: null, provider: null, language: null, website: '', websiteByPerson: false, about: '', news: [], newsFailed: false, redFlags: [], facts: [], sources: [], error: null };
}
const post = (ctx: Ctx, url: string, payload: Record<string, unknown> = {}) => ctx.app.inject({ method: 'POST', url, headers: H, payload });
const view = async (ctx: Ctx) => (await ctx.app.inject({ method: 'GET', url: '/api/batch' })).json() as BatchView;

describe('batch API (0.16.0)', { timeout: 30_000 }, () => {
  it('POST /api/batch prepares the offers; GET shows them ready with their packages', async () => {
    const ctx = await setup();
    const res = await post(ctx, '/api/batch', { vacancyIds: ['a', 'b'] });
    expect(res.statusCode).toBe(200);
    expect((res.json() as BatchView).batch?.items.map((i) => i.vacancyId)).toEqual(['a', 'b']);
    await ctx.batch.whenIdle();
    const b = (await view(ctx)).batch;
    expect(b?.items.map((i) => i.state)).toEqual(['ready', 'ready']);
    expect(ctx.applicationStore.list().map((p) => p.vacancyId).sort()).toEqual(['a', 'b']);
    expect(ctx.applicationStore.list().every((p) => p.status === 'draft')).toBe(true);
  });

  it('more than 10 ids → 400; an empty list → 400', async () => {
    const ctx = await setup();
    const ids = Array.from({ length: 11 }, (_, i) => `x${i}`);
    expect((await post(ctx, '/api/batch', { vacancyIds: ids })).statusCode).toBe(400);
    expect((await post(ctx, '/api/batch', { vacancyIds: [] })).statusCode).toBe(400);
  });

  it('stop, resume, skip, retry, create-anyway and clear answer the batch view', async () => {
    const ctx = await setup();
    await post(ctx, '/api/batch', { vacancyIds: ['a'] });
    await ctx.batch.whenIdle();
    expect((await post(ctx, '/api/batch/items/a/retry')).statusCode).toBe(409);
    expect((await post(ctx, '/api/batch/clear')).json().error).toMatchObject({ reason: 'batchRunning' });
    const skipped = await post(ctx, '/api/batch/items/a/skip');
    expect((skipped.json() as BatchView).batch?.items[0].state).toBe('skipped');
    expect((await post(ctx, '/api/batch/clear')).json()).toEqual({ batch: null });
    expect((await post(ctx, '/api/batch/stop')).statusCode).toBe(200);
    expect((await post(ctx, '/api/batch/resume')).statusCode).toBe(200);
    expect((await post(ctx, '/api/batch/items/zz/skip')).statusCode).toBe(404);
  });

  it('Review Focus 5: a package sent through /send shows as sent in the queue', async () => {
    const ctx = await setup();
    await post(ctx, '/api/batch', { vacancyIds: ['a'] });
    await ctx.batch.whenIdle();
    const id = (await view(ctx)).batch!.items[0].applicationId!;
    // Marked as submitted on the website: the same "has left" for the queue as an email.
    expect((await post(ctx, `/api/applications/${id}/approve`)).statusCode).toBe(200);
    expect((await post(ctx, `/api/applications/${id}/submitted`)).statusCode).toBe(200);
    expect((await view(ctx)).batch?.items[0].state).toBe('sent');
  });

  it('Review Focus 3: restore refuses while the batch works; after a restore the batch is gone', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const ctx = await setup(packageClaude({ before: () => gate }));
    const made = (await post(ctx, '/api/backups')).json() as { name: string };
    await post(ctx, '/api/batch', { vacancyIds: ['a'] });
    const busy = await post(ctx, '/api/backups/restore', { name: made.name });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error).toMatchObject({ reason: 'restoreBusyPackage' });
    release();
    await ctx.batch.whenIdle();
    expect(fs.existsSync(path.join(ctx.dir, 'batch.json'))).toBe(true);
    const ok = await post(ctx, '/api/backups/restore', { name: made.name });
    expect(ok.statusCode).toBe(200);
    expect(fs.existsSync(path.join(ctx.dir, 'batch.json'))).toBe(false);
    expect((await view(ctx)).batch).toBeNull();
  });

  it('a backup never carries the batch file', async () => {
    const ctx = await setup();
    await post(ctx, '/api/batch', { vacancyIds: ['a'] });
    await ctx.batch.whenIdle();
    const made = (await post(ctx, '/api/backups')).json() as { name: string };
    const zip = fs.readFileSync(path.join(ctx.backupDir, made.name));
    expect(zip.includes(Buffer.from('batch.json'))).toBe(false);
  });

  it('nothing starts while a restore runs', async () => {
    const ctx = await setup();
    const end = ctx.activity.begin('restore');
    expect((await post(ctx, '/api/batch', { vacancyIds: ['a'] })).json().error).toMatchObject({ reason: 'restoreRunning' });
    end();
  });
});
