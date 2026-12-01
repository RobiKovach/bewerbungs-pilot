import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ApplicationSummary, CompanyResearch, DocLanguage, ErrorCode, Profile, Vacancy } from '@bp/shared';
import type { BatchCreateOutcome } from '../src/applications/job.js';
import { BatchJob, BATCH_LIMIT } from '../src/batch/job.js';
import { BatchStore } from '../src/batch/store.js';
import type { OnlineResult } from '../src/batch/online.js';
import { nullLogger } from '../src/log.js';
import { VacancyStore } from '../src/vacancies/store.js';
import { readyPackageProfile } from './helpers/applications.js';
import { vacancy } from './helpers/vacancies.js';

const DE = 'Wir suchen einen Webentwickler für unser Team. Sie bieten uns Erfahrung mit React und wir bieten Ihnen viel.';
const EN = 'We are looking for a web developer to join our team. You will work with our customers and we offer a lot.';
const research = (state: CompanyResearch['state'], error: ErrorCode | null = null): CompanyResearch => ({
  state, startedAt: null, finishedAt: null, provider: null, language: null, website: '', websiteByPerson: false,
  about: '', news: [], newsFailed: false, redFlags: [], facts: [], sources: [], error,
});

interface Opts {
  online?: (v: Vacancy) => OnlineResult | Promise<OnlineResult>;
  create?: (vacancyId: string, language: DocLanguage) => BatchCreateOutcome | Promise<BatchCreateOutcome>;
  research?: (id: string) => CompanyResearch;
  profile?: Profile;
}

function setup(o: Opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp batch Дані-'));
  const vacancies = new VacancyStore({ file: path.join(dir, 'vacancies', 'vacancies.json'), textsDir: path.join(dir, 'vacancies', 'texts') });
  vacancies.load();
  const store = new BatchStore(path.join(dir, 'batch.json'), nullLogger);
  const packages: ApplicationSummary[] = [];
  const created: Array<{ vacancyId: string; language: DocLanguage }> = [];
  const researched: string[] = [];
  let n = 0;
  let busy = false;
  const packageJob = {
    busyForBatch: () => busy,
    whenIdle: async () => {},
    runForBatch: vi.fn(async (req: { vacancyId: string; language: DocLanguage }): Promise<BatchCreateOutcome> => {
      created.push(req);
      const out = o.create ? await o.create(req.vacancyId, req.language) : { kind: 'done' as const, applicationId: `app${++n}` };
      if (out.kind === 'done') packages.push({ id: out.applicationId, vacancyId: req.vacancyId, status: 'draft' } as ApplicationSummary);
      return out;
    }),
  };
  const researchJob = {
    enqueue: vi.fn((id: string) => { researched.push(id); vacancies.update(id, (v) => { v.research = o.research ? o.research(id) : research('done'); }); }),
    whenDone: vi.fn(async (id: string) => { void id; }),
  };
  const applications = {
    editableByVacancy: (vid: string) => packages.find((p) => p.vacancyId === vid && (p.status === 'draft' || p.status === 'approved')),
    list: () => packages,
  };
  let profile = o.profile ?? readyPackageProfile();
  const online = vi.fn(async (v: Vacancy) => (o.online ? o.online(v) : 'online'));
  const make = () => new BatchJob({
    store, vacancies, applications, packages: packageJob, research: researchJob, online,
    profile: () => structuredClone(profile), logger: nullLogger, newId: () => 'b1', now: () => new Date('2026-11-30T10:00:00.000Z'),
  });
  const job = make();
  job.init();
  const add = (id: string, text = DE, over: Partial<Vacancy> = {}) => vacancies.add(vacancy({ id, status: 'new', ...over }), text);
  const states = (j = job) => j.view().batch?.items.map((i) => `${i.vacancyId}:${i.state}`);
  const items = () => job.view().batch?.items ?? [];
  return {
    dir, vacancies, store, packages, created, researched, packageJob, researchJob, online, job, add, states, items, make,
    setBusy: (b: boolean) => { busy = b; }, setProfile: (p: Profile) => { profile = p; },
  };
}

