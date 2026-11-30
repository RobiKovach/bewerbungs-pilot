import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { useSettings } from '../../settings';
import type { StepProps } from '../steps';

export function DoneStep({ onNext }: StepProps) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [busy, setBusy] = useState(false);
  if (settings.onboarding.flow !== 'simple') {
    return (
      <>
        <p>{t('onboarding.done.body')}</p>
        <div className="btn-row"><button type="button" className="btn" onClick={onNext}>{t('onboarding.done.finish')}</button></div>
      </>
    );
  }
  // Short welcome steps (0.16.0): the first search starts by itself; a start error is shown on Offers, not here.
  const start = async () => {
    setBusy(true);
    try { await api.startSearch(); } catch { /* Offers shows the search state */ }
    window.location.hash = '#/vacancies';
    onNext();
  };
  return (
    <>
      <p>{t('onboarding.done.simpleBody')}</p>
      <div className="btn-row"><button type="button" className="btn" disabled={busy} onClick={() => void start()}>{t('onboarding.done.showOffers')}</button></div>
    </>
  );
}
