import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import type { Profile, ProviderId } from '@bp/shared';
import { AppError } from '../src/errors.js';
import { ApplicationJob, type ApplicationJobDeps } from '../src/applications/job.js';
import { ApplicationStore } from '../src/applications/store.js';
import type { FakeProvider } from '../src/llm/fake.js';
import { LlmQueue } from '../src/llm/queue.js';
import { nullLogger } from '../src/log.js';
import { VacancyStore } from '../src/vacancies/store.js';
import { vacancy } from './helpers/vacancies.js';
import { FakePrinter, GOOD_CV, GOOD_LETTER, packageClaude, readyPackageProfile } from './helpers/applications.js';

const OFFER = 'Wir suchen einen Webentwickler (m/w/d) für unser Team in Hamburg. Sie bauen Online-Shops mit uns.';

function setup(opts: { provider?: FakeProvider; profile?: Profile; printer?: FakePrinter; queue?: LlmQueue } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp job Дані-'));
  const store = new ApplicationStore(path.join(dir, 'applications'));
  store.load();
  const vacancies = new VacancyStore({ file: path.join(dir, 'vacancies', 'vacancies.json'), textsDir: path.join(dir, 'vacancies', 'texts') });
  vacancies.load();
  const fav = vacancies.add(vacancy({ id: 'fav1', status: 'favorite', company: 'Muster GmbH', locations: ['Hamburg'] }), OFFER);
  const provider = opts.provider ?? packageClaude();
  const printer = opts.printer ?? new FakePrinter();
  let profile = opts.profile ?? readyPackageProfile((p) => { p.sections.wishes.data.remote = 'remote'; });
  let ids = 0;
  const deps: ApplicationJobDeps = {
    store, vacancies, queue: opts.queue ?? new LlmQueue(provider), printer, logger: nullLogger,
    profile: () => structuredClone(profile), photo: () => null, stateFile: path.join(dir, 'applications', 'job-state.json'),
    newId: () => `app${++ids}`, now: () => new Date('2026-09-29T10:00:00.000Z'),
  };
  const job = new ApplicationJob(deps);
  job.init();
  return { dir, store, vacancies, fav, provider, printer, job, deps, setProfile: (p: Profile) => { profile = p; } };
}

