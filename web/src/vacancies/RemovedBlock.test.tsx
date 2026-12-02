import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsProvider } from '../settings';
import { appSummary } from '../test/applicationFixtures';
import { mockFetch, type RouteHandler } from '../test/fetchMock';
import { vac, vacancyServer } from '../test/vacancyFixtures';
import { VacanciesPage } from '../pages/VacanciesPage';
import type { Vacancy } from '../types';

function setup(list: Vacancy[], applications: unknown[] | 'fail' = [], refuse: string[] = []) {
  const server = vacancyServer({ list });
  const calls: string[] = [];
  const statusRoutes = Object.fromEntries(list.map((v) => [`POST /api/vacancies/${v.id}/status`, ((init?: RequestInit) => {
    const { status } = JSON.parse(String(init?.body)) as { status: Vacancy['status'] };
    calls.push(`${v.id}:${status}`);
    if (refuse.includes(`${v.id}:${status}`)) return { status: 409, body: { error: { code: 'CONFLICT', message: 'stale' } } };
    Object.assign(v, { status, hiddenAt: status === 'hidden' ? '2026-12-01T12:00:00.000Z' : null });
    return { body: { vacancy: { ...v } } };
  }) as RouteHandler]));
  const keepRoutes = Object.fromEntries(list.map((v) => [`POST /api/vacancies/${v.id}/offline-keep`, (() => {
    calls.push(`${v.id}:keep`);
    Object.assign(v, { offlineKept: true });
    return { body: { vacancy: { ...v } } };
  }) as RouteHandler]));
  mockFetch({ ...server.routes, ...statusRoutes, ...keepRoutes, 'GET /api/applications': () => (applications === 'fail' ? { status: 500, body: { error: { code: 'INTERNAL', message: 'x' } } } : { body: { applications } }) });
  render(<SettingsProvider><VacanciesPage toastMs={5000} /></SettingsProvider>);
  return { calls, user: userEvent.setup() };
}
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('article') as HTMLElement;
const openFavourites = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole('tab', { name: /^Favourites/ }));

