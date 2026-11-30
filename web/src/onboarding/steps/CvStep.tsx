import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorBanner } from '../../components/ErrorBanner';
import { CvUpload } from '../../profile/CvUpload';
import { ProfileProvider } from '../../profile/ProfileContext';
import { useSettings } from '../../settings';
import type { StepProps } from '../steps';

/** Short welcome steps (0.16.0): the CV first. Without a CV the person gets the full profile steps. */
export function CvStep({ onNext }: StepProps) {
  const { t } = useTranslation();
  const { update } = useSettings();
  const [error, setError] = useState<unknown>(null);
  const noCv = async () => {
    setError(null);
    try { await update({ onboarding: { flow: 'classic', currentStep: 'profile' } }); } catch (err) { setError(err); }
  };
  return (
    <ProfileProvider>
      <p>{t('onboarding.cv.body')}</p>
      <CvUpload onDone={() => onNext()} />
      <div className="btn-row"><button type="button" className="btn ghost" onClick={() => void noCv()}>{t('onboarding.cv.noCv')}</button></div>
      {error ? <ErrorBanner error={error} /> : null}
    </ProfileProvider>
  );
}
