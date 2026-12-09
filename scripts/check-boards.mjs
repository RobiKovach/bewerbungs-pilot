#!/usr/bin/env node
// Live check (0.19.0, task 1): does a job-board service offer an open feed for one company?
// Usage: node scripts/check-boards.mjs <service> <account>
// Not part of the release and never run in CI. Only the company's account name leaves the PC.
const [service, account] = process.argv.slice(2);
if (!service || !account) {
  console.error('usage: node scripts/check-boards.mjs <recruitee|smartrecruiters|workable|softgarden|join> <account>');
  process.exit(2);
}
const a = encodeURIComponent(account);
const URLS = {
  recruitee: [`https://${a}.recruitee.com/api/offers/`],
  smartrecruiters: [`https://api.smartrecruiters.com/v1/companies/${a}/postings?limit=100`],
  workable: [`https://apply.workable.com/api/v1/widget/accounts/${a}?details=true`],
  softgarden: [`https://${a}.softgarden.io/de/vacancies`, `https://${a}.softgarden.io/api/rest/v3/frontend/jobslist`],
  join: [`https://join.com/api/public/companies/${a}/jobs`, `https://join.com/companies/${a}`],
};
const list = URLS[service];
if (!list) { console.error(`unknown service ${service}`); process.exit(2); }

const fieldsOf = (x, depth = 0) => (x && typeof x === 'object' && !Array.isArray(x) && depth < 2
  ? Object.entries(x).map(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? `${k}{${fieldsOf(v, depth + 1).join(',')}}` : k))
  : []);
const firstArray = (j) => {
  if (Array.isArray(j)) return j;
  for (const v of Object.values(j ?? {})) if (Array.isArray(v) && v.length && typeof v[0] === 'object') return v;
  return null;
};

for (const url of list) {
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json, application/xml;q=0.9, */*;q=0.5' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    const body = await res.text();
    const type = res.headers.get('content-type') ?? '';
    console.log(`\n${url}\n  status ${res.status}  type ${type}  bytes ${body.length}  final ${res.url}`);
    if (/json/.test(type)) {
      const j = JSON.parse(body);
      const arr = firstArray(j);
      console.log(`  top keys: ${Object.keys(j).join(', ')}`);
      if (arr) {
        console.log(`  offers: ${arr.length}`);
        console.log(`  fields: ${fieldsOf(arr[0]).join(', ')}`);
        console.log(`  sample: ${JSON.stringify(arr[0]).slice(0, 400)}`);
      }
    } else {
      console.log(`  head: ${body.slice(0, 300).replace(/\s+/g, ' ')}`);
    }
  } catch (err) {
    console.log(`\n${url}\n  failed: ${err.message}`);
  }
}
