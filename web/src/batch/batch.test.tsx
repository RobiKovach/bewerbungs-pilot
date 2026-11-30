import { describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VacanciesPage } from '../pages/VacanciesPage';
import { SettingsProvider } from '../settings';
import { appSummary } from '../test/applicationFixtures';
import { mockFetch, type RouteHandler } from '../test/fetchMock';
import { baseSettings, settingsRoutes } from '../test/fixtures';
import { emptyProfile, viewOf } from '../test/profileFixtures';
import { vac, vacancyServer } from '../test/vacancyFixtures';
import type { Batch, BatchItem, BatchView, Vacancy } from '../types';
import { BatchProvider } from './BatchContext';
import { BatchProgress } from './BatchProgress';

const item = (vacancyId: string, state: BatchItem['state']): BatchItem => ({ vacancyId, state, applicationId: null, error: null, note: null });
const batchOf = (items: BatchItem[], over: Partial<Batch & { running: boolean }> = {}): BatchView =>
  ({ batch: { schemaVersion: 1, id: 'b1', createdAt: '2026-11-30T10:00:00.000Z', items, paused: null, running: true, ...over } });
const bodyOf = (f: ReturnType<typeof mockFetch>, method: string, url: string) => f.mock.calls
  .filter((c) => c[0] === url && (c[1] as RequestInit | undefined)?.method === method)
  .map((c) => JSON.parse(String((c[1] as RequestInit).body)) as unknown);

function page(list: Vacancy[], opts: { attachmentsAsked?: boolean; routes?: Record<string, RouteHandler> } = {}) {
  const settings = settingsRoutes(baseSettings({ onboarding: { completed: true, currentStep: null, attachmentsAsked: opts.attachmentsAsked ?? true } }));
  let current: BatchView = { batch: null };
  const f = mockFetch({
    ...vacancyServer({ list }).routes,
    ...settings.routes,
    'GET /api/batch': () => ({ body: current }),
    'POST /api/batch': (init) => {
      const ids = (JSON.parse(String(init?.body)) as { vacancyIds: string[] }).vacancyIds;
      current = batchOf(ids.map((id) => item(id, 'waiting')));
      return { body: current };
    },
    ...opts.routes,
  });
  render(<SettingsProvider><BatchProvider><VacanciesPage /></BatchProvider></SettingsProvider>);
  return { f, settings, user: userEvent.setup() };
}

