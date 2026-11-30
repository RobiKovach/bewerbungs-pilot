import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api';
import type { BatchItemState, BatchView } from '../types';

interface BatchCtx { view: BatchView; refresh: () => Promise<void>; set: (v: BatchView) => void }

// Outside a provider (a page tested on its own) there is simply no batch.
const Ctx = createContext<BatchCtx>({ view: { batch: null }, refresh: async () => {}, set: () => {} });

/** Items the batch still works on or that wait for the person: such a vacancy cannot be ticked again. */
export const ACTIVE_STATES: readonly BatchItemState[] = ['waiting', 'checking', 'researching', 'writing', 'ready'];

/** The batch for every page (0.16.0): asked every 2 s while it works, every 15 s otherwise. */
export function BatchProvider({ children, runningMs = 2000, idleMs = 15000 }: { children: ReactNode; runningMs?: number; idleMs?: number }) {
  const [view, setView] = useState<BatchView>({ batch: null });
  const refresh = useCallback(async () => {
    try { setView(await api.batch()); } catch { /* the next poll tries again */ }
  }, []);
  const running = view.batch?.running ?? false;
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const id = setInterval(() => void refresh(), running ? runningMs : idleMs);
    return () => clearInterval(id);
  }, [refresh, running, runningMs, idleMs]);
  const value = useMemo(() => ({ view, refresh, set: setView }), [view, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useBatch = (): BatchCtx => useContext(Ctx);
