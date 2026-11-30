import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsProvider } from '../settings';
import { ProfileProvider } from '../profile/ProfileContext';
import { mockFetch, type RouteHandler } from '../test/fetchMock';
import { baseSettings, settingsRoutes } from '../test/fixtures';
import { emptyProfile, profileWith, viewOf } from '../test/profileFixtures';
import type { Profile, WishesData } from '../types';
import { OnboardingWizard } from './OnboardingWizard';
import { CLASSIC_STEPS, SIMPLE_STEPS } from './steps';
import { ReadStep } from './steps/ReadStep';
import { StoryStep } from './steps/StoryStep';

const read = (): Profile => profileWith((p) => {
  p.cv = { id: 'cv', ext: '.pdf', originalName: 'cv.pdf', size: 1, uploadedAt: '2026-11-30T10:00:00.000Z' };
  p.sections.personal.data = { ...p.sections.personal.data, fullName: 'Max Mustermann', city: 'Dresden', email: 'max@example.com' };
  p.sections.experience.data.items = [{ id: 'ex1', jobTitle: 'Webentwickler', employer: 'Muster GmbH', city: 'Dresden', country: 'DE', from: '2020-01', to: '', current: true, description: '' } as unknown as Profile['sections']['experience']['data']['items'][number]];
  p.sections.skills.data.items = [{ id: 's1', name: 'React', level: '' } as unknown as Profile['sections']['skills']['data']['items'][number]];
  p.sections.languages.data.items = [{ id: 'l1', language: 'Deutsch', level: 'C1', certificate: '' }];
  p.sections.skills.aiFields = ['items.s1.name'];
});

function mount(node: React.ReactNode, routes: Record<string, RouteHandler>, profile: Profile = read()) {
  const server = settingsRoutes(baseSettings({ onboarding: { currentStep: 'read', completed: false, flow: 'simple' } }));
  const f = mockFetch({ ...server.routes, 'GET /api/profile': () => ({ body: viewOf(profile) }), ...routes });
  render(<SettingsProvider><ProfileProvider>{node}</ProfileProvider></SettingsProvider>);
  return { f, server, user: userEvent.setup() };
}
const bodyOf = (f: ReturnType<typeof mockFetch>, url: string) => JSON.parse(String(f.mock.calls.find((c) => c[0] === url)?.[1]?.body ?? 'null')) as unknown;

