import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AiHelperCards } from '../ai/AiHelperCards';
import { api } from '../api';
import { AI_SETTINGS_HASH, ErrorBanner } from '../components/ErrorBanner';
import { useIsDemo } from '../components/DemoBanner';
import { InfoTip } from '../components/InfoTip';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { MailSettingsBlock } from '../mail/MailSettingsBlock';
import { useSettings } from '../settings';
import { BackupsSection } from '../settings/BackupsSection';
import { TransferSection } from '../settings/TransferSection';
import type { Language } from '../types';

type TestState =
  | { kind: 'idle' }
  | { kind: 'running'; controller: AbortController }
  | { kind: 'ok'; greeting: string }
  | { kind: 'failed'; error: unknown };

export function SettingsPage({ onQuit }: { onQuit: () => void }) {
  const { t, i18n } = useTranslation();
  const { settings, update, reload } = useSettings();
  const chosen = settings.llm.provider !== null;
  const demo = useIsDemo();
  const [test, setTest] = useState<TestState>({ kind: 'idle' });
  const [error, setError] = useState<unknown>(null);
  // The chosen helper's card already shows "Open sign-in window" — then the general button below is hidden.
  const [cardOffersLogin, setCardOffersLogin] = useState(false);
  const aiBlock = useRef<HTMLDivElement>(null);
  // After a restore the data on disk is different: blocks that keep their own copy are mounted again.
  const [restores, setRestores] = useState(0);
  const onRestored = async () => {
    await reload();
    setRestores((n) => n + 1);
  };
  // A file opened in the transfer card (which already re-read the settings) also left a new backup: the list is read again.
  const [imports, setImports] = useState(0);
  const onImported = () => {
    setRestores((n) => n + 1);
    setImports((n) => n + 1);
  };

  // Arrived from an error's "Open Settings → AI helper" link: bring the AI block into view.
  useEffect(() => {
    if (window.location.hash === AI_SETTINGS_HASH) aiBlock.current?.scrollIntoView?.({ block: 'start' });
  }, []);

  const runTest = async () => {
    const controller = new AbortController();
    setTest({ kind: 'running', controller });
    try {
      const r = await api.testLlm(i18n.language as Language, controller.signal);
      setTest({ kind: 'ok', greeting: r.greeting });
    } catch (err) {
      setTest((err as Error).name === 'AbortError' ? { kind: 'idle' } : { kind: 'failed', error: err });
    }
  };

  const guarded = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); } catch (err) { setError(err); }
  };

  return (
    <section>
      <h1>{t('settings.title')}</h1>

      <div className="card settings-section">
        <h2>{t('settings.languageTitle')}<InfoTip textKey="info.languageSwitcher" /></h2>
        <LanguageSwitcher />
      </div>

      <div className="card settings-section" id="ai-helper" ref={aiBlock}>
        <h2>{t('onboarding.ai.title')}<InfoTip textKey="info.aiTest" /></h2>
        <AiHelperCards key={restores} onLoginOffered={setCardOffersLogin} />
        {!chosen ? <p className="muted">{t('onboarding.ai.noneChosen')}</p> : null}
        {test.kind === 'running' ? (
          <div className="btn-row">
            <span className="muted">{t('settings.aiRunning')}</span>
            <button type="button" className="btn ghost" onClick={() => test.controller.abort()}>{t('common.cancel')}</button>
          </div>
        ) : (
          <div className="btn-row">
            <button type="button" className="btn" disabled={!chosen} onClick={() => void runTest()}>{t('settings.aiTest')}</button>
            {chosen && !cardOffersLogin ? (
              <button type="button" className="btn ghost" onClick={() => void guarded(() => api.openLogin())}>{t('onboarding.ai.openLogin')}</button>
            ) : null}
          </div>
        )}
        {test.kind === 'ok' ? <p className="ok">{t('settings.aiResult', { greeting: test.greeting })}</p> : null}
        {test.kind === 'failed' ? <ErrorBanner error={test.error} /> : null}
      </div>

      <div className="card settings-section">
        <h2>{t('settings.mailTitle')}</h2>
        <MailSettingsBlock key={restores} />
      </div>

      {demo ? null : (
        <div className="card settings-section">
          <h2>{t('settings.dailySearchTitle')}</h2>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.vacancies.dailySearch}
              onChange={(e) => { const dailySearch = e.target.checked; void guarded(() => update({ vacancies: { dailySearch } })); }}
            />{' '}
            {t('settings.dailySearch')}
          </label>
          <p className="muted">{t('settings.dailySearchExplain')}</p>
        </div>
      )}

      <div className="card settings-section">
        <h2>{t('settings.researchFavoritesTitle')}</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.vacancies.researchFavorites}
            onChange={(e) => { const researchFavorites = e.target.checked; void guarded(() => update({ vacancies: { researchFavorites } })); }}
          />{' '}
          {t('settings.researchFavorites')}
        </label>
        <p className="muted">{t('settings.researchFavoritesExplain')}</p>
      </div>

      {/* The demo copy has its own data folder: a transfer file from it would be of no use. */}
      {demo ? null : (
        <div className="card settings-section">
          <h2>{t('settings.transferTitle')}</h2>
          <TransferSection onImported={onImported} />
        </div>
      )}

      <div className="card settings-section">
        <h2>{t('settings.backupsTitle')}</h2>
        <BackupsSection key={imports} onRestored={onRestored} />
      </div>

      <div className="card settings-section">
        <h2>{t('settings.updatesTitle')}</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.updates.check}
            onChange={(e) => { const check = e.target.checked; void guarded(() => update({ updates: { check } })); }}
          />{' '}
          {t('settings.updatesCheck')}
        </label>
        <p className="muted">{t('settings.updatesExplain')}</p>
      </div>

      <div className="card settings-section">
        <h2>{t('settings.usageTitle')}</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.usage.ping}
            onChange={(e) => { const ping = e.target.checked; void guarded(() => update({ usage: { ping } })); }}
          />{' '}
          {t('settings.usagePing')}
        </label>
        <p className="muted">{t('settings.usageExplain')}</p>
      </div>

      <div className="card settings-section">
        <h2>{t('settings.introTitle')}<InfoTip textKey="info.restartIntro" /></h2>
        <button type="button" className="btn ghost" onClick={() => void guarded(() => update({ onboarding: { completed: false, currentStep: 'welcome' } }))}>
          {t('settings.introRestart')}
        </button>
      </div>

      <div className="card settings-section">
        <h2>{t('settings.quitTitle')}<InfoTip textKey="info.quit" /></h2>
        <button type="button" className="btn ghost" onClick={onQuit}>{t('settings.quitButton')}</button>
      </div>

      {error ? <ErrorBanner error={error} /> : null}
    </section>
  );
}