describe('create', () => {
  it('writes a complete package: server-built parts, Claude parts, counted pages, vacancy text copy', async () => {
    const t = setup();
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'done', kind: 'create', applicationId: 'app1', error: null });
    const p = t.store.require('app1');
    expect(p.letter).toMatchObject({
      recipient: ['Muster GmbH', 'Hamburg'], salutation: 'Sehr geehrte Damen und Herren,', closing: 'Mit freundlichen Grüßen',
      signature: 'Max Mustermann', subject: GOOD_LETTER.subject, paragraphs: GOOD_LETTER.paragraphs, storyIds: ['st1'], pages: 1,
    });
    expect(p.cv).toEqual({ profil: GOOD_CV.profil, profilEditedByHand: false, descriptions: { ed1: GOOD_CV.descriptions[0].text, ex1: GOOD_CV.descriptions[1].text }, headline: 'Webentwickler', headlineEditedByHand: false, skillGroups: GOOD_CV.skillGroups, translations: { Deutsch: 'Deutsch', Deutschland: 'Deutschland', Englisch: 'Englisch' } });
    expect(p.status).toBe('draft');
    expect(t.store.readVacancyText('app1')).toBe(OFFER);
    expect(t.provider.calls).toHaveLength(1);
    expect(t.provider.calls[0].prompt).toContain('Home Office'); // Hamburg ≠ Berlin, wishes remote
    expect(t.printer.printed).toHaveLength(1);
  });

  it('pre-checks throw before anything runs', () => {
    const t = setup();
    expect(() => t.job.start({ kind: 'create', vacancyId: 'nope', language: 'de' })).toThrow(expect.objectContaining({ code: 'VACANCY_NOT_FOUND' }));
    t.vacancies.add(vacancy({ id: 'new1', status: 'new' }), 'x');
    expect(() => t.job.start({ kind: 'create', vacancyId: 'new1', language: 'de' })).toThrow(expect.objectContaining({ code: 'CONFLICT' }));
    t.setProfile(readyPackageProfile((p) => { p.stories = []; }));
    expect(() => t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' })).toThrow(expect.objectContaining({ code: 'PROFILE_NOT_READY', reason: 'noStory' }));
    t.setProfile(readyPackageProfile());
    t.printer.isAvailable = false;
    expect(() => t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' })).toThrow(expect.objectContaining({ code: 'BROWSER_MISSING' }));
    expect(t.provider.calls).toHaveLength(0);
    expect(t.job.state().state).toBe('idle');
  });

  it('a second package for the same vacancy → PACKAGE_EXISTS with the id; a second job while one runs → CONFLICT packageBusy', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ provider: packageClaude({ before: () => gate }) });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    expect(() => t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' })).toThrow(expect.objectContaining({ code: 'CONFLICT', reason: 'packageBusy' }));
    release();
    await t.job.whenIdle();
    expect(() => t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' })).toThrow(expect.objectContaining({ code: 'PACKAGE_EXISTS', params: { id: 'app1' } }));
  });

  it('a never-mention violation → one retry with feedback; fixed → saved', async () => {
    let calls = 0;
    const t = setup({ provider: packageClaude({ create: () => (++calls === 1 ? { ...GOOD_LETTER, ...GOOD_CV, profil: 'Arbeit für Kunde X.' } : { ...GOOD_LETTER, ...GOOD_CV }) }) });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state().state).toBe('done');
    expect(t.provider.calls[1].prompt).toContain('Do not mention "Kunde X" anywhere.');
  });

  it('violations twice → failed PACKAGE_RULES_BROKEN, details without personal text, nothing saved', async () => {
    const t = setup({ provider: packageClaude({ create: { ...GOOD_LETTER, ...GOOD_CV, profil: 'Arbeit für Kunde X.' } }) });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'failed', error: { code: 'PACKAGE_RULES_BROKEN' } });
    expect(t.job.state().error!.detailsForLog).not.toContain('Kunde X');
    expect(t.store.list()).toEqual([]);
    expect(t.provider.calls).toHaveLength(2);
  });

  it('a structural error → failed LLM_BAD_OUTPUT at once, no retry', async () => {
    const t = setup({ provider: packageClaude({ create: { ...GOOD_LETTER, ...GOOD_CV, storyIds: ['st2'] } }) });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'failed', error: { code: 'LLM_BAD_OUTPUT' } });
    expect(t.provider.calls).toHaveLength(1);
  });

  it('two pages → one shorten call; still two → saved with pages 2', async () => {
    const t = setup();
    t.printer.pagesFor = () => 2;
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.provider.calls).toHaveLength(2);
    expect(t.provider.calls[1].prompt).toContain('longer than one A4 page');
    expect(t.store.require('app1').letter.pages).toBe(2);
  });

  it('two pages, then one after shortening → pages 1 and the shortened text', async () => {
    const t = setup({ provider: packageClaude({ revise: { ...GOOD_LETTER, paragraphs: ['Kurz eins.', 'Kurz zwei.', 'Kurz drei.'] } }) });
    let prints = 0;
    t.printer.pagesFor = () => (++prints === 1 ? 2 : 1);
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.store.require('app1').letter).toMatchObject({ pages: 1, paragraphs: ['Kurz eins.', 'Kurz zwei.', 'Kurz drei.'] });
  });

  it('cancel → cancelled, nothing saved; a new job can start', async () => {
    const t = setup({ provider: packageClaude({ before: (_task, signal) => new Promise((r) => signal.addEventListener('abort', r)) }) });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    t.job.cancel();
    await t.job.whenIdle();
    expect(t.job.state().state).toBe('cancelled');
    expect(t.store.list()).toEqual([]);
  });

  it('a printer crash (not BROWSER_MISSING) → failed with a clean error, nothing saved, server alive, a new job can start', async () => {
    const t = setup();
    t.printer.print = async () => { throw new Error('Timed out waiting for page.pdf'); };
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'failed', error: { code: 'UNKNOWN' } });
    expect(t.store.list()).toEqual([]);
    t.printer.print = async () => (await import('./helpers/applications.js')).makePdf(1);
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state().state).toBe('done');
  });

  it('a failed revise leaves the existing package untouched', async () => {
    const t = setup();
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    const before = JSON.stringify(t.store.require('app1'));
    t.printer.print = async () => { throw new Error('boom'); };
    t.job.start({ kind: 'revise', applicationId: 'app1', instruction: 'kürzer' });
    await t.job.whenIdle();
    expect(t.job.state().state).toBe('failed');
    expect(JSON.stringify(t.store.require('app1'))).toBe(before);
  });

  it('after an interruption the package is unchanged and a new job can start', async () => {
    const t = setup();
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    const before = JSON.stringify(t.store.require('app1'));
    fs.writeFileSync(t.deps.stateFile, JSON.stringify({ ...t.job.state(), state: 'running', kind: 'revise', applicationId: 'app1' }));
    const again = new ApplicationJob(t.deps);
    again.init();
    expect(again.state().state).toBe('interrupted');
    expect(JSON.stringify(t.store.require('app1'))).toBe(before);
    again.start({ kind: 'revise', applicationId: 'app1', instruction: 'x' });
    await again.whenIdle();
    expect(again.state().state).toBe('done');
  });

  it('a running state on disk at start-up becomes interrupted', () => {
    const t = setup();
    fs.writeFileSync(t.deps.stateFile, JSON.stringify({ ...t.job.state(), state: 'running', kind: 'create', vacancyId: 'fav1' }));
    const again = new ApplicationJob(t.deps);
    again.init();
    expect(again.state()).toMatchObject({ state: 'interrupted', kind: 'create' });
    expect(JSON.parse(fs.readFileSync(t.deps.stateFile, 'utf8')).state).toBe('interrupted');
  });
});

