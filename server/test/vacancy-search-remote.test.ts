import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Profile } from '@bp/shared';
import { AppError } from '../src/errors.js';
import { LlmQueue } from '../src/llm/queue.js';
import { nullLogger, type Logger } from '../src/log.js';
import { buildSearchUrl } from '../src/vacancies/sources/arbeitsagentur.js';
import { MAX_QUERIES, MAX_REMOTE_DETAILS, MAX_REMOTE_QUERIES, planQueries, SearchJob } from '../src/vacancies/search-job.js';
import { REMOTE_REJECT_DAYS, MAX_REMOTE_REJECTS, RemoteRejects } from '../src/vacancies/remote-rejects.js';
import type { SearchQuery, SourceHit } from '../src/vacancies/sources/types.js';
import { VacancyStore } from '../src/vacancies/store.js';
import { details, fakeSource, hit, profileWithWishes, scoringClaude, type FakeSource } from './helpers/vacancies.js';

const WISHES = { jobTitles: ['Webentwickler'], locations: ['Dresden'], radiusKm: 20, remote: 'hybrid' as const };
const FULL = 'Die Stelle ist 100% remote.';
const HYBRID = 'Hybrides Arbeiten: 2 Tage Homeoffice.';

function setup(opts: { source: FakeSource; profile?: Profile; now?: () => Date; logger?: Logger; dir?: string }) {
  const dir = opts.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'bp remote Дані-'));
  const store = new VacancyStore({ file: path.join(dir, 'vacancies.json'), textsDir: path.join(dir, 'texts') });
  store.load();
  const rejectsFile = path.join(dir, 'remote-rejects.json');
  const remoteRejects = new RemoteRejects({ file: rejectsFile, logger: opts.logger ?? nullLogger, now: opts.now });
  remoteRejects.load();
  let ids = 0;
  const job = new SearchJob({
    store, source: opts.source, queue: new LlmQueue(scoringClaude()), logger: opts.logger ?? nullLogger,
    profile: () => opts.profile ?? profileWithWishes(WISHES), language: () => 'de', publishedWithinDays: () => 28,
    stateFile: path.join(dir, 'search-state.json'), pauseMs: 0, newId: () => `id${++ids}`, remoteRejects,
  });
  job.init();
  return { dir, store, job, remoteRejects, rejectsFile };
}
const run = async (job: SearchJob) => { job.start(); await job.whenIdle(); return job.state(); };

/** City query → `city`, remote query → `remote`; texts by id. */
function source(city: SourceHit[], remote: SourceHit[], texts: Record<string, string | Error>) {
  return fakeSource({
    search: (q: SearchQuery) => (q.remoteDe ? remote : city),
    details: (id) => {
      const t = texts[id];
      if (t instanceof Error) throw t;
      const h = [...city, ...remote].find((x) => x.sourceId === id);
      return h ? details(h, t ?? 'Volltext.') : null;
    },
  });
}

