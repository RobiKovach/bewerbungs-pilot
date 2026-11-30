import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { ErrorBanner } from '../components/ErrorBanner';
import type { BatchView } from '../types';
import { useBatch } from './BatchContext';

const DONE = new Set(['ready', 'offline', 'failed', 'skipped', 'sent']);

/** One line under the top menu while a batch works or has applications to review (spec 0.16.0, 7.4). */
/** `onReview`: shown on the review page itself — only while offers are still being prepared, without "Review now". */
export function BatchProgress({ onReview = false }: { onReview?: boolean } = {}) {
  const { t } = useTranslation();
  const { view, set } = useBatch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const b = view.batch;
  if (!b) return null;
  const total = b.items.length;
  const done = b.items.filter((i) => DONE.has(i.state)).length;
  const ready = b.items.filter((i) => i.state === 'ready').length;
  const waiting = b.items.some((i) => !DONE.has(i.state));
  if (!b.running && !b.paused && ready === 0) return null;
  if (!waiting && (ready === 0 || onReview)) return null;

  const call = async (fn: () => Promise<BatchView>) => {
    setBusy(true);
    setError(null);
    try { set(await fn()); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const review = ready > 0 && !onReview ? <a className="btn small" href="#/review">{t('batch.reviewNow')}</a> : null;
  return (
    <div className="card batch-progress" role="status">
      {b.paused && b.paused !== 'stopped' ? <ErrorBanner error={new ApiError(b.paused, '')} /> : null}
      <div className="btn-row">
        <span>{waiting ? t('batch.progress', { done, total, ready }) : t('batch.readyToReview', { count: ready })}</span>
        {b.paused === 'stopped' ? <span className="muted">{t('batch.stopped')}</span> : null}
        {review}
        {waiting && b.running && !b.paused ? <button type="button" className="btn small ghost" disabled={busy} onClick={() => void call(api.stopBatch)}>{t('batch.stop')}</button> : null}
        {waiting && b.paused ? <button type="button" className="btn small" disabled={busy} onClick={() => void call(api.resumeBatch)}>{t('batch.continue')}</button> : null}
      </div>
      {error ? <ErrorBanner error={error} /> : null}
    </div>
  );
}
