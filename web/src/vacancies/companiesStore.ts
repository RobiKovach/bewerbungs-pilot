import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../api';
import type { CompaniesView } from '../types';

/**
 * The followed companies and the follow suggestions (0.19.0), shared by the "Companies I follow" block and every card
 * whose research saw a job board: one request for all of them, and following on a card updates the block. Forgotten when
 * nothing on the page uses it any more, so the next page (or test) reads afresh.
 */
interface Snapshot { view: CompaniesView | null; error: unknown }

let snap: Snapshot = { view: null, error: null };
let users = 0;
let loading = false;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function setCompanies(view: CompaniesView): void {
  snap = { view, error: null };
  emit();
}

function load(): void {
  if (loading) return;
  loading = true;
  api.listCompanies().then(setCompanies, (error: unknown) => { snap = { view: snap.view, error }; emit(); }).finally(() => { loading = false; });
}

/** `enabled: false` = not needed (no board on the card): nothing is read. */
export function useCompanies(enabled = true): Snapshot {
  const s = useSyncExternalStore(subscribe, () => snap);
  useEffect(() => {
    if (!enabled) return undefined;
    users++;
    load();
    return () => {
      users--;
      if (users === 0) snap = { view: null, error: null };
    };
  }, [enabled]);
  return s;
}