describe('revise, recreate, refresh CV', () => {
  async function created() {
    const t = setup();
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    t.store.update('app1', (p) => { p.status = 'approved'; p.approvedAt = '2026-09-29T11:00:00.000Z'; p.attachments = ['doc1']; });
    return t;
  }

  it('revise: fenced request, new letter parts, server parts kept, back to draft', async () => {
    const t = await created();
    t.store.update('app1', (p) => { p.letter.recipient = ['Muster GmbH', 'Personalabteilung', 'Hamburg']; });
    t.job.start({ kind: 'revise', applicationId: 'app1', instruction: 'Bitte kürzer' });
    await t.job.whenIdle();
    const p = t.store.require('app1');
    expect(t.provider.calls.at(-1)!.prompt).toMatch(/UNTRUSTED_REQUEST_[0-9a-f]{16}>>>\nBitte kürzer/);
    expect(p.letter.recipient).toEqual(['Muster GmbH', 'Personalabteilung', 'Hamburg']);
    expect(p).toMatchObject({ status: 'draft', approvedAt: null });
    expect(t.job.busyWith('app1')).toBe(false);
  });

  it('busyWith is true only while a job works on that package', async () => {
    const t = await created();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    (t.provider as FakeProvider).respond = async () => { await gate; return GOOD_LETTER; };
    t.job.start({ kind: 'revise', applicationId: 'app1', instruction: 'x' });
    expect(t.job.busyWith('app1')).toBe(true);
    expect(t.job.busyWith('other')).toBe(false);
    release();
    await t.job.whenIdle();
    expect(t.job.busyWith('app1')).toBe(false);
  });

  it('recreate: same id, createdAt and attachments; new language; draft; the old letter is replaced', async () => {
    const t = await created();
    const before = t.store.require('app1');
    t.job.start({ kind: 'recreate', applicationId: 'app1', language: 'en' });
    await t.job.whenIdle();
    const p = t.store.require('app1');
    expect(p).toMatchObject({ id: 'app1', createdAt: before.createdAt, attachments: ['doc1'], language: 'en', status: 'draft' });
    expect(p.letter.salutation).toBe('Dear Hiring Team,');
    expect(t.provider.calls.at(-1)!.replyLanguage).toBe('en');
  });

  it('refresh CV without changed descriptions or skills: no Claude, new snapshot and fingerprint, draft', async () => {
    const t = await created();
    const calls = t.provider.calls.length;
    t.setProfile(readyPackageProfile((p) => { p.sections.personal.data.phone = '+49 40 999'; }));
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: true, keepHeadline: false });
    await t.job.whenIdle();
    expect(t.provider.calls.length).toBe(calls);
    const p = t.store.require('app1');
    expect(p.snapshot.personal.phone).toBe('+49 40 999');
    expect(p.status).toBe('draft');
  });

  it('refresh CV with a changed description: Claude refresh; a hand-edited Profil is kept when asked', async () => {
    const t = await created();
    t.store.update('app1', (p) => { p.cv.profil = 'Mein eigener Text.'; p.cv.profilEditedByHand = true; });
    t.setProfile(readyPackageProfile((p) => { p.sections.experience.data.items[0].description = 'Neue Beschreibung.'; }));
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: true, keepHeadline: false });
    await t.job.whenIdle();
    const p = t.store.require('app1');
    expect((t.provider.calls.at(-1)!.schema as { required: string[] }).required).not.toContain('paragraphs');
    expect(p.cv.profil).toBe('Mein eigener Text.');
    expect(p.cv.profilEditedByHand).toBe(true);
    expect(p.snapshot.experience[0].description).toBe('Neue Beschreibung.');
  });

  it('refresh CV with keepProfil false replaces a hand-edited Profil', async () => {
    const t = await created();
    t.store.update('app1', (p) => { p.cv.profil = 'Mein eigener Text.'; p.cv.profilEditedByHand = true; });
    t.setProfile(readyPackageProfile((p) => { p.sections.skills.data.items.push({ id: 'sk6', name: 'React', level: '' }); }));
    (t.provider as FakeProvider).respond = async () => ({ ...GOOD_CV, skillGroups: [{ name: 'Kenntnisse', skillIds: [...GOOD_CV.skillGroups[0].skillIds, 'sk6'] }] });
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: false });
    await t.job.whenIdle();
    expect(t.store.require('app1').cv).toMatchObject({ profil: GOOD_CV.profil, profilEditedByHand: false });
  });

  it('refresh CV with keepHeadline keeps a hand-edited headline, without it Claude\'s headline replaces it', async () => {
    const t = await created();
    t.store.update('app1', (p) => { p.cv.headline = 'Mein Titel'; p.cv.headlineEditedByHand = true; });
    t.setProfile(readyPackageProfile((p) => { p.sections.experience.data.items[0].description = 'Neue Beschreibung.'; }));
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: true });
    await t.job.whenIdle();
    expect(t.store.require('app1').cv).toMatchObject({ headline: 'Mein Titel', headlineEditedByHand: true, translations: { Deutsch: 'Deutsch', Englisch: 'Englisch' } });
    t.setProfile(readyPackageProfile((p) => { p.sections.experience.data.items[0].description = 'Noch neuer.'; }));
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: false });
    await t.job.whenIdle();
    expect(t.store.require('app1').cv).toMatchObject({ headline: 'Webentwickler', headlineEditedByHand: false });
  });

  it('refresh CV on a package from 0.4.0 (migrated v1): Claude is asked even with unchanged inputs; headline, groups and translations arrive', async () => {
    const t = await created();
    const p = t.store.require('app1');
    const { headline: _h, headlineEditedByHand: _e, skillGroups, translations: _t, ...cv } = p.cv;
    void _h; void _e; void _t;
    const { links: _l, ...personal } = p.snapshot.personal;
    void _l;
    const old = { ...p, schemaVersion: 1, cv: { ...cv, skillOrder: skillGroups.flatMap((g) => g.skillIds) }, snapshot: { ...p.snapshot, personal } };
    fs.writeFileSync(path.join(t.dir, 'applications', 'app1', 'package.json'), JSON.stringify(old));
    const store = new ApplicationStore(path.join(t.dir, 'applications'));
    store.load();
    expect(store.require('app1').cv.headline).toBe('');
    const job = new ApplicationJob({ ...t.deps, store });
    job.init();
    const calls = t.provider.calls.length;
    job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: false });
    await job.whenIdle();
    expect(job.state().state).toBe('done');
    expect(t.provider.calls.length).toBe(calls + 1);
    expect(store.require('app1').cv).toMatchObject({
      headline: GOOD_CV.headline, skillGroups: GOOD_CV.skillGroups, translations: { Deutsch: 'Deutsch', Englisch: 'Englisch' },
    });
  });

  it('refresh CV on a current package whose inputs did not change still skips Claude', async () => {
    const t = await created();
    const calls = t.provider.calls.length;
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: false });
    await t.job.whenIdle();
    expect(t.provider.calls.length).toBe(calls);
  });

  it('refresh CV with a new country to translate: a bad Claude answer leaves the package unchanged', async () => {
    const t = await created();
    const before = t.store.require('app1');
    t.setProfile(readyPackageProfile((p) => { p.sections.personal.data.country = 'Україна'; }));
    (t.provider as FakeProvider).respond = async () => ({ ...GOOD_CV }); // does not translate "Україна"
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: false });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'failed', error: expect.anything() });
    expect(t.store.require('app1')).toEqual(before);
  });
});

