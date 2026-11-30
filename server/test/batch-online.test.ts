import { describe, expect, it, vi } from 'vitest';
import { checkOnline } from '../src/batch/online.js';
import { AppError } from '../src/errors.js';
import { nullLogger } from '../src/log.js';
import type { VacancySource } from '../src/vacancies/sources/types.js';
import type { PageRead, PageReader } from '../src/vacancies/sources/page-reader.js';
import { vacancy } from './helpers/vacancies.js';

const signal = () => new AbortController().signal;
const source = (isOnline: VacancySource['isOnline']) => ({ id: 'arbeitsagentur', search: vi.fn(), details: vi.fn(), isOnline: vi.fn(isOnline) }) as unknown as VacancySource;
const reader = (open: (url: string) => Promise<PageRead>) => {
  const close = vi.fn(async () => {});
  const r = { read: vi.fn(), session: vi.fn(async () => ({ open, close })) } as unknown as PageReader;
  return { r, close, session: r.session as ReturnType<typeof vi.fn> };
};
const page = (url: string, text: string): PageRead => ({ url, text, links: [] });
const gone404 = new AppError('BAD_REQUEST', 'page not readable: status 404', 'pageUnreadable');
const unusedSource = source(async () => { throw new Error('not asked'); });
const unusedReader = () => reader(async () => { throw new Error('not asked'); });
const TITLE = 'Webentwickler (m/w/d) Frontend';
const pasted = (over = {}) => vacancy({ source: 'manual', sourceId: null, addedManually: true, title: TITLE, url: 'https://jobs.example.de/stelle/42', ...over });

describe('checkOnline (0.16.0, spec 7.2 step 1)', () => {
  it('Arbeitsagentur: isOnline false → gone', async () => {
    const v = vacancy({ source: 'arbeitsagentur', sourceId: '10001-1' });
    expect(await checkOnline(v, { source: source(async () => false), reader: unusedReader().r, logger: nullLogger }, signal())).toBe('gone');
  });
  it('Arbeitsagentur: isOnline true → online', async () => {
    const v = vacancy({ source: 'arbeitsagentur', sourceId: '10001-1' });
    expect(await checkOnline(v, { source: source(async () => true), reader: unusedReader().r, logger: nullLogger }, signal())).toBe('online');
  });
  it('Arbeitsagentur down → unknown, logged', async () => {
    const logger = { ...nullLogger, info: vi.fn() };
    const v = vacancy({ source: 'arbeitsagentur', sourceId: '10001-1' });
    const s = source(async () => { throw new AppError('SOURCE_UNAVAILABLE', 'network'); });
    expect(await checkOnline(v, { source: s, reader: unusedReader().r, logger }, signal())).toBe('unknown');
    expect(logger.info).toHaveBeenCalledWith('batch.online_unknown', { source: 'arbeitsagentur', code: 'SOURCE_UNAVAILABLE' });
  });
  it('company feed: the offline flag from the last feed read → gone, nothing is read', async () => {
    const rd = unusedReader();
    expect(await checkOnline(vacancy({ source: 'company', sourceId: 'gh:acme:1', offline: true }), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('gone');
    expect(await checkOnline(vacancy({ source: 'company', sourceId: 'gh:acme:1' }), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('online');
    expect(rd.session).not.toHaveBeenCalled();
  });
  it('pasted link answering 404 → gone; the session is closed', async () => {
    const rd = reader(async () => { throw gone404; });
    expect(await checkOnline(pasted(), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('gone');
    expect(rd.close).toHaveBeenCalled();
  });
  it('asks the reader for a session that ends in the future (an absolute deadline, ~25 s from now)', async () => {
    const rd = reader(async () => page('https://jobs.example.de/stelle/42', TITLE));
    const before = Date.now();
    await checkOnline(pasted(), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal());
    const deadline = rd.session.mock.calls[0][1] as number;
    expect(deadline).toBeGreaterThanOrEqual(before + 20_000);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 30_000);
  });
  it('pasted link redirected to the board home or its search → gone', async () => {
    for (const to of ['https://jobs.example.de/', 'https://jobs.example.de/suche', 'https://jobs.example.de/jobs/']) {
      const rd = reader(async () => page(to, `Alle Jobs. ${TITLE}`));
      expect(await checkOnline(pasted(), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('gone');
    }
  });
  it('pasted link without the offer title on the page → gone', async () => {
    const rd = reader(async () => page('https://jobs.example.de/stelle/42', 'Diese Stelle ist leider nicht mehr verfügbar.'));
    expect(await checkOnline(pasted(), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('gone');
  });
  it('pasted link with the title in another case and punctuation → online', async () => {
    const rd = reader(async () => page('https://jobs.example.de/stelle/42', 'Wir suchen: WEBENTWICKLER (M/W/D) – FRONTEND in Dresden'));
    expect(await checkOnline(pasted(), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('online');
  });
  it('reader timeout or other unreadable page → unknown', async () => {
    const rd = reader(async () => { throw new AppError('BAD_REQUEST', 'page not readable: timeout', 'pageUnreadable'); });
    expect(await checkOnline(pasted(), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('unknown');
  });
  it('text-only card and initiative card → online without reading', async () => {
    const rd = unusedReader();
    expect(await checkOnline(pasted({ url: '' }), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('online');
    expect(await checkOnline(pasted({ initiative: true }), { source: unusedSource, reader: rd.r, logger: nullLogger }, signal())).toBe('online');
    expect(rd.session).not.toHaveBeenCalled();
  });
  it('a stop while checking is passed on, not swallowed as unknown', async () => {
    const ctrl = new AbortController();
    const rd = reader(async () => { ctrl.abort(); throw new AppError('LLM_CANCELLED', 'stopped'); });
    await expect(checkOnline(pasted(), { source: unusedSource, reader: rd.r, logger: nullLogger }, ctrl.signal)).rejects.toMatchObject({ code: 'LLM_CANCELLED' });
  });
});
