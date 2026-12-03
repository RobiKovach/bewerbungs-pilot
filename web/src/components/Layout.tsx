import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Route } from '../types';
import { DemoBanner } from './DemoBanner';
import { FeedbackButton } from './FeedbackButton';
import { FeedbackContext, type FeedbackApi, type ProblemSource } from './FeedbackContext';
import { emptyFeedbackDraft, FeedbackDialog, type FeedbackDraft } from './FeedbackDialog';
import { LanguageSwitcher } from './LanguageSwitcher';
import { TryDemoButton } from './TryDemoButton';
import { UpdateBanner } from './UpdateBanner';
import { UsageNotice } from './UsageNotice';

const ROUTES: Route[] = ['home', 'profile', 'vacancies', 'applications', 'guide', 'settings'];

export function Layout({ route, onQuit, showNav, demo = false, onLeaveDemo, children }: {
  route: Route; onQuit: () => void; showNav: boolean; demo?: boolean; onLeaveDemo?: () => void; children: ReactNode;
}) {
  const { t } = useTranslation();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // Kept here, not in the window: closing and reopening it (or moving to another page) does not lose the typed text.
  const [feedbackDraft, setFeedbackDraft] = useState<FeedbackDraft>(emptyFeedbackDraft);
  const [feedbackSeq, setFeedbackSeq] = useState(0);
  // 0.18.0: every error can open the window ("Report this problem"), also during the welcome steps. Not in the demo.
  const feedbackApi = useMemo<FeedbackApi | null>(() => (demo ? null : {
    open(from?: ProblemSource) {
      if (from) {
        const tail = `${from.code}${from.reason ? ` (${from.reason})` : ''}`;
        const line = `${t('feedback.errorLine')} ${tail}`;
        // A second error while the window is open keeps the typed text and does not repeat a line already there, even
        // one written in the language the app had before (0.18.2: compared by the code, not the translated word).
        const there = (text: string) => text.split('\n').some((l) => l.trimEnd().endsWith(` ${tail}`));
        setFeedbackDraft((d) => ({ ...d, kind: 'problem', diagnostics: true, text: there(d.text) ? d.text : `${line}\n\n${d.text}` }));
        // 0.18.2: a window still showing "Thank you" starts again as a form with this error.
        setFeedbackSeq((n) => n + 1);
      }
      setFeedbackOpen(true);
    },
  }), [demo, t]);
  return (
    <FeedbackContext.Provider value={feedbackApi}>
      <div className="app">
        <header className="topbar">
          <div className="brand"><span className="brand-mark" aria-hidden="true">✈</span>{t('app.name')}</div>
          {showNav ? (
            <nav className="nav">
              {ROUTES.map((r) => (
                <a key={r} href={r === 'home' ? '#/' : `#/${r}`} className={r === route ? 'active' : undefined} aria-current={r === route ? 'page' : undefined}>
                  {t(`nav.${r}`)}
                </a>
              ))}
            </nav>
          ) : null}
          <div className="topbar-actions">
            {/* After setup the real app keeps offering the demo (during setup it sits on the first step). */}
            {showNav && !demo ? <TryDemoButton /> : null}
            {showNav && !demo ? <FeedbackButton open={feedbackOpen} onClick={() => setFeedbackOpen((o) => !o)} /> : null}
            <LanguageSwitcher />
            <button type="button" className="btn ghost" onClick={onQuit}>{t('nav.quit')}</button>
          </div>
        </header>
        {demo ? <DemoBanner onLeave={onLeaveDemo ?? onQuit} /> : null}
        <UpdateBanner />
        {showNav ? <UsageNotice /> : null}
        {/* During the welcome steps it opens only from an error: that is where a newcomer gets stuck. */}
        {feedbackOpen && !demo ? <div className="content"><FeedbackDialog key={feedbackSeq} draft={feedbackDraft} onDraft={setFeedbackDraft} onClose={() => setFeedbackOpen(false)} /></div> : null}
        <main className="content">{children}</main>
      </div>
    </FeedbackContext.Provider>
  );
}
