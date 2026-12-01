import { useEffect, useState } from 'react';
import { api } from './api';
import { DataNotice } from './DataGate';
import { DailySearchBanner } from './components/DailySearchBanner';
import { useIsDemo } from './components/DemoBanner';
import { BatchProvider } from './batch/BatchContext';
import { BatchProgress } from './batch/BatchProgress';
import { ReviewPage } from './pages/ReviewPage';
import { Layout } from './components/Layout';
import { confirmLeave, setUnsaved } from './leaveGuard';
import { OnboardingWizard } from './onboarding/OnboardingWizard';
import { UnsavedProvider } from './profile/unsaved';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { GuidePage } from './pages/GuidePage';
import { HomePage } from './pages/HomePage';
import { ProfilePage } from './pages/ProfilePage';
import { QuitScreen } from './pages/QuitScreen';
import { SettingsPage } from './pages/SettingsPage';
import { ImportNotice } from './transfer/importNotice';
import { VacanciesPage } from './pages/VacanciesPage';
import { useSettings } from './settings';
import type { Route } from './types';

function routeFromHash(hash: string): Route {
  const r = hash.replace(/^#\/?/, '');
  if (r === 'applications' || r.startsWith('applications/')) return 'applications';
  if (r === 'settings' || r.startsWith('settings/')) return 'settings';
  if (r === 'profile/nachweis') return 'profile';
  return r === 'guide' || r === 'profile' || r === 'vacancies' || r === 'review' ? r : 'home';
}

export function App() {
  const { settings } = useSettings();
  const [route, setRoute] = useState<Route>(() => routeFromHash(window.location.hash));
  const [quit, setQuit] = useState<false | 'app' | 'demo'>(false);
  const demo = useIsDemo();

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (quit) return <QuitScreen demo={quit === 'demo'} />;
  const onQuit = async () => {
    if (!confirmLeave()) return false;
    await api.shutdown().catch(() => undefined);
    setQuit(demo ? 'demo' : 'app');
    return true;
  };
  // The demo tab was opened by the real app's tab: closing it brings the person back there (browsers allow it for such tabs).
  const onLeaveDemo = async () => {
    if (await onQuit()) window.close();
  };
  const onboarding = !settings.onboarding.completed;
  let page = <HomePage />;
  if (onboarding) page = <OnboardingWizard />;
  else if (route === 'guide') page = <GuidePage />;
  else if (route === 'settings') page = <SettingsPage onQuit={() => void onQuit()} />;
  else if (route === 'profile') page = <ProfilePage />;
  else if (route === 'vacancies') page = <VacanciesPage />;
  else if (route === 'applications') page = <ApplicationsPage />;
  else if (route === 'review') page = <ReviewPage />;
  return (
    // App-wide: any form with unsaved changes makes leaving it (page, language, Quit, closing the tab) ask first.
    <UnsavedProvider onChange={setUnsaved}>
      <BatchProvider>
      <Layout route={route} onQuit={() => void onQuit()} showNav={!onboarding} demo={demo} onLeaveDemo={() => void onLeaveDemo()}>
        <DataNotice />
        {onboarding || demo ? null : <DailySearchBanner />}
        {onboarding ? null : <BatchProgress onReview={route === 'review'} />}
        <ImportNotice />
        {page}
      </Layout>
      </BatchProvider>
    </UnsavedProvider>
  );
}