describe('ticking offers and the batch (0.16.0)', () => {
  it('ticking two offers shows the bar with (2); Clear unticks', async () => {
    const [a, b] = [vac(), vac()];
    const { user } = page([a, b]);
    await user.click(await screen.findByRole('checkbox', { name: `Select ${a.title}` }));
    await user.click(screen.getByRole('checkbox', { name: `Select ${b.title}` }));
    expect(screen.getByRole('button', { name: 'Prepare applications (2)' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('button', { name: /Prepare applications/ })).not.toBeInTheDocument();
  });

  it('11 ticked → the button waits, with the limit text', async () => {
    const list = Array.from({ length: 11 }, () => vac());
    const { user } = page(list);
    for (const v of list) await user.click(await screen.findByRole('checkbox', { name: `Select ${v.title}` }));
    expect(screen.getByRole('button', { name: 'Prepare applications (11)' })).toBeDisabled();
    expect(screen.getByText(/At most 10 offers can be prepared at once/)).toBeInTheDocument();
  });

  it('the first start asks about attachments once; "Not now" is remembered', async () => {
    const [a, b] = [vac(), vac()];
    const { f, settings, user } = page([a, b], { attachmentsAsked: false, routes: { 'GET /api/profile': () => ({ body: viewOf(emptyProfile()) }) } });
    await user.click(await screen.findByRole('checkbox', { name: `Select ${a.title}` }));
    await user.click(screen.getByRole('button', { name: 'Prepare applications (1)' }));
    expect(await screen.findByText('Attach documents to every application?')).toBeInTheDocument();
    expect(bodyOf(f, 'POST', '/api/batch')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(bodyOf(f, 'POST', '/api/batch')).toEqual([{ vacancyIds: [a.id] }]));
    expect(settings.current().onboarding.attachmentsAsked).toBe(true);
    await user.click(await screen.findByRole('checkbox', { name: `Select ${b.title}` }));
    await user.click(screen.getByRole('button', { name: 'Prepare applications (1)' }));
    await waitFor(() => expect(bodyOf(f, 'POST', '/api/batch')).toHaveLength(2));
    expect(screen.queryByText('Attach documents to every application?')).not.toBeInTheDocument();
  });

  it('a card with a package still being edited has no checkbox; one already in the batch neither', async () => {
    const [a, b, c] = [vac(), vac(), vac()];
    page([a, b, c], { routes: {
      'GET /api/applications': () => ({ body: { applications: [appSummary({ id: 'p1', vacancyId: a.id, status: 'draft' })] } }),
      'GET /api/batch': () => ({ body: batchOf([item(c.id, 'writing')]) }),
    } });
    expect(await screen.findByRole('checkbox', { name: `Select ${b.title}` })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: `Select ${c.title}` })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: `Select ${a.title}` })).not.toBeInTheDocument());
  });

  it('"Prepare application" on a card starts a batch of one', async () => {
    const [a] = [vac()];
    const { f, user } = page([a]);
    const card = (await screen.findByRole('heading', { name: a.title })).closest('article')!;
    await user.click(within(card as HTMLElement).getByRole('button', { name: 'Prepare application' }));
    await waitFor(() => expect(bodyOf(f, 'POST', '/api/batch')).toEqual([{ vacancyIds: [a.id] }]));
  });
});

describe('the progress line (0.16.0)', () => {
  function progress(view: BatchView, routes: Record<string, RouteHandler> = {}, onReview = false) {
    const settings = settingsRoutes(baseSettings());
    const f = mockFetch({ ...settings.routes, 'GET /api/batch': () => ({ body: view }), ...routes });
    render(<SettingsProvider><BatchProvider><BatchProgress onReview={onReview} /></BatchProvider></SettingsProvider>);
    return { f, user: userEvent.setup() };
  }

  it('counts, links to the review and stops', async () => {
    const { f, user } = progress(batchOf([item('a', 'ready'), item('b', 'writing'), item('c', 'waiting')]), {
      'POST /api/batch/stop': () => ({ body: batchOf([item('a', 'ready'), item('b', 'writing'), item('c', 'waiting')], { paused: 'stopped' }) }),
    });
    expect(await screen.findByText('Preparing applications: 1 of 3 · ready 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review now' })).toHaveAttribute('href', '#/review');
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(bodyOf(f, 'POST', '/api/batch/stop')).toHaveLength(1);
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });

  it('on the review page: no "Review now"; nothing at all once every item is prepared', async () => {
    const { f } = progress(batchOf([item('a', 'ready'), item('b', 'writing')]), {}, true);
    expect(await screen.findByText('Preparing applications: 1 of 2 · ready 1')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review now' })).not.toBeInTheDocument();
    cleanup();
    progress(batchOf([item('a', 'ready'), item('b', 'ready')]), {}, true);
    await waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('paused by the AI limit: the error text and Continue', async () => {
    const { f, user } = progress(batchOf([item('a', 'waiting')], { running: false, paused: 'LLM_LIMIT' }), {
      'POST /api/batch/resume': () => ({ body: batchOf([item('a', 'waiting')]) }),
    });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(bodyOf(f, 'POST', '/api/batch/resume')).toHaveLength(1);
  });

  it('nothing left to do → no line', async () => {
    progress(batchOf([item('a', 'sent'), item('b', 'skipped')], { running: false }));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(/Preparing applications/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review now' })).not.toBeInTheDocument();
  });
});
