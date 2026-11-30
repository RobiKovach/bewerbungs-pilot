import { useCallback, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { ErrorBanner } from '../components/ErrorBanner';
import { useSettings } from '../settings';
import { AttachmentsQuestion } from './AttachmentsQuestion';
import { useBatch } from './BatchContext';

/** Starts a batch for the given offers; before the very first one, asks about attachments (spec 0.16.0, 7.1). */
export function useBatchStart(onStarted?: () => void): { start: (ids: string[]) => void; busy: boolean; ui: ReactNode } {
  const { settings, update } = useSettings();
  const { set } = useBatch();
  const [asking, setAsking] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const answered = useRef(false);

  const run = useCallback(async (ids: string[]) => {
    setBusy(true);
    setError(null);
    try { set(await api.startBatch(ids)); onStarted?.(); } catch (err) { setError(err); } finally { setBusy(false); }
  }, [set, onStarted]);

  const start = (ids: string[]) => {
    setError(null);
    if (settings.onboarding.attachmentsAsked) void run(ids);
    else { answered.current = false; setAsking(ids); }
  };
  const done = useCallback(async () => {
    if (answered.current || !asking) return;
    answered.current = true;
    const ids = asking;
    setAsking(null);
    try { await update({ onboarding: { attachmentsAsked: true } }); } catch (err) { setError(err); return; }
    await run(ids);
  }, [asking, update, run]);

  const ui = (
    <>
      {asking ? <AttachmentsQuestion onDone={() => void done()} /> : null}
      {error ? <ErrorBanner error={error} /> : null}
    </>
  );
  return { start, busy, ui };
}
