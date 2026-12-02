// Browser work counts as activity (an update waits for it). Split from app.ts in 0.18.0; behaviour unchanged.
import type { ReaderLane, ReadSession } from '../vacancies/sources/page-reader.js';
import type { Activity } from '../runtime/activity.js';

/**
 * Reading a link or the Arbeitsagentur contact window can take minutes (a person solves a captcha): while one is open
 * it counts as work in flight, so an update does not start in the middle of it. A page-reader session (0.13.0) counts
 * from its start until its `close`.
 */
export function browserWork<T extends {
  read?: (...a: never[]) => Promise<unknown>; readContact?: (...a: never[]) => Promise<unknown>;
  session?: (signal: AbortSignal, deadlineMs: number, lane?: ReaderLane) => Promise<ReadSession>;
}>(activity: Activity, inner: T): T {
  const wrap = <F extends (...a: never[]) => Promise<unknown>>(fn: F, self: unknown) => (async (...a: never[]) => {
    activity.refuseDuringUpdate();
    const end = activity.begin('browser');
    try { return await fn.apply(self, a); } finally { end(); }
  }) as F;
  const session = inner.session;
  const wrapSession = session ? {
    session: async (signal: AbortSignal, deadlineMs: number, lane?: ReaderLane): Promise<ReadSession> => {
      activity.refuseDuringUpdate();
      const end = activity.begin('browser');
      let s: ReadSession;
      try { s = await session.call(inner, signal, deadlineMs, lane); } catch (err) { end(); throw err; }
      let ended = false;
      return {
        open: (url) => s.open(url),
        close: async () => { try { await s.close(); } finally { if (!ended) { ended = true; end(); } } },
      };
    },
  } : {};
  return {
    ...inner, ...(inner.read ? { read: wrap(inner.read, inner) } : {}), ...(inner.readContact ? { readContact: wrap(inner.readContact, inner) } : {}),
    ...wrapSession,
  };
}