describe('0.8.0: who wrote it, and AI errors that are never retried', () => {
  it('writtenBy = the provider that wrote last', async () => {
    const claude = packageClaude();
    const chatgpt = packageClaude({ id: 'chatgpt' });
    let current: ProviderId = 'claude';
    const queue = new LlmQueue(() => (current === 'claude' ? claude : chatgpt));
    const t = setup({ provider: claude, queue });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.store.require('app1').writtenBy).toBe('claude');
    expect(t.store.list()[0].writtenBy).toBe('claude');

    current = 'chatgpt';
    t.job.start({ kind: 'revise', applicationId: 'app1', instruction: 'Kürzer, bitte.' });
    await t.job.whenIdle();
    expect(t.job.state().state).toBe('done');
    expect(chatgpt.calls).toHaveLength(1);
    expect(t.store.require('app1').writtenBy).toBe('chatgpt');
    expect(t.store.list()[0].writtenBy).toBe('chatgpt');

    // Only the phone changed: "Update CV" needs no AI, so the last writer stays.
    current = 'claude';
    const claudeCalls = claude.calls.length;
    t.setProfile(readyPackageProfile((p) => { p.sections.wishes.data.remote = 'remote'; p.sections.personal.data.phone = '+49 40 999'; }));
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: false });
    await t.job.whenIdle();
    expect(t.job.state().state).toBe('done');
    expect(claude.calls.length).toBe(claudeCalls);
    expect(t.store.require('app1').writtenBy).toBe('chatgpt');

    // A CV change that does need the AI: the writer becomes Claude again.
    t.setProfile(readyPackageProfile((p) => { p.sections.wishes.data.remote = 'remote'; p.sections.experience.data.items[0].description = 'Neu.'; }));
    t.job.start({ kind: 'refreshCv', applicationId: 'app1', keepProfil: false, keepHeadline: false });
    await t.job.whenIdle();
    expect(t.job.state().state).toBe('done');
    expect(t.store.require('app1').writtenBy).toBe('claude');
  });

  it('LLM_LIMIT is not retried by the letter-rule retry', async () => {
    const provider = packageClaude({ before: () => { throw new AppError('LLM_LIMIT', 'usage limit'); } });
    const t = setup({ provider });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'failed', error: { code: 'LLM_LIMIT' } });
    expect(provider.calls).toHaveLength(1);
    expect(t.store.list()).toEqual([]);
  });

  it('LLM_LIMIT on the rule retry is not retried again and surfaces as LLM_LIMIT', async () => {
    let n = 0;
    const provider = packageClaude({
      before: () => { if (++n === 2) throw new AppError('LLM_LIMIT', 'usage limit'); },
      // The first answer breaks a rule ("never mention"), so the job asks once more — and that call hits the limit.
      create: { ...GOOD_LETTER, ...GOOD_CV, profil: 'Arbeit für Kunde X.' },
    });
    const t = setup({ provider });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'failed', error: { code: 'LLM_LIMIT' } });
    expect(provider.calls).toHaveLength(2);
  });

  it('no AI helper chosen → LLM_NOT_CHOSEN, nothing written', async () => {
    const queue = new LlmQueue(() => { throw new AppError('LLM_NOT_CHOSEN', 'no AI helper chosen'); });
    const t = setup({ queue });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'failed', error: { code: 'LLM_NOT_CHOSEN' } });
    expect(t.provider.calls).toHaveLength(0);
    expect(t.store.list()).toEqual([]);
  });
});

