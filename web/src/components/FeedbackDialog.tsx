import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { PersonalDataWarning } from '../applications/PersonalDataWarning';
import { useDialog } from '../applications/dialog';
import { TextField } from '../profile/fields';
import type { PersonalFinding } from '../types';
import { ErrorBanner } from './ErrorBanner';

const PAUSE_MS = 400;
const MAX_TEXT = 5000;
// Same rules as the server: one @, no spaces or control characters, a dot in the domain.
const EMAIL = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u;
const emailOk = (s: string) => s.length <= 254 && EMAIL.test(s);

/** Personal data in the unsent text; only a hint, a failed check shows nothing. */
function useFeedbackCheck(text: string, email: string): PersonalFinding[] {
  const [warnings, setWarnings] = useState<PersonalFinding[]>([]);
  useEffect(() => {
    if (text.trim() === '') {
      setWarnings([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.checkFeedbackText(text, email.trim(), controller.signal).then(
        (r) => setWarnings(r.warnings),
        () => { if (!controller.signal.aborted) setWarnings([]); },
      );
    }, PAUSE_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [text, email]);
  return warnings;
}

/** `diagnostics`: send the technical data (0.18.0); ticked when the window is opened from an error. */
export interface FeedbackDraft { kind: 'problem' | 'idea'; text: string; email: string; emailTouched: boolean; diagnostics?: boolean }
export const emptyFeedbackDraft: FeedbackDraft = { kind: 'problem', text: '', email: '', emailTouched: false, diagnostics: false };

/** "What is sent?": loads exactly the text the server would attach, only when opened. */
function DiagnosticsPreview() {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (text !== null) return;
    api.feedbackDiagnostics().then((r) => setText(r.text), () => setFailed(true));
  };
  return (
    <details className="diagnostics" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) load(); }}>
      <summary>{t('feedback.diagnosticsWhat')}</summary>
      {text !== null ? <pre data-testid="diagnostics-preview">{text}</pre> : <p className="muted">{failed ? t('feedback.diagnosticsFailed') : t('common.loading')}</p>}
    </details>
  );
}

/**
 * Message to the developer: kind, text, the person's address (prefilled from the profile). It shows exactly what goes
 * out; the personal-data hint never blocks "Send". A failed send keeps the text. The draft lives in the parent, so closing
 * the window does not throw it away (and so it needs no "unsaved changes" warning); a successful send clears it.
 */
export function FeedbackDialog({ draft, onDraft, onClose }: { draft: FeedbackDraft; onDraft: (d: FeedbackDraft) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { kind, text, email, emailTouched } = draft;
  // The latest draft for the late profile answer (the effect below runs once).
  const latest = useRef(draft);
  latest.current = draft;
  const setKind = (k: 'problem' | 'idea') => onDraft({ ...draft, kind: k });
  const setText = (v: string) => onDraft({ ...draft, text: v });
  const setEmail = (v: string) => onDraft({ ...draft, email: v, emailTouched: true });
  const withDiagnostics = draft.diagnostics === true;
  const setDiagnostics = (v: boolean) => onDraft({ ...draft, diagnostics: v });
  const [dropped, setDropped] = useState(false);
  const [version, setVersion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let alive = true;
    api.health().then((h) => { if (alive) setVersion(h.version); }, () => undefined);
    return () => { alive = false; };
  }, []);
  // The profile's address, unless the person has already typed one.
  useEffect(() => {
    let alive = true;
    api.getProfile().then((p) => {
      const mail = p.profile.sections.personal.data.email;
      // Only an address the person has not touched: a cleared field stays cleared.
      const cur = latest.current;
      if (alive && mail && !cur.emailTouched && cur.email === '') onDraft({ ...cur, email: mail });
    }, () => undefined);
    return () => { alive = false; };
  }, []);

  const warnings = useFeedbackCheck(text, email);
  const mail = email.trim();
  const badEmail = mail !== '' && !emailOk(mail);
  const tooLong = Array.from(text).length > MAX_TEXT;
  const valid = text.trim() !== '' && !tooLong && mail !== '' && !badEmail;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.sendFeedback({ kind, email: mail, text, diagnostics: withDiagnostics });
      setDropped(res?.diagnostics === 'dropped');
      onDraft(emptyFeedbackDraft);
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  // Focus in on open, Escape closes (not while busy), focus back to the opener on close (0.18.0).
  const { dialogProps } = useDialog<HTMLDivElement>(onClose, !busy);

  if (done) {
    return (
      <div {...dialogProps} className="card notice send-dialog" role="dialog" aria-label={t('feedback.title')}>
        <p className="notice-ok" role="status">{dropped ? t('feedback.thanksNoDiagnostics') : t('feedback.thanks')}</p>
        <div className="btn-row"><button type="button" className="btn" onClick={onClose}>{t('feedback.close')}</button></div>
      </div>
    );
  }
  return (
    <div {...dialogProps} className="card notice send-dialog" role="dialog" aria-label={t('feedback.title')}>
      <h2>{t('feedback.title')}</h2>
      <fieldset disabled={busy} className="plain">
        <div className="field">
          <div className="field-head"><span id="fb-kind">{t('feedback.kind')}</span></div>
          <div role="radiogroup" aria-labelledby="fb-kind" className="btn-row">
            {(['problem', 'idea'] as const).map((k) => (
              <label key={k} className="check">
                <input type="radio" name="feedback-kind" value={k} checked={kind === k} onChange={() => setKind(k)} />{' '}
                {t(`feedback.${k}`)}
              </label>
            ))}
          </div>
        </div>
        <TextField multiline rows={6} autoFocus label={t('feedback.text')} value={text} onChange={setText} maxLength={MAX_TEXT} />
        <TextField
          type="email" label={t('feedback.email')} value={email} maxLength={254}
          onChange={setEmail}
          error={badEmail && (emailTouched || email !== '') ? t('feedback.emailBad') : undefined}
        />
        <label className="check">
          <input type="checkbox" checked={withDiagnostics} onChange={(e) => setDiagnostics(e.target.checked)} />{' '}
          {t('feedback.diagnostics')}
        </label>
      </fieldset>
      {withDiagnostics ? <DiagnosticsPreview /> : null}
      <p className="muted">{t(withDiagnostics ? 'feedback.sentWithDiagnostics' : 'feedback.sent', { version })}</p>
      {error ? <ErrorBanner error={error} /> : null}
      <PersonalDataWarning warnings={warnings} titleKey="feedback.personalTitle" hintKey="feedback.personalHint" />
      <div className="btn-row">
        <button type="button" className="btn" disabled={!valid || busy} onClick={() => void send()}>
          {busy ? t('feedback.sending') : t('feedback.send')}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}