describe('removed favourites (0.17.0)', () => {
  it('block lists offline favourites without application and not kept; hide all + undo', async () => {
    const gone = vac({ title: 'Gone', company: 'Alpha GmbH', status: 'favorite', offline: true, offlineHow: 'board' });
    const guess = vac({ title: 'Guess', company: 'Beta GmbH', status: 'favorite', offline: true, offlineHow: 'page', source: 'manual', sourceId: null, addedManually: true });
    const kept = vac({ title: 'Kept', status: 'favorite', offline: true, offlineKept: true });
    const live = vac({ title: 'Live', status: 'favorite' });
    const { calls, user } = setup([gone, guess, kept, live]);
    await openFavourites(user);
    const block = await screen.findByRole('region', { name: 'Favourites removed from the job site: 2' });
    expect(within(block).getByRole('link', { name: 'Alpha GmbH — Gone' })).toBeInTheDocument();
    expect(within(block).getByText(/Beta GmbH — Guess/).closest('li')).toHaveTextContent('(probably)');
    expect(within(block).queryByText(/Kept|Live/)).toBeNull();
    // Final review I5: "Hide all" hides only what the board says is gone; a guess of our page check is hidden one by one.
    await user.click(within(block).getByRole('button', { name: 'Hide all (1)' }));
    await waitFor(() => expect(calls).toEqual([`${gone.id}:hidden`]));
    expect(await screen.findByRole('region', { name: 'Favourites removed from the job site: 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Hide all/ })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls.slice(1)).toEqual([`${gone.id}:new`, `${gone.id}:favorite`]));
    expect(await screen.findByRole('region', { name: 'Favourites removed from the job site: 2' })).toBeInTheDocument();
  });

  it('0.17.1 M2: the Undo toast of "Hide all" survives a switch to another tab', async () => {
    const a = vac({ title: 'A', status: 'favorite', offline: true, offlineHow: 'board' });
    const b = vac({ title: 'B', status: 'favorite', offline: true, offlineHow: 'board' });
    const { calls, user } = setup([a, b]);
    await openFavourites(user);
    await user.click(await screen.findByRole('button', { name: 'Hide all (2)' }));
    await waitFor(() => expect(calls).toEqual([`${a.id}:hidden`, `${b.id}:hidden`]));
    await user.click(screen.getByRole('tab', { name: /^Hidden/ }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls.slice(2)).toEqual([`${a.id}:new`, `${a.id}:favorite`, `${b.id}:new`, `${b.id}:favorite`]));
  });

  it('0.17.1 M1: Undo of "Hide all" goes on after a card that cannot come back, then shows the error', async () => {
    const a = vac({ title: 'A', status: 'favorite', offline: true, offlineHow: 'board' });
    const b = vac({ title: 'B', status: 'favorite', offline: true, offlineHow: 'board' });
    const { calls, user } = setup([a, b], [], [`${a.id}:new`]);
    await openFavourites(user);
    await user.click(await screen.findByRole('button', { name: 'Hide all (2)' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls.slice(2)).toEqual([`${a.id}:new`, `${b.id}:new`, `${b.id}:favorite`]));
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
    expect(await screen.findByRole('heading', { name: 'B' })).toBeInTheDocument();
  });

  it('a submitted offline favourite is not in the block and its card has no Hide/Keep line', async () => {
    const sent = vac({ title: 'Sent', status: 'favorite', offline: true });
    const { user } = setup([sent], [appSummary({ id: 'a1', vacancyId: sent.id, status: 'sent', submitted: { via: 'mail', at: '2026-11-02T09:00:00.000Z' } })]);
    await user.click(await screen.findByRole('tab', { name: /^Applied/ }));
    const c = card('Sent');
    expect(within(c).getByText('removed by the job board')).toBeInTheDocument();
    expect(within(c).queryByRole('button', { name: 'Keep' })).toBeNull();
    expect(screen.queryByRole('region', { name: /removed from the job site/ })).toBeNull();
  });

  it('card: Keep calls keepOffline and the line disappears; page-check text is the soft one', async () => {
    const gone = vac({ title: 'Gone', status: 'favorite', offline: true, offlineHow: 'board' });
    const guess = vac({ title: 'Guess', status: 'favorite', offline: true, offlineHow: 'page', source: 'manual', sourceId: null, addedManually: true });
    const { calls, user } = setup([gone, guess]);
    await openFavourites(user);
    expect(within(card('Guess')).getByText(/It looks like this offer has been removed from the job site/)).toBeInTheDocument();
    expect(within(card('Gone')).getByText('This offer has been removed from the job site.')).toBeInTheDocument();
    await user.click(within(card('Gone')).getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(calls).toEqual([`${gone.id}:keep`]));
    await waitFor(() => expect(within(card('Gone')).queryByText('This offer has been removed from the job site.')).toBeNull());
    expect(within(card('Gone')).getByText('removed by the job board')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Favourites removed from the job site: 1' })).toBeInTheDocument();
  });

  it('final review I3: until the applications list is there (or when it fails) no block and no Hide/Keep line', async () => {
    const { user } = setup([vac({ title: 'Gone', status: 'favorite', offline: true })], 'fail');
    await openFavourites(user);
    await screen.findByRole('heading', { name: 'Gone' });
    expect(screen.queryByRole('region', { name: /removed from the job site/ })).toBeNull();
    expect(within(card('Gone')).queryByRole('button', { name: 'Keep' })).toBeNull();
    expect(within(card('Gone')).getByText('removed by the job board')).toBeInTheDocument();
  });

  it('no block when nothing qualifies', async () => {
    const { user } = setup([vac({ title: 'Live', status: 'favorite' }), vac({ title: 'Kept', status: 'favorite', offline: true, offlineKept: true })]);
    await openFavourites(user);
    await screen.findByRole('heading', { name: 'Live' });
    expect(screen.queryByRole('region', { name: /removed from the job site/ })).toBeNull();
  });

  it('an AA favourite whose research found no contact says so beside "Find contact"', async () => {
    const v = vac({ title: 'NoContact', status: 'favorite', research: { state: 'done', startedAt: null, finishedAt: '2026-12-01T10:00:00.000Z', provider: 'claude', language: 'en', website: '', websiteByPerson: false, about: '', news: [], newsFailed: false, redFlags: [], facts: [], sources: [], error: null } });
    const { user } = setup([v]);
    await openFavourites(user);
    expect(await within(card('NoContact')).findByText('No contact was found on the company website.')).toBeInTheDocument();
  });
});
