import fs from 'node:fs';
import path from 'node:path';
import type { Batch } from '@bp/shared';
import { CorruptJsonError, readJson, writeJsonAtomic } from '../data/atomic.js';
import { removeSync } from '../data/remove.js';
import { AppError } from '../errors.js';
import type { Logger } from '../log.js';

export const BATCH_SCHEMA_VERSION = 1;

/**
 * `batch.json` in the data folder (spec 0.16.0, 7.3). It describes work in progress on this PC, so it lives outside the
 * backup folders (profile, vacancies, applications) and is never in a backup or a transfer file.
 */
export class BatchStore {
  constructor(private readonly file: string, private readonly logger: Logger) {}

  /** null = no batch; a broken file is set aside, a file from a newer app left alone (the start-up guard sees it). */
  get(): Batch | null {
    let raw: unknown;
    try {
      raw = readJson<unknown>(this.file);
    } catch (err) {
      if (!(err instanceof CorruptJsonError)) throw err;
      this.setAside();
      return null;
    }
    if (!raw || typeof raw !== 'object') return null;
    const b = raw as Partial<Batch>;
    if (b.schemaVersion !== BATCH_SCHEMA_VERSION || !Array.isArray(b.items) || typeof b.id !== 'string') return null;
    return raw as Batch;
  }

  save(b: Batch): void {
    try {
      writeJsonAtomic(this.file, b);
    } catch (err) {
      throw new AppError('DATA_WRITE_FAILED', String(err).slice(0, 200));
    }
  }

  remove(): void {
    removeSync(this.file);
  }

  private setAside(): void {
    try {
      fs.renameSync(this.file, path.join(path.dirname(this.file), `batch.corrupt-${Date.now()}.json`));
    } catch { /* the next read tries again */ }
    this.logger.warn('batch_corrupt', {});
  }
}