describe('BatchJob (0.16.0, spec 7.2–7.3)', () => {
  it('three offers → each ready in tick order, one package each, language from the text, cards favourite', async () => {
    const t = setup();
    t.add('a'); t.add('b', EN, { status: 'favorite' }); t.add('c');
    t.job.add(['a', 'b', 'c']);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready', 'b:ready', 'c:ready']);
    expect(t.created).toEqual([{ vacancyId: 'a', language: 'de' }, { vacancyId: 'b', language: 'en' }, { vacancyId: 'c', language: 'de' }]);
    expect(t.items().map((i) => i.applicationId)).toEqual(['app1', 'app2', 'app3']);
    expect(t.vacancies.require('a').status).toBe('favorite');
    expect(t.researched).toEqual(['a', 'b', 'c']);
  });

  it('a gone offer → offline item, card favourite + offline, no research and no package', async () => {
    const t = setup({ online: (v) => (v.id === 'b' ? 'gone' : 'online') });
    t.add('a'); t.add('b');
    t.job.add(['a', 'b']);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready', 'b:offline']);
    expect(t.vacancies.require('b')).toMatchObject({ status: 'favorite', offline: true });
    expect(t.researched).toEqual(['a']);
    expect(t.created.map((c) => c.vacancyId)).toEqual(['a']);
  });

  it('final review I1: an offer the batch finds online loses its removed marks; unknown keeps them', async () => {
    const t = setup({ online: (v) => (v.id === 'a' ? 'online' : 'unknown') });
    const marks = { status: 'favorite' as const, offline: true, offlineHow: 'page' as const, offlineKept: true as const };
    t.add('a', DE, marks); t.add('u', DE, marks);
    t.job.add(['a', 'u']);
    await t.job.whenIdle();
    const a = t.vacancies.require('a');
    expect([a.offline, a.offlineHow, a.offlineKept]).toEqual([undefined, undefined, undefined]);
    expect(t.vacancies.require('u')).toMatchObject({ offline: true, offlineHow: 'page' });
  });

  it('an unknown online answer (network) counts as online', async () => {
    const t = setup({ online: () => 'unknown' });
    t.add('a');
    t.job.add(['a']);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready']);
  });

  it('Review Focus 1: an offer hidden while it waits → skipped, nothing done for it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ create: async (id) => { if (id === 'a') await gate; return { kind: 'done', applicationId: `p-${id}` }; } });
    t.add('a'); t.add('b');
    t.job.add(['a', 'b']);
    await vi.waitFor(() => expect(t.created).toHaveLength(1));
    t.vacancies.update('b', (v) => { v.status = 'hidden'; v.hiddenAt = '2026-11-30T10:01:00.000Z'; });
    release();
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready', 'b:skipped']);
    expect(t.created.map((c) => c.vacancyId)).toEqual(['a']);
    expect(t.researched).toEqual(['a']);
  });

  it('Review Focus 2: an editable package already there → reused, ready, no create', async () => {
    const t = setup();
    t.add('a', DE, { status: 'favorite' });
    t.packages.push({ id: 'mine', vacancyId: 'a', status: 'draft' } as ApplicationSummary);
    t.job.add(['a']);
    await t.job.whenIdle();
    expect(t.items()).toMatchObject([{ state: 'ready', applicationId: 'mine' }]);
    expect(t.created).toEqual([]);
  });

  it('a failed package → failed item with the code; the next offer goes on; Try again runs it again', async () => {
    let fail = true;
    const t = setup({ create: (id) => (id === 'a' && fail ? { kind: 'failed', code: 'LLM_BAD_OUTPUT' } : { kind: 'done', applicationId: `p-${id}` }) });
    t.add('a'); t.add('b');
    t.job.add(['a', 'b']);
    await t.job.whenIdle();
    expect(t.items()).toMatchObject([{ state: 'failed', error: 'LLM_BAD_OUTPUT' }, { state: 'ready' }]);
    fail = false;
    t.job.retry('a');
    await t.job.whenIdle();
    expect(t.items()).toMatchObject([{ state: 'ready', error: null, applicationId: 'p-a' }, { state: 'ready' }]);
  });

  it('0.16.1: an offer hidden while it is checked stays hidden → skipped, no research, no package', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ online: async () => { await gate; return 'online' as const; } });
    t.add('a');
    t.job.add(['a']);
    await vi.waitFor(() => expect(t.online).toHaveBeenCalledTimes(1));
    t.vacancies.update('a', (v) => { v.status = 'hidden'; v.hiddenAt = '2026-11-30T10:01:00.000Z'; });
    release();
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:skipped']);
    expect(t.vacancies.require('a').status).toBe('hidden');
    expect(t.researched).toEqual([]);
    expect(t.created).toEqual([]);
  });

  it('0.16.1: a gone offer hidden while it is checked stays hidden → skipped, not offline', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ online: async () => { await gate; return 'gone' as const; } });
    t.add('a');
    t.job.add(['a']);
    await vi.waitFor(() => expect(t.online).toHaveBeenCalledTimes(1));
    t.vacancies.update('a', (v) => { v.status = 'hidden'; v.hiddenAt = '2026-11-30T10:01:00.000Z'; });
    release();
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:skipped']);
    expect(t.vacancies.require('a').status).toBe('hidden');
  });

  it('0.16.1: an offer hidden while its package is written → skipped in the queue, the card stays hidden', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ create: async (id) => { await gate; return { kind: 'done', applicationId: `p-${id}` }; } });
    t.add('a');
    t.job.add(['a']);
    await vi.waitFor(() => expect(t.created).toHaveLength(1));
    t.vacancies.update('a', (v) => { v.status = 'hidden'; v.hiddenAt = '2026-11-30T10:01:00.000Z'; });
    release();
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:skipped']);
    expect(t.vacancies.require('a').status).toBe('hidden');
  });

  for (const code of ['LLM_LIMIT', 'LLM_NOT_CHOSEN', 'LLM_NOT_LOGGED_IN', 'LLM_NOT_INSTALLED', 'BROWSER_MISSING', 'PROFILE_NOT_READY'] as const) {
    it(`Review Focus 4: ${code} on item 2 → items 2–3 waiting with the code, batch paused; resume continues`, async () => {
      let stop = true;
      const t = setup({ create: (id) => (id === 'b' && stop ? { kind: 'failed', code } : { kind: 'done', applicationId: `p-${id}` }) });
      t.add('a'); t.add('b'); t.add('c');
      t.job.add(['a', 'b', 'c']);
      await t.job.whenIdle();
      const b = t.job.view().batch;
      expect(b?.paused).toBe(code);
      expect(b?.items).toMatchObject([{ state: 'ready' }, { state: 'waiting', error: code }, { state: 'waiting', error: null }]);
      expect(t.created.map((c) => c.vacancyId)).toEqual(['a', 'b']);
      stop = false;
      t.job.resume();
      await t.job.whenIdle();
      expect(t.states()).toEqual(['a:ready', 'b:ready', 'c:ready']);
      expect(t.job.view().batch?.paused).toBeNull();
    });
  }

  it('a research that stopped on LLM_LIMIT pauses the batch too', async () => {
    const t = setup({ research: () => research('failed', 'LLM_LIMIT') });
    t.add('a');
    t.job.add(['a']);
    await t.job.whenIdle();
    expect(t.job.view().batch).toMatchObject({ paused: 'LLM_LIMIT', items: [{ state: 'waiting', error: 'LLM_LIMIT' }] });
    expect(t.created).toEqual([]);
  });

  it('a research that failed for another reason does not stop the package', async () => {
    const t = setup({ research: () => research('failed', 'UNKNOWN') });
    t.add('a');
    t.job.add(['a']);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready']);
  });

  it('a card with research done is not researched again', async () => {
    const t = setup();
    t.add('a', DE, { research: research('done') });
    t.job.add(['a']);
    await t.job.whenIdle();
    expect(t.researched).toEqual([]);
  });

  it('a card whose research is queued or running is waited for (not started again) before the package is written', async () => {
    for (const state of ['queued', 'running'] as const) {
      const t = setup();
      t.add('a', DE, { research: research(state) });
      let packagesWhenResearchDone = -1;
      t.researchJob.whenDone.mockImplementation(async (id: string) => {
        packagesWhenResearchDone = t.created.length;
        t.vacancies.update(id, (v) => { v.research = research('done'); });
      });
      t.job.add(['a']);
      await t.job.whenIdle();
      expect(t.researched).toEqual([]);
      expect(packagesWhenResearchDone).toBe(0);
      expect(t.created).toHaveLength(1);
      expect(t.items()[0].state).toBe('ready');
    }
  });

  it('Stop → the current item finishes its step and waits; resume continues', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ create: async (id) => { if (id === 'a') await gate; return { kind: 'done', applicationId: `p-${id}` }; } });
    t.add('a'); t.add('b');
    t.job.add(['a', 'b']);
    await vi.waitFor(() => expect(t.created).toHaveLength(1));
    t.job.stop();
    release();
    await t.job.whenIdle();
    expect(t.job.view().batch).toMatchObject({ paused: 'stopped' });
    expect(t.states()).toEqual(['a:ready', 'b:waiting']);
    t.job.resume();
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready', 'b:ready']);
  });

  it('a manual job running → the batch waits for it before its own create', async () => {
    const t = setup();
    t.setBusy(true);
    t.add('a');
    t.job.add(['a']);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.created).toEqual([]);
    t.setBusy(false);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready']);
  });

  it('a create given way to the person → the item waits and runs again', async () => {
    let first = true;
    const t = setup({ create: (id) => { if (first) { first = false; return { kind: 'preempted' }; } return { kind: 'done', applicationId: `p-${id}` }; } });
    t.add('a');
    t.job.add(['a']);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready']);
    expect(t.created).toHaveLength(2);
  });

  it('restart with an item in writing → that item runs again; a package made before the restart is reused', async () => {
    const t = setup();
    t.add('a', DE, { status: 'favorite' }); t.add('b', DE, { status: 'favorite' });
    t.store.save({ schemaVersion: 1, id: 'b1', createdAt: '2026-11-30T09:00:00.000Z', paused: null, items: [
      { vacancyId: 'a', state: 'writing', applicationId: null, error: null, note: null },
      { vacancyId: 'b', state: 'waiting', applicationId: null, error: null, note: null },
    ] });
    t.packages.push({ id: 'before', vacancyId: 'a', status: 'draft' } as ApplicationSummary);
    const again = t.make();
    again.init();
    await again.whenIdle();
    expect(t.states(again)).toEqual(['a:ready', 'b:ready']);
    expect(again.view().batch?.items[0].applicationId).toBe('before');
    expect(t.created.map((c) => c.vacancyId)).toEqual(['b']);
  });

  it('a paused batch on disk stays paused after a restart', async () => {
    const t = setup();
    t.add('a');
    t.store.save({ schemaVersion: 1, id: 'b1', createdAt: '2026-11-30T09:00:00.000Z', paused: 'LLM_LIMIT', items: [
      { vacancyId: 'a', state: 'waiting', applicationId: null, error: 'LLM_LIMIT', note: null },
    ] });
    const again = t.make();
    again.init();
    await again.whenIdle();
    expect(t.created).toEqual([]);
    expect(again.view().batch?.paused).toBe('LLM_LIMIT');
  });

  it('add while running → appended at the end; ids already there are ignored', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ create: async (id) => { if (id === 'a') await gate; return { kind: 'done', applicationId: `p-${id}` }; } });
    t.add('a'); t.add('b'); t.add('c');
    t.job.add(['a', 'b']);
    await vi.waitFor(() => expect(t.created).toHaveLength(1));
    t.job.add(['c', 'a']);
    release();
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:ready', 'b:ready', 'c:ready']);
  });

  it(`more than ${BATCH_LIMIT} waiting or running → batchFull, nothing added`, () => {
    const t = setup();
    const ids = Array.from({ length: BATCH_LIMIT + 1 }, (_, i) => `v${i}x`);
    for (const id of ids) t.add(id);
    t.job.stop();
    expect(() => t.job.add(ids)).toThrow(expect.objectContaining({ code: 'CONFLICT', reason: 'batchFull' }));
    expect(t.job.view().batch).toBeNull();
    t.job.add(ids.slice(0, BATCH_LIMIT));
    expect(() => t.job.add([ids[BATCH_LIMIT]])).toThrow(expect.objectContaining({ reason: 'batchFull' }));
  });

  it('add with the profile not ready → PROFILE_NOT_READY; unknown or hidden ids → BAD_REQUEST', () => {
    const t = setup({ profile: readyPackageProfile((p) => { p.stories = []; }) });
    t.add('a');
    expect(() => t.job.add(['a'])).toThrow(expect.objectContaining({ code: 'PROFILE_NOT_READY' }));
    t.setProfile(readyPackageProfile());
    expect(() => t.job.add(['nope'])).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
    t.add('h', DE, { status: 'hidden' });
    expect(() => t.job.add(['h'])).toThrow(expect.objectContaining({ code: 'BAD_REQUEST' }));
  });

  it('an English offer with no English at B2 → note englishBelowB2', async () => {
    const t = setup({ profile: readyPackageProfile((p) => { p.sections.languages.data.items = [{ id: 'l1', language: 'Deutsch', level: 'C1' }] as typeof p.sections.languages.data.items; }) });
    t.add('a', EN);
    t.job.add(['a']);
    await t.job.whenIdle();
    expect(t.items()).toMatchObject([{ state: 'ready', note: 'englishBelowB2' }]);
  });

  it('Review Focus 5: view shows a sent package as sent and a deleted one as skipped', async () => {
    const t = setup();
    t.add('a'); t.add('b');
    t.job.add(['a', 'b']);
    await t.job.whenIdle();
    t.packages[0].status = 'sent';
    t.packages.splice(1, 1);
    expect(t.states()).toEqual(['a:sent', 'b:skipped']);
  });

  it('skip, create anyway and clear', async () => {
    const t = setup({ online: (v) => (v.id === 'b' ? 'gone' : 'online') });
    t.add('a'); t.add('b');
    t.job.add(['a', 'b']);
    await t.job.whenIdle();
    expect(() => t.job.clear()).toThrow(expect.objectContaining({ reason: 'batchRunning' }));
    t.job.skip('a');
    t.job.createAnyway('b');
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:skipped', 'b:ready']);
    expect(t.online).toHaveBeenCalledTimes(2); // b was not checked again
    t.job.skip('b');
    t.job.clear();
    expect(t.job.view().batch).toBeNull();
    expect(fs.existsSync(path.join(t.dir, 'batch.json'))).toBe(false);
  });

  it('an item action without a batch → NOT_FOUND', () => {
    const t = setup();
    expect(() => t.job.skip('a')).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  it('add after everything finished starts a fresh batch', async () => {
    const t = setup();
    t.add('a'); t.add('b');
    t.job.add(['a']);
    await t.job.whenIdle();
    t.job.skip('a');
    t.job.add(['b']);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['b:ready']);
  });

  it('0.16.1: add after everything finished keeps offline and failed items of the last batch (they still need a decision)', async () => {
    const t = setup({ online: (v) => (v.id === 'a' ? 'gone' : 'online'), create: (id) => (id === 'b' ? { kind: 'failed', code: 'LLM_BAD_OUTPUT' } : { kind: 'done', applicationId: `p-${id}` }) });
    t.add('a'); t.add('b'); t.add('c'); t.add('d');
    t.job.add(['a', 'b', 'c']);
    await t.job.whenIdle();
    t.job.skip('c');
    expect(t.states()).toEqual(['a:offline', 'b:failed', 'c:skipped']);
    t.job.add(['d']);
    await t.job.whenIdle();
    expect(t.states()).toEqual(['a:offline', 'b:failed', 'd:ready']);
  });
});

describe('BatchStore', () => {
  it('a broken file is set aside and counts as no batch', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp batch-store-'));
    const file = path.join(dir, 'batch.json');
    fs.writeFileSync(file, '{ not json');
    const warn = vi.fn();
    expect(new BatchStore(file, { ...nullLogger, warn }).get()).toBeNull();
    expect(fs.readdirSync(dir).some((f) => /^batch\.corrupt-\d+\.json$/.test(f))).toBe(true);
    expect(warn).toHaveBeenCalledWith('batch_corrupt', {});
  });
  it('a file from a newer app is left alone and counts as no batch', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp batch-store-'));
    const file = path.join(dir, 'batch.json');
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 2, items: [] }));
    expect(new BatchStore(file, nullLogger).get()).toBeNull();
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).schemaVersion).toBe(2);
  });
});
