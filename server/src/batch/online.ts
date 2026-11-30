import type { ErrorCode, Vacancy } from '@bp/shared';
import { AppError } from '../errors.js';
import type { Logger } from '../log.js';
import { isPageGone, type PageReader } from '../vacancies/sources/page-reader.js';
import type { VacancySource } from '../vacancies/sources/types.js';

/**
 * "Is the offer still online?" before the batch prepares it (spec 0.16.0, 7.2 step 1). 'unknown' = the check itself
 * failed (network, a slow page): the caller goes on as if online — a package is better than a lost offer.
 */
export type OnlineResult = 'online' | 'gone' | 'unknown';

export interface OnlineDeps { source: VacancySource; reader: PageReader; logger: Logger }

const PAGE_DEADLINE_MS = 25_000;
/** Where boards send a removed offer: their home page or their job list. */
const LANDING_PATHS = new Set(['', '/search', '/suche', '/jobs', '/stellen', '/stellenangebote', '/jobsuche', '/karriere', '/careers']);

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function landedOnListing(original: string, final: string): boolean {
  try {
    const a = new URL(original);
    const b = new URL(final);
    const path = b.pathname.replace(/\/+$/, '').toLowerCase();
    return a.pathname.replace(/\/+$/, '').toLowerCase() !== path && LANDING_PATHS.has(path);
  } catch {
    return false;
  }
}

async function pastedLink(v: Vacancy, d: OnlineDeps, signal: AbortSignal): Promise<OnlineResult> {
  // The reader takes an absolute deadline (a time stamp), not a duration.
  const session = await d.reader.session(signal, Date.now() + PAGE_DEADLINE_MS, 'background');
  try {
    const read = await session.open(v.url);
    if (landedOnListing(v.url, read.url)) return 'gone';
    const title = letters(v.title).slice(0, 40);
    return title === '' || letters(read.text).includes(title) ? 'online' : 'gone';
  } catch (err) {
    if (isPageGone(err)) return 'gone';
    throw err;
  } finally {
    await session.close().catch(() => undefined);
  }
}

async function check(v: Vacancy, d: OnlineDeps, signal: AbortSignal): Promise<OnlineResult> {
  if (v.source === 'arbeitsagentur') return v.sourceId && !(await d.source.isOnline(v.sourceId, signal)) ? 'gone' : 'online';
  // The search keeps `offline` from the last read of the company's board: no request of our own.
  if (v.source === 'company') return v.offline === true ? 'gone' : 'online';
  if (v.initiative === true || v.url === '') return 'online';
  return pastedLink(v, d, signal);
}

export async function checkOnline(v: Vacancy, d: OnlineDeps, signal: AbortSignal): Promise<OnlineResult> {
  try {
    return await check(v, d, signal);
  } catch (err) {
    if (signal.aborted) throw err;
    const code: ErrorCode = err instanceof AppError ? err.code : 'UNKNOWN';
    d.logger.info('batch.online_unknown', { source: v.source, code });
    return 'unknown';
  }
}
