import { useTranslation } from 'react-i18next';
import { MissingList } from '../applications/CreatePackageDialog';
import type { PackageReadiness } from '../types';
import { ACTIVE_STATES, useBatch } from './BatchContext';

export const BATCH_LIMIT = 10;
const BAR_NOTE_ID = 'batch-bar-note';

/** Shown while offers are ticked: "Prepare applications (N) · Clear" (spec 0.16.0, 7.1). */
export function BatchBar({ selected, onStart, onClear, busy, readiness }: {
  selected: string[]; onStart: () => void; onClear: () => void; busy: boolean; readiness: PackageReadiness | null;
}) {
  const { t } = useTranslation();
  const { view } = useBatch();
  if (selected.length === 0) return null;
  const active = view.batch?.items.filter((i) => ACTIVE_STATES.includes(i.state)).length ?? 0;
  const full = selected.length + active > BATCH_LIMIT;
  const notReady = readiness !== null && !readiness.ready;
  return (
    <div className="card batch-bar">
      <div className="btn-row">
        <button type="button" className="btn" disabled={full || notReady || busy} aria-describedby={full || notReady ? BAR_NOTE_ID : undefined} onClick={onStart}>
          {t('batch.prepare', { count: selected.length })}
        </button>
        <button type="button" className="btn ghost" onClick={onClear}>{t('batch.clear')}</button>
      </div>
      {full ? <p id={BAR_NOTE_ID} className="notice">{t('errors.reasons.batchFull')}</p> : null}
      {!full && notReady ? <MissingList readiness={readiness} id={BAR_NOTE_ID} /> : null}
    </div>
  );
}
