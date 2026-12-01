import type { Settings, SettingsPatch } from '../types';
import type { RouteHandler } from './fetchMock';

/** onboarding is merged, not replaced: tests name only the fields they care about (classic flow unless they say). */
export function baseSettings({ onboarding, ...over }: Partial<Omit<Settings, 'onboarding'>> & { onboarding?: Partial<Settings['onboarding']> } = {}): Settings {
  return {
    schemaVersion: 6, language: 'en', onboarding: { currentStep: null, completed: true, flow: 'classic', attachmentsAsked: true, ...onboarding }, llm: { timeoutSec: 180, provider: 'claude' },
    vacancies: { publishedWithinDays: 14, dailySearch: false, researchFavorites: true }, mail: null, updates: { check: true, dismissedVersion: null }, backups: { folder: null }, usage: { ping: true, noticeShown: false }, ...over,
  };
}

// A tiny in-memory /api/settings that behaves like the real server.
export function settingsRoutes(initial: Settings) {
  let state = structuredClone(initial);
  const routes: Record<string, RouteHandler> = {
    'GET /api/settings': () => ({ body: state }),
    'PATCH /api/settings': (init) => {
      const p = JSON.parse(String(init?.body)) as SettingsPatch;
      state = {
        ...state, language: p.language ?? state.language, onboarding: { ...state.onboarding, ...p.onboarding },
        vacancies: { ...state.vacancies, ...p.vacancies }, llm: p.llm ? { ...state.llm, ...p.llm } : state.llm,
        updates: p.updates ? { ...state.updates, ...p.updates } : state.updates,
        usage: p.usage ? { ...state.usage, ...p.usage } : state.usage,
      };
      return { body: state };
    },
  };
  return { routes, current: () => state };
}
