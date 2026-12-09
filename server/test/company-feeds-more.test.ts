import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { boardUrl, feedUrl, parseCompanyLink, parseFeed, readFeed, SR_MAX_DETAILS, type CompanyBoard } from '../src/vacancies/sources/company-feeds.js';

// 0.19.0: SmartRecruiters and Workable (task 1 of the plan). Every company below is made up.
const SR = parseCompanyLink('https://jobs.smartrecruiters.com/AcmeGmbH/744000166201160-webentwickler-m-w-d') as CompanyBoard;
const WK = parseCompanyLink('https://apply.workable.com/acme/j/81B46579FE/') as CompanyBoard;

describe('SmartRecruiters and Workable links', () => {
  it('recognises offer and board links and builds only fixed addresses', () => {
    expect(SR).toEqual({ service: 'smartrecruiters', account: 'AcmeGmbH', host: '' });
    expect(parseCompanyLink('https://careers.smartrecruiters.com/AcmeGmbH')).toEqual(SR);
    expect(WK).toEqual({ service: 'workable', account: 'acme', host: '' });
    expect(boardUrl(SR)).toBe('https://careers.smartrecruiters.com/AcmeGmbH');
    expect(boardUrl(WK)).toBe('https://apply.workable.com/acme/');
    expect(feedUrl(SR)).toBe('https://api.smartrecruiters.com/v1/companies/AcmeGmbH/postings?limit=100');
    expect(feedUrl(WK)).toBe('https://www.workable.com/api/accounts/acme?details=true');
    for (const b of [SR, WK]) expect(parseCompanyLink(boardUrl(b))).toEqual(b);
  });
  it.each(['https://apply.workable.com/j/81B46579FE', 'https://apply.workable.com/api/v1/widget/accounts/acme', 'https://apply.workable.com/',
    'https://jobs.smartrecruiters.com/', 'http://jobs.smartrecruiters.com/AcmeGmbH', 'https://jobs.smartrecruiters.com.evil.example/AcmeGmbH'])('refuses %s', (link) => {
    expect(parseCompanyLink(link)).toBeNull();
  });
});

describe('Workable feed', () => {
  it('text, remote, place, kind, date, link; another form is an error', () => {
    const body = JSON.stringify({ name: 'Acme', jobs: [
      { title: 'Frontend Entwickler (m/w/d)', shortcode: '81B46579FE', employment_type: 'Full-time', telecommuting: true, url: 'https://apply.workable.com/j/81B46579FE',
        published_on: '2026-11-29', city: 'Dresden', country: 'Germany', locations: [{ city: 'Leipzig', country: 'Germany' }], description: '<p>React &amp; TypeScript</p>' },
      { title: 'Ohne Code' }] });
    expect(parseFeed(WK, 'Acme GmbH', body)).toEqual([{
      sourceId: 'workable:acme:81B46579FE', title: 'Frontend Entwickler (m/w/d)', company: 'Acme GmbH', locations: ['Dresden', 'Leipzig'], remote: 'yes',
      employment: ['fulltime'], salaryText: '', publishedAt: '2026-11-29', url: 'https://apply.workable.com/j/81B46579FE', partnerUrl: '', text: 'React & TypeScript',
    }]);
    for (const bad of ['<html></html>', '{"jobs":1}', 'null']) expect(parseFeed(WK, 'A', bad)).toBeNull();
  });
});

describe('SmartRecruiters over the network', () => {
  async function serve(handler: http.RequestListener) {
    const s = http.createServer(handler);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => { s.closeAllConnections(); s.close(); } };
  }
  const local = { check: async () => ({ ok: true as const }), isPublic: () => true };
  const never = new AbortController().signal;
  const posting = (id: string, name: string) => ({ id, name, releasedDate: '2026-12-01T10:00:00.000Z', location: { city: 'Dresden', remote: false, hybrid: true }, typeOfEmployment: { label: 'Full-time' } });

  it('the list has no text: only wanted offers get their text read, at most SR_MAX_DETAILS; every listed offer comes back, one without a read text has text ""', async () => {
    const asked: string[] = [];
    const list = [posting('1', 'Webentwickler (m/w/d)'), posting('2', 'Buchhalter (m/w/d)'), posting('3', 'Webentwickler Senior')];
    for (let i = 0; i < SR_MAX_DETAILS + 3; i++) list.push(posting(`9${i}`, `Webentwickler ${i}`));
    const s = await serve((req, res) => {
      asked.push(req.url ?? '');
      if (req.url === '/feeds/smartrecruiters/AcmeGmbH') { res.end(JSON.stringify({ totalFound: list.length, content: list })); return; }
      const m = /^\/feeds\/smartrecruiters\/AcmeGmbH\/(\w+)$/.exec(req.url ?? '');
      if (m && m[1] !== '3') {
        res.end(JSON.stringify({ id: m[1], postingUrl: `https://jobs.smartrecruiters.com/AcmeGmbH/${m[1]}-x`,
          jobAd: { sections: { jobDescription: { title: 'Aufgaben', text: '<p>React bauen</p>' }, qualifications: { title: 'Profil', text: '<ul><li>TypeScript</li></ul>' } } } }));
        return;
      }
      res.writeHead(404); res.end();
    });
    try {
      const offers = await readFeed(SR, 'Acme GmbH', never, { ...local, testBase: s.base }, (o) => /webentwickler/i.test(o.title));
      expect(asked.filter((u) => u.endsWith('/2'))).toEqual([]);
      expect(asked.length - 1).toBe(SR_MAX_DETAILS);
      expect(offers).toHaveLength(list.length);
      expect(offers.find((o) => o.sourceId === 'smartrecruiters:acmegmbh:3')?.text).toBe('');
      expect(offers.find((o) => o.sourceId === 'smartrecruiters:acmegmbh:2')?.text).toBe('');
      expect(offers.filter((o) => o.text)).toHaveLength(SR_MAX_DETAILS - 1);
      expect(offers[0]).toEqual({
        sourceId: 'smartrecruiters:acmegmbh:1', title: 'Webentwickler (m/w/d)', company: 'Acme GmbH', locations: ['Dresden'], remote: 'partial',
        employment: ['fulltime'], salaryText: '', publishedAt: '2026-12-01', url: 'https://jobs.smartrecruiters.com/AcmeGmbH/1-x', partnerUrl: '',
        text: 'Aufgaben\nReact bauen\n\nProfil\n- TypeScript',
      });
      // Without a wish (following a company): only the list is read.
      asked.length = 0;
      expect((await readFeed(SR, 'Acme GmbH', never, { ...local, testBase: s.base })).every((o) => o.text === '')).toBe(true);
      expect(asked).toEqual(['/feeds/smartrecruiters/AcmeGmbH']);
    } finally { s.close(); }
  });
});

describe('following a SmartRecruiters company (0.19.0)', () => {
  it('following keeps nothing in memory; the search passes what it wants to the reader', async () => {
    const { Companies } = await import('../src/vacancies/companies.js');
    const { nullLogger } = await import('../src/log.js');
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const calls: Array<boolean> = [];
    const c = new Companies({
      file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bp sr-')), 'c.json'), logger: nullLogger,
      read: async (_b, _n, _s, _f, wanted) => { calls.push(wanted !== undefined); return []; },
    });
    const s = new AbortController().signal;
    await c.add('https://careers.smartrecruiters.com/AcmeGmbH', 'Acme GmbH', s);
    await c.readAll(s, () => true);
    expect(calls).toEqual([false, true]);
  });
});
