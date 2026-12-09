import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsProvider } from '../settings';
import { mockFetch, type RouteHandler } from '../test/fetchMock';
import { vac, vacancyServer } from '../test/vacancyFixtures';
import { VacanciesPage } from '../pages/VacanciesPage';
import type { Vacancy } from '../types';

function setup(list: Vacancy[], extra: Record<string, RouteHandler> = {}) {
  const server = vacancyServer({ list });
  const statusRoutes = Object.fromEntries(list.map((v) => [`POST /api/vacancies/${v.id}/status`, ((init?: RequestInit) => {
    const { status } = JSON.parse(String(init?.body)) as { status: Vacancy['status'] };
    const updated = { ...v, status, hiddenAt: status === 'hidden' ? '2026-09-28T12:00:00.000Z' : null };
    Object.assign(v, updated);
    return { body: { vacancy: updated } };
  }) as RouteHandler]));
  const f = mockFetch({ ...server.routes, ...statusRoutes, ...extra });
  render(<SettingsProvider><VacanciesPage toastMs={200} /></SettingsProvider>);
  return { f, user: userEvent.setup() };
}
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('article') as HTMLElement;
const findCard = async (title: string) => { await screen.findByRole('heading', { name: title }); return card(title); };

describe('VacancyList', () => {
  it('points written in another language say which one, beside "Score again" (0.8.2; without a saved language the alphabet tells, 0.18.1)', async () => {
    const base = vac().score!;
    setup([
      vac({ title: 'Ukrainisch', score: { ...base, language: 'uk' } }),
      vac({ title: 'Alt', score: { ...base, language: null } }),
      vac({ title: 'Alt kyrillisch', score: { ...base, language: null, why: ['Досвід з React'] } }),
      vac({ title: 'Englisch', score: { ...base, language: 'en' } }),
    ]);
    expect(within(await findCard('Ukrainisch')).getByText('Written in another language (Українська)')).toBeInTheDocument();
    expect(within(card('Ukrainisch')).getByRole('button', { name: 'Score again' })).toBeInTheDocument();
    expect(within(card('Alt kyrillisch')).getByText('Written in another language')).toBeInTheDocument();
    expect(within(card('Alt')).queryByText(/another language/)).toBeNull();
    expect(within(card('Englisch')).queryByText(/another language/)).toBeNull();
  });

  it('0.13.0: auto-found contact fields are marked "found automatically"; a hidden card has no company block', async () => {
    const contact = { email: 'jobs@muster.example', salutation: '' as const, name: '', phone: '', street: '', postcode: '', city: '' };
    setup([
      vac({ title: 'Auto', contact, contactAuto: ['email'] }),
      vac({ title: 'Bestaetigt', contact }),
      vac({ title: 'NurTelefon', contact: { ...contact, phone: '+49 351 123' }, contactAuto: ['phone'] }),
    ]);
    expect(within(await findCard('Auto')).getByText('found automatically — please check')).toBeInTheDocument();
    expect(within(card('Auto')).getByRole('button', { name: 'Research the company' })).toBeInTheDocument();
    expect(within(card('Bestaetigt')).queryByText(/found automatically/)).toBeNull();
    // Only the phone was found: the line shows name and e-mail the person entered, so no mark next to them.
    expect(within(card('NurTelefon')).queryByText(/found automatically/)).toBeNull();
  });

  it('shows score, why/missing, facts; weak matches folded away', async () => {
    setup([
      vac({ title: 'Stark', score: { value: 86, why: ['React passt'], missing: ['Deutsch C1'], scoredAt: '2026-09-28T10:00:00.000Z', provider: 'claude', language: 'en' }, locations: ['Dresden'], remote: 'partial', publishedAt: '2026-09-22' }),
      vac({ title: 'Schwach', score: { value: 30, why: [], missing: ['kein Match'], scoredAt: '2026-09-28T10:00:00.000Z', provider: 'claude', language: 'en' } }),
    ]);
    const strong = (await findCard('Stark'));
    expect(within(strong).getByText('86')).toHaveClass('score--good');
    expect(within(strong).getByText('Written by: Claude')).toBeInTheDocument();
    expect(within(strong).getByText('React passt')).toBeInTheDocument();
    expect(within(strong).getByText('Deutsch C1')).toBeInTheDocument();
    expect(within(strong).getByText(/Dresden · Partly remote · published 22\.09\.2026/)).toBeInTheDocument();
    const weak = screen.getByText('Weak match (1)');
    expect(weak.closest('details')).not.toHaveAttribute('open');
  });

  it('tabs with counts; "Interesting" moves the card to Favourites', async () => {
    const v = vac({ title: 'Gute Stelle' });
    const { user } = setup([v, vac({ status: 'hidden', title: 'Weg' })]);
    await screen.findByRole('heading', { name: 'Gute Stelle' });
    expect(screen.getByRole('tab', { name: 'New 1' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Hidden 1' })).toBeInTheDocument();
    await user.click(within(card('Gute Stelle')).getByRole('button', { name: '★ Interesting' }));
    expect(await screen.findByRole('tab', { name: 'Favourites 1' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Gute Stelle' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Favourites 1' }));
    expect(within(card('Gute Stelle')).getByRole('button', { name: 'Remove from favourites' })).toBeInTheDocument();
  });

  it('"Not interesting" hides with an undo toast; Undo brings it back', async () => {
    const v = vac({ title: 'Vielleicht' });
    const { user, f } = setup([v]);
    await user.click(within((await findCard('Vielleicht'))).getByRole('button', { name: 'Not interesting' }));
    expect(screen.queryByRole('heading', { name: 'Vielleicht' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('heading', { name: 'Vielleicht' })).toBeInTheDocument();
    const bodies = f.mock.calls.filter((c) => c[0] === `/api/vacancies/${v.id}/status`).map((c) => JSON.parse(String((c[1] as RequestInit).body)));
    expect(bodies).toEqual([{ status: 'hidden' }, { status: 'new' }]);
  });

  it('the toast goes away by itself', async () => {
    const { user } = setup([vac({ title: 'Kurz' })]);
    await user.click(within((await findCard('Kurz'))).getByRole('button', { name: 'Not interesting' }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull(), { timeout: 5_000 });
  });

  it('shows the text as plain text, never as HTML', async () => {
    const v = vac({ title: 'Mit Text' });
    const { user } = setup([v], { [`GET /api/vacancies/${v.id}/text`]: () => ({ body: { text: 'Wir suchen <b>Sie</b>!' } }) });
    await user.click(within((await findCard('Mit Text'))).getByRole('button', { name: 'Show text' }));
    const pre = await screen.findByText('Wir suchen <b>Sie</b>!');
    expect(pre.tagName).toBe('PRE');
    expect(pre.querySelector('b')).toBeNull();
  });

  it('missing text of an Arbeitsagentur offer → "Load again"', async () => {
    const v = vac({ title: 'Ohne Text', hasText: false });
    const { user } = setup([v], {
      [`GET /api/vacancies/${v.id}/text`]: () => ({ body: { text: '' } }),
      [`POST /api/vacancies/${v.id}/text/refresh`]: () => ({ body: { vacancy: { ...v, hasText: true } } }),
    });
    const c = (await findCard('Ohne Text'));
    await user.click(within(c).getByRole('button', { name: 'Show text' }));
    await user.click(await within(c).findByRole('button', { name: 'Load again' }));
    expect(await within(c).findByRole('button', { name: 'Hide text' })).toBeInTheDocument();
  });

  it('"Score" for a card that was not scored', async () => {
    const v = vac({ title: 'Offen', scoreState: 'notScored', score: null });
    const { user } = setup([v], { [`POST /api/vacancies/${v.id}/score`]: () => ({ body: { vacancy: { ...v, scoreState: 'scored', score: { value: 77, why: ['ok'], missing: [], scoredAt: '2026-09-28T12:00:00.000Z' } } } }) });
    const c = (await findCard('Offen'));
    expect(within(c).getByText('Not scored yet')).toBeInTheDocument();
    await user.click(within(c).getByRole('button', { name: 'Score' }));
    expect(await within(c).findByText('77')).toBeInTheDocument();
  });

  it('original link opens safely; a non-http link is not shown', async () => {
    setup([vac({ title: 'Link' }), vac({ title: 'Kein Link', url: 'javascript:alert(1)' })]);
    const link = within((await findCard('Link'))).getByRole('link', { name: 'Original ↗' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(card('Kein Link')).queryByRole('link', { name: 'Original ↗' })).toBeNull();
  });

  it('hidden tab: "Bring back"; stale tab: "Remove"', async () => {
    const h = vac({ title: 'Versteckt', status: 'hidden', hiddenAt: '2026-09-28T10:00:00.000Z' });
    const s = vac({ title: 'Alt', status: 'stale' });
    const { user } = setup([h, s]);
    await user.click(await screen.findByRole('tab', { name: 'Hidden 1' }));
    await user.click(within(card('Versteckt')).getByRole('button', { name: 'Bring back' }));
    expect(await screen.findByRole('tab', { name: 'New 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Removed by the job board 1' }));
    await user.click(within(card('Alt')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('tab', { name: 'Hidden 1' })).toBeInTheDocument();
  });
  it('an offer from a followed company says so; removed there, it says the careers page removed it', async () => {
    setup([vac({ title: 'Firma A', source: 'company', sourceId: 'lever:acme:1', url: 'https://jobs.lever.co/acme/1' }), vac({ title: 'Firma B', source: 'company', sourceId: 'lever:acme:2', offline: true })], { 'GET /api/companies': () => ({ body: { companies: [] } }) });
    expect(within(await findCard('Firma A')).getByText("from the company's careers page")).toBeInTheDocument();
    expect(within(card('Firma B')).getByText('removed from the careers page')).toBeInTheDocument();
    expect(within(card('Firma B')).queryByText('removed by the job board')).toBeNull();
  });

  it('0.19.0: an offer found by the remote search across Germany says so', async () => {
    setup([vac({ title: 'Fern', remote: 'unknown', remoteDe: true, locations: ['Hamburg'] })]);
    expect(within(await findCard('Fern')).getByText(/Hamburg · Remote · Germany/)).toBeInTheDocument();
  });
});
