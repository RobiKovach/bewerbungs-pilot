import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BatchProvider } from '../batch/BatchContext';
import { SettingsProvider } from '../settings';
import { appView } from '../test/applicationFixtures';
import { mockFetch, type RouteHandler } from '../test/fetchMock';
import { baseSettings, settingsRoutes } from '../test/fixtures';
import { vac } from '../test/vacancyFixtures';
import type { ApplicationView, Batch, BatchItem, BatchView, VacancyContact } from '../types';
import { ApplicationEditor } from '../applications/ApplicationEditor';
import { applicationIdFromHash } from './ApplicationsPage';
import { ReviewPage } from './ReviewPage';

const contact = (email: string): VacancyContact => ({ email, salutation: '', name: '', phone: '', street: '', postcode: '', city: '' });
const item = (vacancyId: string, state: BatchItem['state'], applicationId: string | null = null, over: Partial<BatchItem> = {}): BatchItem =>
  ({ vacancyId, state, applicationId, error: null, note: null, ...over });
const batchOf = (items: BatchItem[], running = false): BatchView =>
  ({ batch: { schemaVersion: 1, id: 'b1', createdAt: '2026-11-30T10:00:00.000Z', items, paused: null, running } as Batch & { running: boolean } });
const pkg = (id: string, vacancyId: string, company: string, over: Parameters<typeof appView>[1] = {}): ApplicationView => appView({}, {
  id, vacancyId, ...over,
  vacancy: { id: vacancyId, title: 'Webentwickler (m/w/d)', company, locations: ['Hamburg'], remote: 'partial', contact: contact(`jobs@${company.toLowerCase()}.example`), url: '', ...over.vacancy },
});
const MAIL = { mail: { provider: 'gmail', address: 'max@example.com', senderName: 'Max Mustermann', host: 'smtp.gmail.com', port: 465, security: 'ssl' }, passwordSaved: true };
const DRAFT = { to: 'jobs@a.example', subject: 'S', body: 'B', attachments: [], totalSize: 1000, mailReady: true };
const calls = (f: ReturnType<typeof mockFetch>, method: string, url: string) => f.mock.calls.filter((c) => c[0] === url && ((c[1] as RequestInit | undefined)?.method ?? 'GET') === method);

function setup(opts: { batch: () => BatchView; apps: Record<string, () => ApplicationView>; mail?: unknown; routes?: Record<string, RouteHandler> }) {
  const settings = settingsRoutes(baseSettings());
  const routes: Record<string, RouteHandler> = {
    ...settings.routes,
    'GET /api/batch': () => ({ body: opts.batch() }),
    'GET /api/mail/settings': () => ({ body: opts.mail ?? MAIL }),
    'GET /api/vacancies': () => ({ body: { vacancies: [vac({ id: 'va', title: 'Gone offer A' }), vac({ id: 'vf', title: 'Failed offer F' })] } }),
  };
  for (const [id, view] of Object.entries(opts.apps)) routes[`GET /api/applications/${id}`] = () => ({ body: view() });
  const f = mockFetch({ ...routes, ...opts.routes });
  render(<SettingsProvider><BatchProvider><ReviewPage /></BatchProvider></SettingsProvider>);
  return { f, user: userEvent.setup() };
}

