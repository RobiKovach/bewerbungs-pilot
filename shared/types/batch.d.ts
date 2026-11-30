import type { ErrorCode } from './errors.js';

/**
 * The batch (0.16.0, spec section 7): several ticked offers prepared one after another in the background.
 * waiting → checking (still online?) → researching (company facts, contact) → writing (package) → ready, and from
 * there sent (the package left) or skipped; offline = the offer is gone; failed = the package could not be made.
 */
export type BatchItemState = 'waiting' | 'checking' | 'researching' | 'writing' | 'ready' | 'offline' | 'failed' | 'skipped' | 'sent';
export type BatchItemNote = 'englishBelowB2';
export interface BatchItem {
  vacancyId: string;
  state: BatchItemState;
  applicationId: string | null;
  error: ErrorCode | null;
  note: BatchItemNote | null;
  /** "Create anyway": the online check is skipped. */
  force?: boolean;
}
/** paused: null = runs when something waits; 'stopped' = the person pressed Stop; an error code = an AI problem stopped it. */
export interface Batch { schemaVersion: 1; id: string; createdAt: string; items: BatchItem[]; paused: null | 'stopped' | ErrorCode }
/** running = an item is being worked on right now. */
export interface BatchView { batch: (Batch & { running: boolean }) | null }
export type BatchItemAction = 'skip' | 'retry' | 'create-anyway';
