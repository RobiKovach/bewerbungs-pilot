import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsProvider } from '../settings';
import { SettingsPage } from './SettingsPage';
import { mockFetch } from '../test/fetchMock';
import { baseSettings, settingsRoutes } from '../test/fixtures';

const mailRoutes = {
  'GET /api/mail/settings': () => ({ body: { mail: null, passwordSaved: false } }),
  'GET /api/mail/providers': () => ({ body: [] }),
  ...Object.fromEntries((['claude', 'chatgpt'] as const).flatMap((id) => {
    const h = () => ({ body: { provider: id, availability: { ok: true }, queue: { running: false, queued: 0 } } });
    return [[`GET /api/llm/check?provider=${id}`, h], [`GET /api/llm/check?provider=${id}&refresh=1`, h]];
  })),
  'POST /api/llm/open-login': () => ({ body: { ok: true } }),
  'GET /api/backups': () => ({ body: { dir: 'backups', backups: [] } }),
};

describe('SettingsPage', () => {
  it('tests the Claude connection in the current language', async () => {
    const server = settingsRoutes(baseSettings());
    const f = mockFetch({ ...server.routes, ...mailRoutes, 'POST /api/llm/test': () => ({ body: { greeting: 'Hello there!' } }) });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Test the connection' }));
    expect(await screen.findByText('Claude says: "Hello there!"')).toBeInTheDocument();
    const call = f.mock.calls.find((c) => c[0] === '/api/llm/test')!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ language: 'en' });
  });

  it('shows a readable error when the test fails', async () => {
    const server = settingsRoutes(baseSettings());
    mockFetch({ ...server.routes, ...mailRoutes, 'POST /api/llm/test': () => ({ status: 503, body: { error: { code: 'LLM_NOT_LOGGED_IN', detailsForLog: '' } } }) });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Test the connection' }));
    expect(await screen.findByText('You are not signed in to Claude.')).toBeInTheDocument();
  });

  it('can cancel a running test', async () => {
    const server = settingsRoutes(baseSettings());
    const routed = mockFetch({ ...server.routes, ...mailRoutes });
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url !== '/api/llm/test') return routed(url, init);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    }));
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Test the connection' }));
    expect(await screen.findByText('Waiting for Claude…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Test the connection' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the AI helper cards; "Open sign-in window" acts on the current helper', async () => {
    const server = settingsRoutes(baseSettings());
    const f = mockFetch({ ...server.routes, ...mailRoutes });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    expect(await screen.findByRole('heading', { name: /^Your AI helper/ })).toBeInTheDocument();
    expect(await screen.findByText('✓ ChatGPT is ready.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Claude/ })).toHaveTextContent('Chosen');
    const buttons = screen.getAllByRole('button', { name: 'Open sign-in window' });
    expect(buttons).toHaveLength(1);
    await userEvent.setup().click(buttons[0]);
    const call = f.mock.calls.find((c) => c[0] === '/api/llm/open-login')!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({});
  });

  it('when the chosen helper is not signed in, only its card offers "Open sign-in window"', async () => {
    const server = settingsRoutes(baseSettings());
    const notLoggedIn = () => ({ body: { provider: 'claude', availability: { ok: false, reason: 'not-logged-in' }, queue: { running: false, queued: 0 } } });
    const f = mockFetch({ ...server.routes, ...mailRoutes, 'GET /api/llm/check?provider=claude': notLoggedIn, 'GET /api/llm/check?provider=claude&refresh=1': notLoggedIn });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    expect(await screen.findByText('Installed, not signed in yet.')).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getAllByRole('button', { name: 'Open sign-in window' })).toHaveLength(1));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open sign-in window' }));
    const call = f.mock.calls.find((c) => c[0] === '/api/llm/open-login')!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ provider: 'claude' });
  });

  it('without a chosen helper the test is disabled and says so', async () => {
    const server = settingsRoutes(baseSettings({ llm: { timeoutSec: 180, provider: null } }));
    mockFetch({ ...server.routes, ...mailRoutes });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    expect(await screen.findByText('No AI helper chosen yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test the connection' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Open sign-in window' })).toBeNull();
  });

  it('restarts the welcome steps', async () => {
    const server = settingsRoutes(baseSettings());
    mockFetch({ ...server.routes, ...mailRoutes });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Show the welcome steps again' }));
    expect(server.current().onboarding).toMatchObject({ currentStep: 'welcome', completed: false });
  });

  it('after a restore shows the restored settings (language) without a page reload', async () => {
    const server = settingsRoutes(baseSettings());
    const restoredSettings = { ...baseSettings(), language: 'de' as const };
    let restored = false;
    const meta = { format: 1, app: 'bewerbungs-pilot', appVersion: '0.9.0', createdAt: '2026-10-20T08:30:00.000Z', kind: 'manual' };
    const info = { ...meta, name: 'a.zip', file: 'backups/a.zip', sizeBytes: 1024, newer: false };
    mockFetch({
      ...server.routes, ...mailRoutes,
      'GET /api/settings': () => ({ body: restored ? restoredSettings : server.current() }),
      'GET /api/backups': () => ({ body: { dir: 'backups', backups: [info] } }),
      'POST /api/backups/restore': () => { restored = true; return { body: { restored: meta, beforeRestore: { ...info, name: 'b.zip', kind: 'before-restore' } } }; },
    });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Restore' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' }));
    expect(await screen.findByRole('heading', { name: 'Einstellungen' })).toBeInTheDocument();
    expect(screen.getByText(/b.zip/)).toBeInTheDocument();
  });

  it('"Check for updates" is on by default, explains itself and can be switched off and on', async () => {
    const server = settingsRoutes(baseSettings());
    mockFetch({ ...server.routes, ...mailRoutes });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    const box = await screen.findByRole('checkbox', { name: 'Check for updates' });
    expect(box).toBeChecked();
    expect(screen.getByText(/Once a day the app asks the BewerbungsPilot website \(GitHub\)/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(box);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Check for updates' })).not.toBeChecked());
    expect(server.current().updates).toEqual({ check: false, dismissedVersion: null });
    await user.click(screen.getByRole('checkbox', { name: 'Check for updates' }));
    await waitFor(() => expect(server.current().updates.check).toBe(true));
  });

  it('the usage report switch is on by default, explains itself and toggles usage.ping', async () => {
    const server = settingsRoutes(baseSettings());
    mockFetch({ ...server.routes, ...mailRoutes });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    const box = await screen.findByRole('checkbox', { name: 'Anonymously report that the app is used' });
    expect(box).toBeChecked();
    expect(screen.getByText(/random number .not linked to you./)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(box);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Anonymously report that the app is used' })).not.toBeChecked());
    expect(server.current().usage.ping).toBe(false);
    await user.click(screen.getByRole('checkbox', { name: 'Anonymously report that the app is used' }));
    await waitFor(() => expect(server.current().usage.ping).toBe(true));
  });

  it('quits via the given callback', async () => {
    const server = settingsRoutes(baseSettings());
    mockFetch({ ...server.routes, ...mailRoutes });
    const onQuit = vi.fn();
    render(<SettingsProvider><SettingsPage onQuit={onQuit} /></SettingsProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Quit BewerbungsPilot' }));
    expect(onQuit).toHaveBeenCalledOnce();
  });

  it('has the "Move to another PC" card before the backups, but not in the demo copy', async () => {
    const server = settingsRoutes(baseSettings());
    mockFetch({ ...server.routes, ...mailRoutes, 'GET /api/health': () => ({ body: { ok: true, app: 'bewerbungs-pilot', version: '0.12.0' } }) });
    const { unmount } = render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    const heading = await screen.findByRole('heading', { name: 'Move to another PC' });
    expect(heading.compareDocumentPosition(screen.getByRole('heading', { name: 'Backups' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();

    mockFetch({ ...server.routes, ...mailRoutes, 'GET /api/health': () => ({ body: { ok: true, app: 'bewerbungs-pilot', version: '0.12.0', demo: true } }) });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    await screen.findByRole('heading', { name: 'Backups' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Move to another PC' })).toBeNull());
  });

  it('a file opened in the transfer card: settings are read again and the backup list and mail block show the new data', async () => {
    const server = settingsRoutes(baseSettings());
    let lists = 0;
    let mails = 0;
    mockFetch({
      ...server.routes,
      ...mailRoutes,
      'GET /api/transfer/status': () => ({ body: { hasData: true } }),
      'GET /api/backups': () => { lists++; return { body: { dir: 'C:\\b', backups: [] } }; },
      'GET /api/mail/settings': () => { mails++; return { body: { mail: null, passwordSaved: false } }; },
      'POST /api/backups/restore-upload': () => ({ body: { restored: { format: 1 }, beforeRestore: { name: 'b.zip' } } }),
    });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    const user = userEvent.setup();
    const input = await screen.findByLabelText('Choose a file…');
    await waitFor(() => expect(lists).toBe(1));
    const mailsBefore = mails;
    await user.upload(input, new File(['PK'], 'a.zip', { type: 'application/zip' }));
    await user.click(await screen.findByRole('button', { name: 'Replace data and open' }));
    await screen.findByText(/File opened/);
    await waitFor(() => expect(lists).toBe(2));
    await waitFor(() => expect(mails).toBeGreaterThan(mailsBefore));
  });

  it('switch saves vacancies.researchFavorites', async () => {
    const server = settingsRoutes(baseSettings());
    mockFetch({ ...server.routes, ...mailRoutes });
    render(<SettingsProvider><SettingsPage onQuit={() => {}} /></SettingsProvider>);
    const box = await screen.findByRole('checkbox', { name: 'Research the company when I add an offer to my favourites' });
    expect(box).toBeChecked();
    expect(screen.getByText(/finds the company website and a contact by itself/)).toBeInTheDocument();
    await userEvent.setup().click(box);
    await waitFor(() => expect(server.current().vacancies.researchFavorites).toBe(false));
    expect(server.current().vacancies.dailySearch).toBe(false);
  });
});
