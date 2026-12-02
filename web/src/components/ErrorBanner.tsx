import { useTranslation } from 'react-i18next';
import { ApiError } from '../api';
import { useOptionalSettings } from '../settings';
import { reasonParams } from './errorReason';
import { useFeedback } from './FeedbackContext';

/** Errors that are fixed in Settings → AI helper get a link there (a normal hash link: the unsaved-changes guard applies). */
const AI_SETTINGS_CODES = new Set(['LLM_NOT_CHOSEN', 'LLM_NOT_INSTALLED', 'LLM_NOT_LOGGED_IN']);
export const AI_SETTINGS_HASH = '#/settings/ai';
/** An own Nachweis form that cannot be read is fixed in Profile → Bewerbungsnachweis. */
export const NACHWEIS_PROFILE_HASH = '#/profile/nachweis';

export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t, i18n } = useTranslation();
  const ctx = useOptionalSettings();
  const feedback = useFeedback();
  const code = error instanceof ApiError ? error.code : 'UNKNOWN';
  const key = i18n.exists(`errors.${code}.message`) ? code : 'UNKNOWN';
  const details = error instanceof ApiError ? error.details : String(error);
  const reason = error instanceof ApiError ? error.reason : undefined;
  const reasonText = error instanceof ApiError && reason && i18n.exists(`errors.reasons.${reason}`)
    ? t(`errors.reasons.${reason}`, reasonParams(reason, error.params, t))
    : null;
  // Not during the welcome steps (no pages there) and not on the Settings page itself.
  const showAiLink = AI_SETTINGS_CODES.has(code) && (ctx?.settings.onboarding.completed ?? true)
    && !window.location.hash.startsWith('#/settings');
  const showNachweisLink = code === 'NACHWEIS_FORM_CHANGED' && !window.location.hash.startsWith('#/profile');
  return (
    <div className="error-banner" role="alert">
      <strong>{reason && i18n.exists(`errors.${key}.message_${reason}`) ? t(`errors.${key}.message_${reason}`) : t(`errors.${key}.message`)}</strong>
      {/* A reason can have a more accurate headline and hint of its own (errors.<code>.message_<reason>, hint_<reason>). */}
      <p>{reason && i18n.exists(`errors.${key}.hint_${reason}`) ? t(`errors.${key}.hint_${reason}`) : t(`errors.${key}.hint`)}</p>
      {details ? (
        <details>
          <summary>{t('common.details')}</summary>
          {reasonText ? <p className="error-banner__reason">{reasonText}</p> : null}
          <p className="error-banner__technical-label muted">{t('common.technicalDetails')}</p>
          <pre>{`${code}: ${details}`}</pre>
        </details>
      ) : null}
      {showAiLink ? <p><a href={AI_SETTINGS_HASH}>{t('common.openAiSettings')}</a></p> : null}
      {showNachweisLink ? <p><a href={NACHWEIS_PROFILE_HASH}>{t('common.openNachweisProfile')}</a></p> : null}
      {onRetry ? <button type="button" className="btn" onClick={onRetry}>{t('common.retry')}</button> : null}
      {/* 0.18.0: one click to the developer, with the code and the technical data. Not for a failed report itself. */}
      {feedback && code !== 'FEEDBACK_FAILED' ? (
        <p><button type="button" className="btn ghost small" onClick={() => feedback.open({ code, reason })}>{t('feedback.reportProblem')}</button></p>
      ) : null}
    </div>
  );
}