describe('the short welcome steps (0.16.0)', () => {
  it('simple and classic step lists', () => {
    expect(SIMPLE_STEPS.map((s) => s.id)).toEqual(['welcome', 'claude', 'cv', 'read', 'story', 'done']);
    expect(CLASSIC_STEPS.map((s) => s.id)).toEqual(['welcome', 'claude', 'profile', 'email', 'done']);
  });

  it('the wizard follows the flow in the settings', async () => {
    const server = settingsRoutes(baseSettings({ onboarding: { currentStep: 'cv', completed: false, flow: 'simple' } }));
    mockFetch({ ...server.routes, 'GET /api/profile': () => ({ body: viewOf(emptyProfile()) }) });
    render(<SettingsProvider><OnboardingWizard /></SettingsProvider>);
    expect(await screen.findByText('Step 3 of 6')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'I have no CV' })).toBeInTheDocument();
  });

  it('"I have no CV" switches to the classic profile wizard', async () => {
    const server = settingsRoutes(baseSettings({ onboarding: { currentStep: 'cv', completed: false, flow: 'simple' } }));
    mockFetch({ ...server.routes, 'GET /api/profile': () => ({ body: viewOf(emptyProfile()) }), 'GET /api/mail/settings': () => ({ body: { mail: null, passwordSaved: false } }) });
    render(<SettingsProvider><OnboardingWizard /></SettingsProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'I have no CV' }));
    await waitFor(() => expect(server.current().onboarding).toMatchObject({ flow: 'classic', currentStep: 'profile' }));
  });

  it('read: All correct sends the proposed titles and the CV city', async () => {
    let next = 0;
    const { f, user } = mount(<ReadStep stepId="read" onNext={() => { next++; }} />, {
      'POST /api/vacancies/similar-titles': () => ({ body: { titles: [{ title: 'Frontend-Entwickler', why: '' }, { title: 'Webentwickler', why: '' }, { title: 'UI-Entwickler', why: '' }, { title: 'Vierter', why: '' }] } }),
      'POST /api/profile/confirm-all': () => ({ body: viewOf(read()) }),
    });
    expect(await screen.findByText(/Max Mustermann/)).toBeInTheDocument();
    await screen.findByText('UI-Entwickler');
    expect(screen.queryByText('Vierter')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All correct' }));
    await waitFor(() => expect(next).toBe(1));
    const { wishes } = bodyOf(f, '/api/profile/confirm-all') as { wishes: WishesData };
    expect(wishes).toMatchObject({ jobTitles: ['Frontend-Entwickler', 'Webentwickler', 'UI-Entwickler'], locations: ['Dresden'], radiusKm: 25 });
  });

  it('read: sections the AI was unsure about are named above the button', async () => {
    mount(<ReadStep stepId="read" onNext={() => {}} />, { 'POST /api/vacancies/similar-titles': () => ({ body: { titles: [] } }) });
    expect(await screen.findByText(/Please look at: Skills/)).toBeInTheDocument();
  });

  it('0.16.1 read: every section marked (a fresh CV) → no "Please look at" line, it would only repeat the text above', async () => {
    const all = profileWith((p) => {
      for (const id of ['personal', 'education', 'experience', 'skills', 'languages'] as const) p.sections[id].aiFields = ['x'];
      p.sections.wishes.data.jobTitles = ['Webentwickler'];
    });
    mount(<ReadStep stepId="read" onNext={() => {}} />, { 'POST /api/vacancies/similar-titles': () => ({ body: { titles: [] } }) }, all);
    await screen.findByRole('button', { name: 'All correct' });
    expect(screen.queryByText(/Please look at/)).toBeNull();
  });

  it('read: no proposal → empty titles, the button waits for one', async () => {
    const { user } = mount(<ReadStep stepId="read" onNext={() => {}} />, {
      'POST /api/vacancies/similar-titles': () => ({ status: 400, body: { error: { code: 'WISHES_INCOMPLETE', detailsForLog: 'x' } } }),
    });
    const button = await screen.findByRole('button', { name: 'All correct' });
    await waitFor(() => expect(button).toBeDisabled());
    await user.type(screen.getByLabelText('Add a job title'), 'Webentwickler{Enter}');
    expect(button).toBeEnabled();
  });

  it('read: Change opens the section editor, Back returns to the summary', async () => {
    const { user } = mount(<ReadStep stepId="read" onNext={() => {}} />, { 'POST /api/vacancies/similar-titles': () => ({ body: { titles: [] } }) });
    const changes = await screen.findAllByRole('button', { name: 'Change' });
    await user.click(changes[0]);
    expect(await screen.findByRole('button', { name: 'Back to the summary' })).toBeInTheDocument();
    expect(screen.queryByText('What you are looking for')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the summary' }));
    expect(await screen.findByText('What you are looking for')).toBeInTheDocument();
  });

  it('read: saving the section in the editor returns to the summary', async () => {
    const saved = read();
    saved.sections.personal.data.city = 'Leipzig';
    const { user } = mount(<ReadStep stepId="read" onNext={() => {}} />, {
      'POST /api/vacancies/similar-titles': () => ({ body: { titles: [] } }),
      'PUT /api/profile/sections/personal': () => ({ body: viewOf(saved) }),
    });
    await user.click((await screen.findAllByRole('button', { name: 'Change' }))[0]);
    const city = await screen.findByLabelText('City');
    await user.clear(city);
    await user.type(city, 'Leipzig');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('What you are looking for')).toBeInTheDocument();
    expect(screen.getByText(/Max Mustermann · Leipzig/)).toBeInTheDocument();
  });

  it('story: the first question has no Skip; the answer becomes a story to confirm; the second one can be skipped', async () => {
    const questions = [{ id: 'q1', question: 'What project are you proud of?', why: '' }, { id: 'q2', question: 'Who was it for?', why: '' }];
    const asked = profileWith((p) => { p.pendingQuestions = questions; });
    const structured = profileWith((p) => {
      p.pendingQuestions = [questions[1]];
      p.stories = [{ id: 'st1', title: 'Bakery website', text: 'I built a website for a bakery.', kind: 'client', disclosure: 'ok', confirmed: false }];
    });
    const confirmed = profileWith((p) => { p.pendingQuestions = [questions[1]]; p.stories = [{ ...structured.stories[0], confirmed: true }]; });
    let next = 0;
    const { f, user } = mount(<StoryStep stepId="story" onNext={() => { next++; }} />, {
      'POST /api/profile/followups': () => ({ body: viewOf(asked) }),
      'POST /api/profile/stories/structure': () => ({ body: viewOf(structured) }),
      'PUT /api/profile/stories/st1': () => ({ body: viewOf(confirmed) }),
      'DELETE /api/profile/followups': () => ({ body: viewOf(profileWith((p) => { p.stories = confirmed.stories; })) }),
    }, emptyProfile());
    expect(await screen.findByText('What project are you proud of?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Your answer'), 'A website for a bakery');
    await user.click(screen.getByRole('button', { name: 'Turn into a story' }));
    expect(bodyOf(f, '/api/profile/stories/structure')).toEqual({ answers: [{ questionId: 'q1', answer: 'A website for a bakery' }], keepOthers: true });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(await screen.findByRole('button', { name: 'Yes, this is true' }));
    expect(await screen.findByText('Who was it for?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(next).toBe(1);
  });

  it('story: a draft the AI marked "never mention" stays never when confirmed and does not count; a draft can be removed', async () => {
    const q = { id: 'q1', question: 'What project are you proud of?', why: '' };
    const secret = { id: 'st1', title: 'Bank portal', text: 'I built a portal for a bank under NDA.', kind: 'client' as const, disclosure: 'never' as const, confirmed: false };
    const other = { id: 'st2', title: 'Shop', text: 'A small shop.', kind: 'work' as const, disclosure: 'ok' as const, confirmed: false };
    const drafts = profileWith((p) => { p.stories = [secret, other]; });
    const afterYes = profileWith((p) => { p.stories = [{ ...secret, confirmed: true }, other]; });
    const afterRemove = profileWith((p) => { p.stories = [{ ...secret, confirmed: true }]; p.pendingQuestions = [q]; });
    const { f, user } = mount(<StoryStep stepId="story" onNext={() => undefined} />, {
      'PUT /api/profile/stories/st1': () => ({ body: viewOf(afterYes) }),
      'DELETE /api/profile/stories/st2': () => ({ body: viewOf(afterRemove) }),
    }, drafts);
    expect(await screen.findByText(/never used in your applications/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, this is true' }));
    expect(bodyOf(f, '/api/profile/stories/st1')).toMatchObject({ disclosure: 'never', confirmed: true });
    expect(await screen.findByText('Shop')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(f.mock.calls.some((c) => c[0] === '/api/profile/stories/st2' && c[1]?.method === 'DELETE')).toBe(true);
    expect(await screen.findByText('What project are you proud of?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('done (simple): starts the search and opens the offers', async () => {
    const server = settingsRoutes(baseSettings({ onboarding: { currentStep: 'done', completed: false, flow: 'simple' } }));
    const f = mockFetch({ ...server.routes, 'POST /api/vacancies/search': () => ({ body: { state: 'running' } }) });
    render(<SettingsProvider><OnboardingWizard /></SettingsProvider>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Show me the offers' }));
    await waitFor(() => expect(server.current().onboarding.completed).toBe(true));
    expect(f.mock.calls.some((c) => c[0] === '/api/vacancies/search')).toBe(true);
    expect(window.location.hash).toBe('#/vacancies');
  });
});
