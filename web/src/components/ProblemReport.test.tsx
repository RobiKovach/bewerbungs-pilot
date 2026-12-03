import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from 'i18next';
import { useState } from 'react';
import { SettingsProvider } from '../settings';
import { mockFetch, type RouteHandler } from '../test/fetchMock';
import { baseSettings, settingsRoutes } from '../test/fixtures';
import { emptyProfile, viewOf } from '../test/profileFixtures';
import { ApiError } from '../api';
import { ErrorBanner } from './ErrorBanner';
import { Layout } from './Layout';

/** 0.18.0: "Report a problem" from every error, also during the welcome steps; never in the demo. */
const DIAG = 'version: 0.18.0\nhelper: chatgpt\n--- log ---\n{"event":"app_error","code":"LLM_LIMIT"}';

function setup(props: { showNav?: boolean; demo?: boolean; profileEmail?: string; feedback?: RouteHandler } = {}) {
  const profile = emptyProfile();
  profile.sections.personal.data.email = props.profileEmail ?? '';
  const sent: unknown[] = [];
  mockFetch({
    ...settingsRoutes(baseSettings({ usage: { ping: true, noticeShown: true } })).routes,
    'GET /api/health': () => ({ body: { ok: true, app: 'BewerbungsPilot', version: '0.18.0' } }),
    'GET /api/updates': () => ({ body: { current: '0.18.0', available: null } }),
    'GET /api/profile': () => ({ body: viewOf(profile) }),
    'POST /api/feedback/check-text': () => ({ body: { warnings: [] } }),
    'GET /api/feedback/diagnostics': () => ({ body: { text: DIAG } }),
    'POST /api/feedback': props.feedback ?? ((init) => { sent.push(JSON.parse(String(init?.body))); return { body: { diagnostics: 'sent' } }; }),
  });
  function Page() {
    const [errors, setErrors] = useState([new ApiError('LLM_LIMIT', 'limit reached', 'limit' as never)]);
    return (
      <>
        {errors.map((e, i) => <ErrorBanner key={i} error={e} />)}
        <button type="button" onClick={() => setErrors((x) => [...x, new ApiError('LLM_LIMIT', 'again', 'limit' as never)])}>more</button>
      </>
    );
  }
  render(
    <SettingsProvider>
      <Layout route="home" onQuit={() => {}} showNav={props.showNav ?? true} demo={props.demo}><Page /></Layout>
    </SettingsProvider>,
  );
  return { sent, user: userEvent.setup() };
}

const reportButton = () => screen.findAllByRole('button', { name: 'Report this problem' });

describe('Report a problem (0.18.0)', () => {
  it('opens the window from an error with kind problem, the error code as first line and the box ticked', async () => {
    const { user } = setup();
    await user.click((await reportButton())[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Send feedback' });
    expect(within(dialog).getByRole('radio', { name: 'Problem' })).toBeChecked();
    expect(within(dialog).getByLabelText('Your message')).toHaveValue('Error: LLM_LIMIT (limit)\n\n');
    expect(within(dialog).getByRole('checkbox', { name: /Include technical data/ })).toBeChecked();
  });

  it('from the top menu the box is not ticked', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Feedback' }));
    expect(screen.getByRole('checkbox', { name: /Include technical data/ })).not.toBeChecked();
  });

  it('works during the welcome steps: empty email to type, report goes out with diagnostics', async () => {
    const { user, sent } = setup({ showNav: false });
    await user.click((await reportButton())[0]!);
    const email = screen.getByLabelText('Your email (for our reply)');
    expect(email).toHaveValue('');
    await user.type(screen.getByLabelText('Your message'), 'ChatGPT says limit');
    await user.type(email, 'anna@example.de');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Thank you! Your message was sent.');
    expect(sent[0]).toMatchObject({ kind: 'problem', email: 'anna@example.de', diagnostics: true });
  });

  it('is not offered in the demo', async () => {
    setup({ demo: true });
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Report this problem' })).not.toBeInTheDocument();
  });

  it('a second error while the window is open keeps the text and does not add the code line twice', async () => {
    const { user } = setup();
    await user.click((await reportButton())[0]!);
    const text = screen.getByLabelText('Your message');
    await user.type(text, 'my words');
    await user.click(screen.getByRole('button', { name: 'more' }));
    const buttons = await reportButton();
    await user.click(buttons[buttons.length - 1]!);
    expect(screen.getByLabelText('Your message')).toHaveValue('Error: LLM_LIMIT (limit)\n\nmy words');
  });

  it('0.18.2: a new error while "Thank you" is shown opens the form again with that error', async () => {
    const { user } = setup({ profileEmail: 'max@example.de' });
    await user.click((await reportButton())[0]!);
    await user.type(screen.getByLabelText('Your message'), 'x');
    await waitFor(() => expect(screen.getByLabelText('Your email (for our reply)')).toHaveValue('max@example.de'));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Thank you! Your message was sent.');
    await user.click(screen.getByRole('button', { name: 'more' }));
    const buttons = await reportButton();
    await user.click(buttons[buttons.length - 1]!);
    expect(screen.queryByText('Thank you! Your message was sent.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toHaveValue('Error: LLM_LIMIT (limit)\n\n');
  });

  it('0.18.2: the same error after a language switch is not added a second time', async () => {
    const { user } = setup();
    await user.click((await reportButton())[0]!);
    try {
      await i18n.changeLanguage('de');
      const buttons = await screen.findAllByRole('button', { name: 'Problem melden' });
      await user.click(buttons[0]!);
      expect(screen.getByLabelText('Ihre Nachricht')).toHaveValue('Error: LLM_LIMIT (limit)\n\n');
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('"What is sent?" shows exactly the technical data from the server', async () => {
    const { user } = setup();
    await user.click((await reportButton())[0]!);
    await user.click(screen.getByText('What is sent?'));
    await waitFor(() => expect(screen.getByTestId('diagnostics-preview')).toHaveTextContent('--- log ---'));
    expect(screen.getByTestId('diagnostics-preview').textContent).toBe(DIAG);
  });

  it('an older cloud service: the person is told it went without the technical data', async () => {
    const { user } = setup({ profileEmail: 'max@example.de', feedback: () => ({ body: { diagnostics: 'dropped' } }) });
    await user.click((await reportButton())[0]!);
    await user.type(screen.getByLabelText('Your message'), 'x');
    await waitFor(() => expect(screen.getByLabelText('Your email (for our reply)')).toHaveValue('max@example.de'));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Your message was sent, but without the technical data.')).toBeInTheDocument();
  });
});