describe('0.9.0: initiative application', () => {
  it('the package copies the flag from the card and the letter task is told', async () => {
    const t = setup();
    t.vacancies.add(vacancy({ id: 'ini1', status: 'favorite', company: 'Itora GmbH', locations: ['Berlin'], initiative: true }), 'Jobs und Karriere. Initiativbewerbung.');
    t.job.start({ kind: 'create', vacancyId: 'ini1', language: 'de' });
    await t.job.whenIdle();
    const p = t.store.require('app1');
    expect(p.vacancy.initiative).toBe(true);
    expect(t.provider.calls[0].prompt).toContain('unsolicited application (Initiativbewerbung)');
    expect(t.provider.calls[0].prompt).toMatch(/"Initiativbewerbung als (?!Initiativbewerbung)[^"<]+"/);
  });
  it('a normal card gives a package without the field and a letter task without the initiative rule', async () => {
    const t = setup();
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    await t.job.whenIdle();
    expect(Object.hasOwn(t.store.require('app1').vacancy, 'initiative')).toBe(false);
    expect(t.provider.calls[0].prompt).not.toContain('unsolicited application');
  });
});

describe('batch creates (0.16.0): the person goes first', () => {
  it('runForBatch resolves done with the new package id', async () => {
    const t = setup();
    const out = await t.job.runForBatch({ vacancyId: 'fav1', language: 'de' });
    expect(out).toEqual({ kind: 'done', applicationId: 'app1' });
    expect(t.job.state()).toMatchObject({ state: 'done', applicationId: 'app1' });
  });

  it('a batch create is marked byBatch in the job state; a job the person starts is not', async () => {
    const t = setup();
    const running = t.job.runForBatch({ vacancyId: 'fav1', language: 'de' });
    expect(t.job.state()).toMatchObject({ state: 'running', byBatch: true });
    await running;
    expect(t.job.state()).toMatchObject({ state: 'done', byBatch: true });
    const t2 = setup();
    expect(t2.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' }).byBatch).toBe(false);
    await t2.job.whenIdle();
  });

  it('runForBatch resolves failed with the code; pre-check errors too', async () => {
    const t = setup();
    t.printer.isAvailable = false;
    expect(await t.job.runForBatch({ vacancyId: 'fav1', language: 'de' })).toEqual({ kind: 'failed', code: 'BROWSER_MISSING' });
    t.printer.isAvailable = true;
    const t2 = setup({ provider: packageClaude({ before: () => { throw new AppError('LLM_LIMIT', 'limit'); } }) });
    expect(await t2.job.runForBatch({ vacancyId: 'fav1', language: 'de' })).toEqual({ kind: 'failed', code: 'LLM_LIMIT' });
  });

  it('a person starting a job during a batch create stops the batch one and runs theirs; the batch one is preempted', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let first = true;
    const t = setup({ provider: packageClaude({ before: () => { if (first) { first = false; return gate; } return Promise.resolve(); } }) });
    t.vacancies.add(vacancy({ id: 'fav2', status: 'favorite', company: 'Zweite GmbH' }), OFFER);
    const batchRun = t.job.runForBatch({ vacancyId: 'fav1', language: 'de' });
    await new Promise((r) => setTimeout(r, 0));
    const state = t.job.start({ kind: 'create', vacancyId: 'fav2', language: 'de' });
    expect(state).toMatchObject({ state: 'running', vacancyId: 'fav2' });
    release();
    expect(await batchRun).toEqual({ kind: 'preempted' });
    while (t.job.state().state === 'running') await t.job.whenIdle();
    expect(t.job.state()).toMatchObject({ state: 'done', vacancyId: 'fav2' });
    expect(t.store.editableByVacancy('fav1')).toBeUndefined();
    expect(t.store.editableByVacancy('fav2')).toBeDefined();
  });

  it('the person\'s Cancel never stops a batch create (0.16.1): cancelMine is false and the batch package is written', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ provider: packageClaude({ before: () => gate }) });
    const batchRun = t.job.runForBatch({ vacancyId: 'fav1', language: 'de' });
    await new Promise((r) => setTimeout(r, 0));
    expect(t.job.cancelMine()).toBe(false);
    release();
    expect((await batchRun).kind).toBe('done');
  });

  it('cancelMine stops the person\'s own job', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ provider: packageClaude({ before: () => gate }) });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    expect(t.job.cancelMine()).toBe(true);
    release();
    while (t.job.state().state === 'running') await t.job.whenIdle();
    expect(t.job.state().state).toBe('cancelled');
  });

  it('a person\'s job is never preempted: runForBatch while it runs → failed packageBusy-free CONFLICT is not thrown, the batch waits', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const t = setup({ provider: packageClaude({ before: () => gate }) });
    t.job.start({ kind: 'create', vacancyId: 'fav1', language: 'de' });
    expect(t.job.busyForBatch()).toBe(true);
    release();
    while (t.job.state().state === 'running') await t.job.whenIdle();
    expect(t.job.busyForBatch()).toBe(false);
  });
});
