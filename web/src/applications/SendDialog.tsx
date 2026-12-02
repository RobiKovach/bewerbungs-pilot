import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type SendDraft } from '../api';
import { ErrorBanner } from '../components/ErrorBanner';
import { TextField } from '../profile/fields';
import { useReportUnsaved } from '../profile/unsaved';
import type { ApplicationView } from '../types';
import { ATTACHMENTS_WARN_BYTES, mb } from './AttachmentsTab';
import { isStale, useDialog } from './dialog';
import { AutoAddressWarning, type AutoRecipient } from './AutoAddressWarning';
import { addressOk } from './format';
import { PersonalDataWarning } from './PersonalDataWarning';
import { useTextCheck } from './useTextCheck';

/** The send window: the email is prefilled from the package; what the person changes is what goes out. */
export function SendDialog({ id, onSent, onClose, onStale, autoRecipient }: {
  id: string; onSent: (view: ApplicationView, to: string) => void; onClose: () => void;
  /** The package changed meanwhile (already sent, edited elsewhere): the editor loads it again. */
  onStale?: () => void;
  /** The recipient was found by the app and not confirmed yet: a warning while "To" is that address. */
  autoRecipient?: AutoRecipient | null;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<SendDraft | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let alive = true;
    api.sendDraft(id).then((d) => {
      if (!alive) return;
      setDraft(d);
      setTo(d.to);
      setSubject(d.subject);
      setBody(d.body);
    }, (err: unknown) => { if (alive) setLoadError(err); });
    return () => { alive = false; };
  }, [id]);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const view = await api.sendApplication(id, { to: to.trim(), subject: subject.trim(), body });
      onSent(view, to.trim());
    } catch (err) {
      setError(err);
      setSending(false);
      if (isStale(err)) onStale?.();
    }
  };

  const warnings = useTextCheck(id, subject, body);
  const badAddress = to.trim() !== '' && !addressOk(to.trim());
  // Edited but not sent yet: leaving the page asks first.
  useReportUnsaved(draft !== null && (to !== draft.to || subject !== draft.subject || body !== draft.body));
  const valid = to.trim() !== '' && !badAddress && subject.trim() !== '' && body.trim() !== '';
  // The email went out but could not be recorded: never offer to send it again.
  const sentNotSaved = error instanceof ApiError && error.reason === 'sentNotSaved';
  // Focus in on open, Escape closes (not while busy), focus back to the opener on close (0.18.0).
  const { dialogProps } = useDialog<HTMLDivElement>(onClose, !sending);

  return (
    <div {...dialogProps} className="card notice send-dialog" role="dialog" aria-label={t('applications.send.title')}>
      <h2>{t('applications.send.title')}</h2>
      {loadError ? <ErrorBanner error={loadError} /> : null}
      {!draft && !loadError ? <p className="muted">{t('common.loading')}</p> : null}
      {draft ? (
        <>
          <fieldset disabled={sending} className="plain">
            <TextField type="email" label={t('applications.send.to')} value={to} onChange={setTo} maxLength={254} error={badAddress ? t('applications.send.badAddress') : undefined} />
            <TextField label={t('applications.send.subject')} value={subject} onChange={setSubject} maxLength={200} />
            <TextField multiline rows={12} label={t('applications.send.body')} value={body} onChange={setBody} maxLength={5000} />
          </fieldset>
          <p><strong>{t('applications.send.attachments')}</strong></p>
          <ul className="attachment-list">
            {draft.attachments.map((x) => <li key={x.name}>{x.name} <span className="muted">({mb(x.size)})</span></li>)}
          </ul>
          <p className="muted">{t('applications.send.total', { size: mb(draft.totalSize) })}</p>
          {draft.totalSize > ATTACHMENTS_WARN_BYTES ? <p className="notice">{t('applications.attachments.tooBig')}</p> : null}
          <p className="muted">{t('applications.send.copyNote')}</p>
        </>
      ) : null}
      {sentNotSaved
        ? <p className="notice" role="alert">{t('errors.reasons.sentNotSaved')}</p>
        : error ? <ErrorBanner error={error} /> : null}
      {draft ? <AutoAddressWarning auto={autoRecipient} to={to} /> : null}
      {draft ? <PersonalDataWarning warnings={warnings} /> : null}
      <div className="btn-row">
        {sentNotSaved ? null : (
          <button type="button" className="btn" disabled={!draft || !valid || sending} onClick={() => void send()}>
            {sending ? t('applications.send.sending') : error ? t('applications.send.retry') : t('applications.send.submit')}
          </button>
        )}
        <button type="button" className="btn ghost" disabled={sending} onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}