describe('remote queries (0.19.0)', () => {
  const w = (over: object) => ({ ...profileWithWishes({}).sections.wishes.data, ...over });

  it('hybrid: city queries first, then one remote query per title without a place', () => {
    const { queries } = planQueries(w({ jobTitles: ['A', 'B'], locations: ['Dresden'], radiusKm: 20, remote: 'hybrid' }), 28);
    expect(queries.map((q) => [q.jobTitle, q.location, q.radiusKm, q.remoteDe])).toEqual([
      ['A', 'Dresden', 20, false], ['B', 'Dresden', 20, false], ['A', null, null, true], ['B', null, null, true]]);
  });
  it('any → also remote queries; onsite → none; remote only → only remote queries', () => {
    expect(planQueries(w({ jobTitles: ['A'], locations: ['X'], remote: 'any' }), 28).queries.map((q) => q.remoteDe)).toEqual([false, true]);
    expect(planQueries(w({ jobTitles: ['A'], locations: ['X'], remote: 'onsite' }), 28).queries.map((q) => q.remoteDe)).toEqual([false]);
    expect(planQueries(w({ jobTitles: ['A'], locations: ['X'], remote: 'remote' }), 28).queries.map((q) => [q.location, q.remoteDe])).toEqual([[null, true]]);
  });
  it('many titles and kinds: the city queries cannot crowd out the remote ones (own cap, "work" only)', () => {
    const titles = Array.from({ length: 11 }, (_, i) => `T${i}`);
    const { queries, truncated } = planQueries(w({ jobTitles: titles, locations: ['Dresden'], remote: 'hybrid', employmentTypes: ['fulltime', 'internship', 'apprenticeship'] }), 28);
    const remote = queries.filter((q) => q.remoteDe);
    expect(queries.filter((q) => !q.remoteDe)).toHaveLength(MAX_QUERIES);
    expect(remote.map((q) => [q.jobTitle, q.kind])).toEqual(titles.map((t) => [t, 'work']));
    expect(truncated).toBe(true);
    const many = Array.from({ length: MAX_REMOTE_QUERIES + 2 }, (_, i) => `R${i}`);
    expect(planQueries(w({ jobTitles: many, locations: ['Dresden'], remote: 'any' }), 28).queries.filter((q) => q.remoteDe)).toHaveLength(MAX_REMOTE_QUERIES);
    // Remote only: the remote queries are the search, every kind, up to MAX_QUERIES.
    const only = planQueries(w({ jobTitles: ['A'], locations: [], remote: 'remote', employmentTypes: ['fulltime', 'apprenticeship'] }), 28).queries;
    expect(only.map((q) => q.kind)).toEqual(['work', 'apprenticeship']);
  });

  it('a remote query asks for "<title> remote" without a place', () => {
    const q = planQueries(w({ jobTitles: ['Webentwickler'], locations: ['Dresden'], radiusKm: 20, remote: 'hybrid' }), 28).queries[1];
    const u = new URL(buildSearchUrl(q, 1));
    expect(u.searchParams.get('was')).toBe('Webentwickler remote');
    expect(u.searchParams.has('wo')).toBe(false);
    expect(u.searchParams.has('umkreis')).toBe(false);
  });
});

