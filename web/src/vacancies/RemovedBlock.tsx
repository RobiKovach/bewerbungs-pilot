import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { ErrorBanner } from '../components/ErrorBanner';
import type { Vacancy } from '../types';
import type { SubmittedMap } from './sort';
import { useVacancies } from './VacanciesContext';

/** A favourite the board (or our page check) says is gone, not kept by the person and not applied to (0.17.0). */
export function isRemovedWarning(v: Vacancy, submitted: SubmittedMap): boolean {
  return v.status === 'favorite' && v.offline === true && v.offlineKept !== true && !submitted.has(v.id);
}

/**
 * The yellow block above the favourites (0.17.0, spec A.3): which favourites were removed from the job site, each a
 * link to its card, and "Hide all". Hiding uses the hidden state. The one "Undo" toast that brings them all back as
 * favourites lives in the list (0.17.1, M2), so it survives a switch to another tab.
 */
export function RemovedBlock({ vacancies, submitted, onShow, onHiddenAll }: {
  vacancies: readonly Vacancy[]; submitted: SubmittedMap; onShow: (id: string) => void; onHiddenAll: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const items = vacancies.filter((v) => isRemovedWarning(v, submitted));
  // Only what the board itself says is gone is hidden in one click; a guess of our own page check (`page`) is listed but
  // hidden one by one from its card, after the person looked (final review I5).
  const certain = items.filter((v) => v.offlineHow !== 'page');
  const { put } = useVacancies();

  const hideAll = async () => {
    setBusy(true);
    setError(null);
    const done: string[] = [];
    try {
      for (const v of certain) {
        put((await api.setVacancyStatus(v.id, 'hidden')).vacancy);
        done.push(v.id);
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      if (done.length > 0) onHiddenAll(done);
    }
  };

  return (
    <>
      {items.length > 0 ? (
        <section className="card notice notice-warn removed-block" aria-labelledby="removed-block-title">
          <h2 id="removed-block-title" className="removed-block__title">{t('vacancies.removed.title', { count: items.length })}</h2>
          <ul>
            {items.map((v) => (
              <li key={v.id}>
                <a href={`#vacancy-${v.id}`} onClick={(e) => { e.preventDefault(); onShow(v.id); }}>{v.company} — {v.title}</a>
                {v.offlineHow === 'page' ? <> <span className="muted">{t('vacancies.removed.probably')}</span></> : null}
              </li>
            ))}
          </ul>
          {certain.length > 0 ? (
            <div className="btn-row">
              <button type="button" className="btn small" disabled={busy} onClick={() => void hideAll()}>{t('vacancies.removed.hideAll', { count: certain.length })}</button>
            </div>
          ) : null}
        </section>
      ) : null}
      {error ? <ErrorBanner error={error} /> : null}
    </>
  );
}
