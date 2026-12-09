import { describe, expect, it, vi } from 'vitest';
import type { CompanyBoardRef } from '@bp/shared';
import type { SourceDetails } from '../src/vacancies/sources/types.js';
import { AppError } from '../src/errors.js';
import { blankResearch } from '../src/research/job.js';
import { MAX_COMPANIES } from '../src/vacancies/companies.js';
import { H, makeApp } from './helpers/app.js';
import { scoringClaude, vacancy } from './helpers/vacancies.js';

// Every company below is made up.
const PERSONIO: CompanyBoardRef = { service: 'personio', account: 'acme', host: 'acme.jobs.personio.de' };

async function setup(read: () => SourceDetails[] | Promise<SourceDetails[]> = () => []) {
  const ctx = await makeApp({ provider: scoringClaude(), readFeed: vi.fn(async () => read()) });
  const card = (id: string, board: CompanyBoardRef | null, over: Parameters<typeof vacancy>[0] = {}) =>
    ctx.vacancyStore.add(vacancy({ id, company: 'Acme GmbH', research: { ...blankResearch(), state: 'done', board }, ...over }), 'Text');
  const list = async () => (await ctx.app.inject({ method: 'GET', url: '/api/companies', headers: H })).json();
  const decline = (key: string) => ctx.app.inject({ method: 'POST', url: '/api/companies/suggestions/decline', headers: H, payload: { key } });
  const follow = (url: string, name: string) => ctx.app.inject({ method: 'POST', url: '/api/companies', headers: H, payload: { url, name } });
  return { ctx, card, list, decline, follow };
}

describe('follow-company suggestions (0.19.0)', () => {
  it('two cards of one company → one suggestion with both cards', async () => {
    const { card, list } = await setup();
    card('a', PERSONIO); card('b', PERSONIO); card('c', null);
    const view = await list();
    expect(view.limitReached).toBe(false);
    expect(view.suggestions).toEqual([{
      key: 'personio:acme:', service: 'personio', account: 'acme', host: 'acme.jobs.personio.de', name: 'Acme GmbH',
      url: 'https://acme.jobs.personio.de/', vacancyIds: ['a', 'b'],
    }]);
  });

  it('a hidden card gives none; an already followed board gives none', async () => {
    const { card, list, follow } = await setup();
    card('h', PERSONIO, { status: 'hidden', hiddenAt: '2026-12-09T08:00:00.000Z' });
    expect((await list()).suggestions).toEqual([]);
    card('a', PERSONIO);
    expect((await follow('https://acme.jobs.personio.de/', 'Acme GmbH')).statusCode).toBe(200);
    expect((await list()).suggestions).toEqual([]);
  });

  it('"No" removes it for good, also after a restart; an unknown key is refused', async () => {
    const { ctx, card, list, decline } = await setup();
    card('a', PERSONIO);
    const res = await decline('personio:acme:');
    expect(res.statusCode).toBe(200);
    expect(res.json().suggestions).toEqual([]);
    ctx.companies.load();
    expect((await list()).suggestions).toEqual([]);
    expect((await decline('lever:other:')).json().error).toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('20 companies followed → limitReached, the suggestion stays', async () => {
    const { ctx, card, list } = await setup();
    for (let i = 0; i < MAX_COMPANIES; i++) await ctx.companies.add(`https://jobs.lever.co/c${i}`, 'C', new AbortController().signal);
    card('a', PERSONIO);
    const view = await list();
    expect(view.limitReached).toBe(true);
    expect(view.suggestions).toHaveLength(1);
  });

  it('following fails when the board cannot be read; the suggestion stays', async () => {
    const { card, list, follow } = await setup(() => { throw new AppError('SOURCE_UNAVAILABLE', 'personio: status', 'companyRead'); });
    card('a', PERSONIO);
    expect((await follow('https://acme.jobs.personio.de/', 'Acme GmbH')).json().error).toMatchObject({ reason: 'companyRead' });
    expect((await list()).suggestions).toHaveLength(1);
  });
});