describe('ReviewPage (0.16.0)', () => {
  it('shows the first ready package with its header and the recipient', async () => {
    setup({ batch: () => batchOf([item('v0', 'sent', 'p0'), item('v1', 'ready', 'p1'), item('v2', 'ready', 'p2')]), apps: { p1: () => pkg('p1', 'v1', 'Alpha'), p2: () => pkg('p2', 'v2', 'Beta') } });
    expect(await screen.findByRole('heading', { name: /Application 2 of 3 · Alpha — Webentwickler/ })).toBeInTheDocument();
    expect(screen.getByText(/jobs@alpha.example/)).toBeInTheDocument();
  });

  it('Send approves, sends and opens the next ready package', async () => {
    let sent = false;
    const { f, user } = setup({
      batch: () => batchOf(sent ? [item('v1', 'sent', 'p1'), item('v2', 'ready', 'p2')] : [item('v1', 'ready', 'p1'), item('v2', 'ready', 'p2')]),
      apps: { p1: () => pkg('p1', 'v1', 'Alpha'), p2: () => pkg('p2', 'v2', 'Beta') },
      routes: {
        'POST /api/applications/p1/approve': () => ({ body: pkg('p1', 'v1', 'Alpha', { status: 'approved' }) }),
        'GET /api/applications/p1/send-draft': () => ({ body: DRAFT }),
        'POST /api/applications/p1/send': () => { sent = true; return { body: pkg('p1', 'v1', 'Alpha', { status: 'sent' }) }; },
      },
    });
    await screen.findByRole('heading', { name: /Alpha/ });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(calls(f, 'POST', '/api/applications/p1/approve')).toHaveLength(1);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Send' })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('heading', { name: /Beta/ })).toBeInTheDocument();
  });

  it('no mailbox connected → the mail setup comes first', async () => {
    const { user } = setup({
      batch: () => batchOf([item('v1', 'ready', 'p1')]), apps: { p1: () => pkg('p1', 'v1', 'Alpha') }, mail: { mail: null, passwordSaved: false },
      routes: { 'POST /api/applications/p1/approve': () => ({ body: pkg('p1', 'v1', 'Alpha', { status: 'approved' }) }), 'GET /api/mail/providers': () => ({ body: [] }) },
    });
    await screen.findByRole('heading', { name: /Alpha/ });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Connect your email once, then the application is sent.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Send application' })).not.toBeInTheDocument();
  });

  it('no employer email → Mark as submitted on the website, with the offer link', async () => {
    const { f, user } = setup({
      batch: () => batchOf([item('v1', 'ready', 'p1')]),
      apps: { p1: () => pkg('p1', 'v1', 'Alpha', { vacancy: { id: 'v1', title: 'Webentwickler (m/w/d)', company: 'Alpha', locations: [], remote: 'partial', contact: null, url: 'https://alpha.example/jobs/1' } }) },
      routes: {
        'POST /api/applications/p1/approve': () => ({ body: pkg('p1', 'v1', 'Alpha', { status: 'approved' }) }),
        'POST /api/applications/p1/submitted': () => ({ body: pkg('p1', 'v1', 'Alpha', { status: 'submitted' }) }),
      },
    });
    await screen.findByRole('heading', { name: /Alpha/ });
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the offer' })).toHaveAttribute('href', 'https://alpha.example/jobs/1');
    await user.click(screen.getByRole('button', { name: 'Mark as submitted on the website' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, mark as submitted' }));
    await waitFor(() => expect(calls(f, 'POST', '/api/applications/p1/submitted')).toHaveLength(1));
  });

  it('a letter longer than one page → Edit instead of Send', async () => {
    setup({ batch: () => batchOf([item('v1', 'ready', 'p1')]), apps: { p1: () => pkg('p1', 'v1', 'Alpha', { letter: { ...appView().application.letter, pages: 2 } }) },
      routes: { 'POST /api/applications/p1/recount': () => ({ body: pkg('p1', 'v1', 'Alpha', { letter: { ...appView().application.letter, pages: 2 } }) }) } });
    await screen.findByRole('heading', { name: /Alpha/ });
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.getByText('The letter is longer than one page. Shorten it first.')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Edit' })[0]).toHaveAttribute('href', '#/applications/p1?from=review');
  });

  it('Skip moves on; the end counts sent and skipped; Done clears the batch', async () => {
    let skipped = false;
    let cleared = false;
    const { f, user } = setup({
      batch: () => (cleared ? { batch: null } : batchOf(skipped ? [item('v0', 'sent', 'p0'), item('v1', 'skipped', 'p1')] : [item('v0', 'sent', 'p0'), item('v1', 'ready', 'p1')])),
      apps: { p1: () => pkg('p1', 'v1', 'Alpha') },
      routes: {
        'POST /api/batch/items/v1/skip': () => { skipped = true; return { body: batchOf([item('v0', 'sent', 'p0'), item('v1', 'skipped', 'p1')]) }; },
        'POST /api/batch/clear': () => { cleared = true; return { body: { batch: null } }; },
      },
    });
    await screen.findByRole('heading', { name: /Alpha/ });
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('All done: 1 sent, 1 skipped.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(calls(f, 'POST', '/api/batch/clear')).toHaveLength(1));
  });

  it('the editor opened from the queue has "Back to the queue"', () => {
    expect(applicationIdFromHash('#/applications/p1?from=review')).toBe('p1');
    expect(applicationIdFromHash('#/applications/p1')).toBe('p1');
  });

  it('the editor opened from the queue links back to it', async () => {
    const settings = settingsRoutes(baseSettings());
    mockFetch({ ...settings.routes, 'GET /api/applications/p1': () => ({ body: pkg('p1', 'v1', 'Alpha') }), 'GET /api/mail/settings': () => ({ body: MAIL }) });
    render(<SettingsProvider><ApplicationEditor id="p1" fromReview /></SettingsProvider>);
    expect(await screen.findByRole('link', { name: 'Back to the queue' })).toHaveAttribute('href', '#/review');
  });

  it('captcha line for an Arbeitsagentur offer without email opens Find contact', async () => {
    const aa = 'https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-1-S';
    const { user } = setup({
      batch: () => batchOf([item('v1', 'ready', 'p1')]),
      apps: { p1: () => pkg('p1', 'v1', 'Alpha', { vacancy: { id: 'v1', title: 'Webentwickler (m/w/d)', company: 'Alpha', locations: [], remote: 'partial', contact: null, url: aa } }) },
    });
    await screen.findByRole('heading', { name: /Alpha/ });
    await user.click(screen.getByRole('button', { name: 'Find the contact' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('offline and failed lists: Hide, Create anyway, Try again', async () => {
    const { f, user } = setup({
      batch: () => batchOf([item('va', 'offline'), item('vf', 'failed', null, { error: 'LLM_BAD_OUTPUT' })]), apps: {},
      routes: {
        'POST /api/vacancies/va/status': () => ({ body: { vacancy: vac({ id: 'va', status: 'hidden' }) } }),
        'POST /api/batch/items/va/skip': () => ({ body: batchOf([item('va', 'skipped'), item('vf', 'failed')]) }),
        'POST /api/batch/items/va/create-anyway': () => ({ body: batchOf([item('va', 'waiting'), item('vf', 'failed')], true) }),
        'POST /api/batch/items/vf/retry': () => ({ body: batchOf([item('va', 'offline'), item('vf', 'waiting')], true) }),
      },
    });
    const offline = (await screen.findByText('No longer online (1)')).closest('section')!;
    expect(within(offline as HTMLElement).getByText(/Gone offer A/)).toBeInTheDocument();
    await user.click(within(offline as HTMLElement).getByRole('button', { name: 'Create anyway' }));
    expect(calls(f, 'POST', '/api/batch/items/va/create-anyway')).toHaveLength(1);
    const failed = screen.getByText('Could not prepare (1)').closest('section')!;
    await user.click(within(failed as HTMLElement).getByRole('button', { name: 'Try again' }));
    expect(calls(f, 'POST', '/api/batch/items/vf/retry')).toHaveLength(1);
  });

  it('offline: Hide hides the offer and drops it from the queue', async () => {
    const { f, user } = setup({
      batch: () => batchOf([item('va', 'offline')]), apps: {},
      routes: {
        'POST /api/vacancies/va/status': () => ({ body: { vacancy: vac({ id: 'va', status: 'hidden' }) } }),
        'POST /api/batch/items/va/skip': () => ({ body: batchOf([item('va', 'skipped')]) }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(calls(f, 'POST', '/api/batch/items/va/skip')).toHaveLength(1));
    expect(calls(f, 'POST', '/api/vacancies/va/status')).toHaveLength(1);
  });

  it('a package sent elsewhere is not offered again', async () => {
    setup({ batch: () => batchOf([item('v1', 'sent', 'p1')]), apps: { p1: () => pkg('p1', 'v1', 'Alpha', { status: 'sent' }) } });
    expect(await screen.findByText('All done: 1 sent, 0 skipped.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Alpha/ })).not.toBeInTheDocument();
  });
});
