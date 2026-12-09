import fs from 'node:fs';
import path from 'node:path';
import { CorruptJsonError, readJson, writeJsonAtomic } from '../data/atomic.js';
import type { Logger } from '../log.js';

export const REMOTE_REJECT_DAYS = 60;
export const MAX_REMOTE_REJECTS = 3000;
const DAY_MS = 86_400_000;

/**
 * Remote offers the text check turned down (0.19.0, `vacancies/remote-rejects.json`): the next searches do not read
 * them again. Only Arbeitsagentur numbers are kept, nothing about the person. Losing the file costs only extra reads.
 */
export class RemoteRejects {
  /** Insertion order = age order; the oldest are dropped first. */
  private items: Array<[string, number]> = [];

  constructor(private readonly d: { file: string; logger: Logger; now?: () => Date }) {}

  load(): void {
    this.items = [];
    let raw: unknown;
    try {
      raw = readJson<unknown>(this.d.file);
    } catch (err) {
      if (!(err instanceof CorruptJsonError)) throw err;
      this.setAside();
      return;
    }
    if (raw === null || raw === undefined) return;
    const list = (raw as { items?: unknown }).items;
    if (!Array.isArray(list)) { this.setAside(); return; }
    this.items = list.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === 'string' && x[0].length <= 200 && typeof x[1] === 'number')
      .slice(-MAX_REMOTE_REJECTS);
  }

  has(id: string): boolean {
    const min = this.ms() - REMOTE_REJECT_DAYS * DAY_MS;
    return this.items.some(([x, at]) => x === id && at > min);
  }

  /** Never fails a search: a file that cannot be written only means the offers are read again next time. */
  add(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const now = this.ms();
    const min = now - REMOTE_REJECT_DAYS * DAY_MS;
    const fresh = new Set(ids);
    this.items = [...this.items.filter(([x, at]) => at > min && !fresh.has(x)), ...[...fresh].map((x): [string, number] => [x, now])]
      .slice(-MAX_REMOTE_REJECTS);
    try {
      fs.mkdirSync(path.dirname(this.d.file), { recursive: true });
      writeJsonAtomic(this.d.file, { schemaVersion: 1, items: this.items });
    } catch {
      this.d.logger.warn('remote_rejects_write_failed', {});
    }
  }

  private setAside(): void {
    this.d.logger.warn('remote_rejects_corrupt', {});
    try {
      fs.renameSync(this.d.file, path.join(path.dirname(this.d.file), `remote-rejects.corrupt-${this.ms()}.json`));
    } catch {
      // Only a memory: without it the offers are read again.
    }
  }

  private ms(): number { return (this.d.now?.() ?? new Date()).getTime(); }
}