describe('remote search (0.19.0)', () => {
  it('a fully remote offer becomes a card marked remoteDe; a hybrid one is dropped and remembered', async () => {
    const full = hit({ sourceId: 'R-FULL', locations: ['München'] });
    const hyb = hit({ sourceId: 'R-HYB', locations: ['Hamburg'] });
    const { job, store, remoteRejects } = setup({ source: source([], [full, hyb], { 'R-FULL': FULL, 'R-HYB': HYBRID }) });
    const s = await run(job);
    expect(s.filteredOut.notFullyRemote).toBe(1);
    const cards = store.list();
    expect(cards.map((v) => [v.sourceId, v.remoteDe, v.remote])).toEqual([['R-FULL', true, 'unknown']]);
    expect(remoteRejects.has('R-HYB')).toBe(true);
    expect(remoteRejects.has('R-FULL')).toBe(false);
  });

  it('an offer the city query also found is a city card: no text check, no remoteDe', async () => {
    const both = hit({ sourceId: 'R-BOTH' });
    const src = source([both], [both], { 'R-BOTH': HYBRID });
    const { job, store } = setup({ source: src });
    const s = await run(job);
    expect(s.filteredOut.notFullyRemote).toBeUndefined();
    expect(store.list().map((v) => [v.sourceId, v.remoteDe])).toEqual([['R-BOTH', undefined]]);
    expect(src.detailCalls).toEqual(['R-BOTH']);
  });

  it('a remembered reject is not read again, and still counted', async () => {
    const hyb = hit({ sourceId: 'R-HYB' });
    const src = source([], [hyb], { 'R-HYB': HYBRID });
    const { job } = setup({ source: src });
    await run(job);
    src.detailCalls.length = 0;
    const s = await run(job);
    expect(src.detailCalls).toEqual([]);
    expect(s.filteredOut.notFullyRemote).toBe(1);
  });

  it('the remote texts are read by turns across the job titles, so the first title cannot take them all (final review I3)', async () => {
    const per = (t: string) => Array.from({ length: MAX_REMOTE_DETAILS }, (_, i) => hit({ sourceId: `${t}-${i}`, title: `${t} ${i}`, company: `Firma ${t}${i}` }));
    const a = per('Webentwickler');
    const b = per('Python');
    const src = fakeSource({
      search: (q: SearchQuery) => (!q.remoteDe ? [] : q.jobTitle === 'Webentwickler' ? a : b),
      details: (id) => { const h = [...a, ...b].find((x) => x.sourceId === id); return h ? details(h, FULL) : null; },
    });
    const { job } = setup({ source: src, profile: profileWithWishes({ ...WISHES, jobTitles: ['Webentwickler', 'Python'] }) });
    await run(job);
    const read = src.detailCalls.map((c) => String(c).split('-')[0]);
    expect(read.slice(0, MAX_REMOTE_DETAILS).filter((t) => t === 'Python').length).toBe(MAX_REMOTE_DETAILS / 2);
  });

  it(`reads at most ${MAX_REMOTE_DETAILS} remote texts per search; the rest wait, not rejected`, async () => {
    const many = Array.from({ length: MAX_REMOTE_DETAILS + 5 }, (_, i) => hit({ sourceId: `R-${i}`, title: `Webentwickler ${i}`, company: `Firma R${i}` }));
    const texts = Object.fromEntries(many.map((h) => [h.sourceId, HYBRID]));
    const src = source([], many, texts);
    const { job, remoteRejects } = setup({ source: src });
    await run(job);
    expect(src.detailCalls).toHaveLength(MAX_REMOTE_DETAILS);
    for (const h of many.slice(MAX_REMOTE_DETAILS)) expect(remoteRejects.has(h.sourceId)).toBe(false);
  });

  it('a text that cannot be read is not remembered as a reject', async () => {
    const h = hit({ sourceId: 'R-ERR' });
    const { job, remoteRejects } = setup({ source: source([], [h], { 'R-ERR': new AppError('SOURCE_UNAVAILABLE', 'down') }) });
    const s = await run(job);
    expect(remoteRejects.has('R-ERR')).toBe(false);
    expect(s.warnings).toContain('someQueriesFailed');
  });

  it('remote and city offers together stay within maxNew; the remote text is read only once', async () => {
    const city = Array.from({ length: 4 }, (_, i) => hit({ sourceId: `C-${i}`, company: `Stadt ${i}` }));
    const remote = Array.from({ length: 4 }, (_, i) => hit({ sourceId: `R-${i}`, company: `Fern ${i}` }));
    const texts = Object.fromEntries(remote.map((h) => [h.sourceId, FULL]));
    const src = source(city, remote, texts);
    const { job, store } = setup({ source: src });
    job.start({ maxNew: 5 });
    await job.whenIdle();
    expect(store.list()).toHaveLength(5);
    for (const h of remote) expect(src.detailCalls.filter((id) => id === h.sourceId).length).toBeLessThanOrEqual(1);
  });

  it('remote only wished: the text check decides, not the remote field of the source', async () => {
    const h = hit({ sourceId: 'R-1', remote: 'unknown', locations: ['Köln'] });
    const { job, store } = setup({ source: source([], [h], { 'R-1': FULL }), profile: profileWithWishes({ ...WISHES, remote: 'remote' }) });
    const s = await run(job);
    expect(s.filteredOut.notRemote).toBeUndefined();
    expect(store.list().map((v) => [v.sourceId, v.remoteDe])).toEqual([['R-1', true]]);
  });

  it('a broken memory file is set aside and the search goes on', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp remote Дані-'));
    fs.writeFileSync(path.join(dir, 'remote-rejects.json'), '{ broken');
    const events: string[] = [];
    const logger: Logger = { ...nullLogger, warn: (e: string) => { events.push(e); } };
    const { job } = setup({ source: source([], [hit({ sourceId: 'R-1' })], { 'R-1': FULL }), dir, logger });
    expect((await run(job)).state).toBe('done');
    expect(events).toContain('remote_rejects_corrupt');
    expect(fs.readdirSync(dir).some((f) => /^remote-rejects\.corrupt-\d+\.json$/.test(f))).toBe(true);
  });
});

describe('RemoteRejects', () => {
  it(`forgets after ${REMOTE_REJECT_DAYS} days and keeps at most ${MAX_REMOTE_REJECTS}`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp rejects-'));
    let now = new Date('2026-12-09T08:00:00Z');
    const r = new RemoteRejects({ file: path.join(dir, 'r.json'), logger: nullLogger, now: () => now });
    r.load();
    r.add(['old']);
    now = new Date(now.getTime() + REMOTE_REJECT_DAYS * 86_400_000);
    expect(r.has('old')).toBe(false);
    r.add(Array.from({ length: MAX_REMOTE_REJECTS + 1 }, (_, i) => `n${i}`));
    const again = new RemoteRejects({ file: path.join(dir, 'r.json'), logger: nullLogger, now: () => now });
    again.load();
    expect(again.has('n0')).toBe(false);
    expect(again.has(`n${MAX_REMOTE_REJECTS}`)).toBe(true);
  });
});
