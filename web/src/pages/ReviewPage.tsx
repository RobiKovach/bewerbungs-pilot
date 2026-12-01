import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { AutoAddressWarning, autoRecipientOf } from '../applications/AutoAddressWarning';
import { ContactDialog } from '../applications/ContactDialog';
import { PreviewFrame } from '../applications/PreviewFrame';
import { SendDialog } from '../applications/SendDialog';
import { useBatch } from '../batch/BatchContext';
import { ErrorBanner } from '../components/ErrorBanner';
import { MailWizard } from '../mail/MailWizard';
import type { ApplicationView, BatchItem, BatchView, MailSettingsView, Vacancy } from '../types';

const AA_OFFER = /^https:\/\/www\.arbeitsagentur\.de\/jobsuche\/jobdetail\//;
const isHttp = (url: string) => /^https?:\/\//i.test(url);
const WORKING = new Set(['waiting', 'checking', 'researching', 'writing']);

/**
 * The review queue (spec 0.16.0, 8): prepared applications one by one — Send, Change, Skip — and after the last one a
 * short summary. The batch decides the order; this page only shows the first application that is ready.
 */
export function ReviewPage() {
  const { t } = useTranslation();
  const { view, set, refresh } = useBatch();
  const [vacancies, setVacancies] = useState<Map<string, Vacancy>>(new Map());
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.listVacancies().then((l) => { if (alive) setVacancies(new Map(l.vacancies.map((v) => [v.id, v]))); }, () => undefined);
    return () => { alive = false; };
  }, []);

  const call = async (fn: () => Promise<BatchView>) => {
    setBusy(true);
    setError(null);
    try { set(await fn()); } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const b = view.batch;
  if (!b) {
    return (
      <section>
        <h1>{t('review.title')}</h1>
        <p className="muted">{t('review.nothing')}</p>
        <p><a href="#/vacancies">{t('review.toOffers')}</a></p>
      </section>
    );
  }
  const current = b.items.find((i) => i.state === 'ready' && i.applicationId);
  const reviewed = b.items.filter((i) => i.state === 'sent' || (i.state === 'skipped' && i.applicationId)).length;
  const total = reviewed + b.items.filter((i) => i.state === 'ready').length;
  const offline = b.items.filter((i) => i.state === 'offline');
  const failed = b.items.filter((i) => i.state === 'failed');
  const working = b.items.some((i) => WORKING.has(i.state));
  const label = (id: string) => { const v = vacancies.get(id); return v ? `${v.company} — ${v.title}` : id; };

  return (
    <section className="review">
      <h1 className="visually-hidden">{t('review.title')}</h1>
      {current ? (
        <Current key={current.applicationId} item={current} index={reviewed + 1} total={total} onBatch={set} onRefresh={refresh} />
      ) : working ? (
        <p className="muted" role="status">{t('review.preparing')}</p>
      ) : (
        <div className="card">
          <p>{t('review.allDone', { sent: b.items.filter((i) => i.state === 'sent').length, skipped: b.items.filter((i) => i.state === 'skipped').length })}</p>
          <div className="btn-row">
            <a className="btn ghost" href="#/applications">{t('review.toApplications')}</a>
            <a className="btn ghost" href="#/vacancies">{t('review.toOffers')}</a>
            <button type="button" className="btn" disabled={busy} onClick={() => void call(api.clearBatch).then(() => { window.location.hash = '#/vacancies'; })}>{t('review.done')}</button>
          </div>
        </div>
      )}
      {offline.length ? (
        <section className="card review-list">
          <h2>{t('review.offline', { count: offline.length })}</h2>
          {offline.map((i) => (
            <div key={i.vacancyId} className="btn-row">
              <span>{label(i.vacancyId)}</span>
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => void call(async () => { await api.setVacancyStatus(i.vacancyId, 'hidden'); return api.batchItem(i.vacancyId, 'skip'); })}>{t('review.hide')}</button>
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => void call(() => api.batchItem(i.vacancyId, 'create-anyway'))}>{t('review.createAnyway')}</button>
            </div>
          ))}
        </section>
      ) : null}
      {failed.length ? (
        <section className="card review-list">
          <h2>{t('review.failed', { count: failed.length })}</h2>
          {failed.map((i) => (
            <div key={i.vacancyId} className="btn-row">
              <span>{label(i.vacancyId)}{i.error ? <> — <span className="muted">{t(`errors.${i.error}.message`, { defaultValue: t('errors.UNKNOWN.message') })}</span></> : null}</span>
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => void call(() => api.batchItem(i.vacancyId, 'retry'))}>{t('review.retry')}</button>
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => void call(() => api.batchItem(i.vacancyId, 'skip'))}>{t('review.skip')}</button>
            </div>
          ))}
        </section>
      ) : null}
      {error ? <ErrorBanner error={error} /> : null}
    </section>
  );
}

