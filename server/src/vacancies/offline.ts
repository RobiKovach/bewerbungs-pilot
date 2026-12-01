import type { Vacancy } from '@bp/shared';

/** The offer is online again: every removal mark goes, "Keep" included (0.17.0). Used by the search and the batch. */
export function backOnline(v: Vacancy): void {
  delete v.offline;
  delete v.offlineHow;
  delete v.offlineKept;
}