function Current({ item, index, total, onBatch, onRefresh }: {
  item: BatchItem; index: number; total: number; onBatch: (v: BatchView) => void; onRefresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const id = item.applicationId as string;
  const [view, setView] = useState<ApplicationView | null>(null);
  const [mail, setMail] = useState<MailSettingsView | null>(null);
  const [tab, setTab] = useState<'letter' | 'cv'>('letter');
  const [step, setStep] = useState<null | 'mail' | 'send' | 'submitted' | 'contact'>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      let v = await api.getApplication(id);
      if (v.application.status === 'draft' && v.application.letter.pages !== 1) {
        try { v = await api.recountPages(id); } catch { /* keep the stored number */ }
      }
      setView(v);
      // Sent or deleted elsewhere: the batch view says so, and the next application comes (Review Focus 5).
      if (v.application.status !== 'draft' && v.application.status !== 'approved') await onRefresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NOT_FOUND') await onRefresh(); else setError(err);
    }
  }, [id, onRefresh]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let alive = true;
    api.getMail().then((m) => { if (alive) setMail(m); }, () => { if (alive) setMail({ mail: null, passwordSaved: false } as MailSettingsView); });
    return () => { alive = false; };
  }, []);

  if (!view) return error ? <ErrorBanner error={error} onRetry={() => void load()} /> : <p className="muted">{t('common.loading')}</p>;
  const a = view.application;
  const email = a.vacancy.contact?.email ?? '';
  const tooLong = a.letter.pages > 1;
  const mailReady = mail?.mail != null && mail.passwordSaved;
  const autoRecipient = autoRecipientOf(view.recipientAuto, email || undefined);
  const editHref = `#/applications/${id}?from=review`;

  const approved = async (): Promise<boolean> => {
    if (a.status === 'approved') return true;
    try { setView(await api.approveApplication(id)); return true; } catch (err) { setError(err); return false; }
  };
  const send = async () => {
    setError(null);
    setBusy(true);
    try { if (await approved()) setStep(mailReady ? 'send' : 'mail'); } finally { setBusy(false); }
  };
  const submitted = async () => {
    setError(null);
    setBusy(true);
    try {
      if (!(await approved())) return;
      await api.markSubmitted(id);
      await onRefresh();
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const skip = async () => {
    setBusy(true);
    try { onBatch(await api.batchItem(item.vacancyId, 'skip')); } catch (err) { setError(err); } finally { setBusy(false); }
  };

  return (
    <div className="review-current">
      <div inert={step === 'send' || step === 'contact'}>
        <h2>{t('review.header', { index, total, company: a.vacancy.company, title: a.vacancy.title })}</h2>
        <div className="review-layout">
        <div className="review-doc">
        <div role="tablist" className="tabs">
          {(['letter', 'cv'] as const).map((x) => (
            <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? 'tab active' : 'tab'} onClick={() => setTab(x)}>{t(`applications.tabs.${x}`)}</button>
          ))}
        </div>
        <PreviewFrame id={id} kind={tab} version={a.updatedAt} title={t(tab === 'letter' ? 'applications.letter.preview' : 'applications.cv.preview')} />
        </div>
        <div className="review-side">
        <p>{email ? t('review.to', { email }) : <span className="muted">{t('review.noEmail')}</span>}</p>
        <AutoAddressWarning auto={autoRecipient} to={email} />
        {!email && AA_OFFER.test(a.vacancy.url) ? (
          <p className="notice">{t('review.captcha')}{' '}
            <button type="button" className="btn small" onClick={() => setStep('contact')}>{t('review.findContact')}</button>
          </p>
        ) : null}
        {item.note === 'englishBelowB2' ? <p className="notice">{t('review.englishBelowB2')} <a href={editHref}>{t('review.edit')}</a></p> : null}
        {view.attachments.some((x) => x.selected) ? (
          <p className="muted">{t('review.attachments', { names: view.attachments.filter((x) => x.selected).map((x) => x.label).join(', ') })}</p>
        ) : null}
        {tooLong ? <p className="notice">{t('review.tooLong')}</p> : null}
        {!email && !tooLong ? <p className="muted">{t('review.submitHint')}</p> : null}
        <div className="btn-row">
          {tooLong ? <a className="btn" href={editHref}>{t('review.edit')}</a> : null}
          {!tooLong && email ? <button type="button" className="btn" disabled={busy || mail === null} onClick={() => void send()}>{t('review.send')}</button> : null}
          {!tooLong && !email ? <button type="button" className="btn" disabled={busy} onClick={() => setStep('submitted')}>{t('review.markSubmitted')}</button> : null}
          {!tooLong && !email && isHttp(a.vacancy.url) ? <a className="btn ghost" href={a.vacancy.url} target="_blank" rel="noopener noreferrer">{t('review.openOffer')}</a> : null}
          {!tooLong ? <a className="btn ghost" href={editHref}>{t('review.edit')}</a> : null}
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void skip()}>{t('review.skip')}</button>
        </div>
        {step === 'submitted' ? (
          <div className="card notice" role="alertdialog" aria-label={t('review.markSubmitted')}>
            <p>{t('applications.submitted.confirm')}</p>
            <div className="btn-row">
              <button type="button" className="btn" onClick={() => { setStep(null); void submitted(); }}>{t('applications.submitted.yes')}</button>
              <button type="button" className="btn ghost" onClick={() => setStep(null)}>{t('common.cancel')}</button>
            </div>
          </div>
        ) : null}
        {step === 'mail' && mail ? (
          <div className="card">
            <p>{t('review.connectMail')}</p>
            <MailWizard initial={mail} onSaved={(m) => { setMail(m); setStep('send'); }} onCancel={() => setStep(null)} />
          </div>
        ) : null}
        {error ? <ErrorBanner error={error} /> : null}
        </div>
        </div>
      </div>
      {step === 'send' ? (
        <SendDialog id={id} autoRecipient={autoRecipient} onClose={() => setStep(null)}
          onStale={() => { setStep(null); void load(); }}
          onSent={() => { setStep(null); void onRefresh(); }} />
      ) : null}
      {step === 'contact' ? (
        <ContactDialog vacancyId={a.vacancyId} canAa partnerUrl={a.vacancy.partnerUrl ?? ''} initial={a.vacancy.contact} auto={a.vacancy.contactAuto}
          save={async (contact) => { setView(await api.saveApplicationContact(id, contact)); setStep(null); }} onClose={() => setStep(null)} />
      ) : null}
    </div>
  );
}
