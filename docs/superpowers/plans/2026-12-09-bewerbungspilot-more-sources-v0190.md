# BewerbungsPilot 0.19.0 «Більше вакансій 2» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Більше нових вакансій: remote з усієї Німеччини з Arbeitsagentur, підказка «стежити за фірмою» з дослідження фірми, нові системи вакансій фірм.

**Architecture:** Remote — додаткові запити AA `<посада> remote` без міста; їхні вакансії (не знайдені міським запитом) читаються в окремому бюджеті деталей і проходять текстову перевірку `isFullyRemote` до вибору 50 нових; відкинуті памʼятаються у `vacancies/remote-rejects.json`. Підказка — `parseCompanyLink` над посиланнями сторінок, які дослідження вже прочитало (`research.board`); «Ні» — `declined` у `companies.json`. Нові системи — нові значення `CompanyService` за тим самим шаблоном, що 4 наявні.

**Tech Stack:** TypeScript, Node ≥22.12, Fastify, React+Vite, vitest, Playwright (Edge). Нових бібліотек немає.

**Spec:** `docs/superpowers/specs/2026-12-09-bewerbungspilot-more-sources-design.md`

## Global Constraints

- Remote-пошук вмикається для `wishes.remote` ∈ {`hybrid`, `any`, `remote`}; для `onsite` — ні. Нового поля профілю немає.
- Бюджет читання деталей remote-вакансій: `MAX_REMOTE_DETAILS = 40` за пошук, не входить у `MAX_NEW_PER_SEARCH` (50).
- Памʼять відкинутих: ≤3000 `sourceId`, живуть 60 днів.
- Remote-запити ставляться після міських у межах `MAX_QUERIES` (30).
- Нове поле вакансії `remoteDe?: true`; поле `remote` не переписується. Схема вакансій 7 → 8 (міграція 7 нічого не змінює).
- `research.board?: CompanyBoard | null`; `companies.json` + `declined: string[]` (ключі `boardKey`, ≤200).
- Стрічки фірм: remote — і далі за полем системи; текстова перевірка лише для AA.
- Наявні картки не переоцінюються.
- Відхилення від спеку (рішення Claude): поле AA «Home Office %» до перевірки не доходить (`SourceHit.remote` = `yes` лише при 100 %), тому межа 80 % перевіряється за текстом («Homeoffice bis zu 80 %»), а `remote: yes` проходить завжди.
- Нова система вакансій береться, лише якщо є відкрита JSON/XML-стрічка і умови не забороняють її читати (мовчання = можна; пряма заборона автоматичного доступу чи потреба ключа/договору = ні). Вирішує виконавець, без зупинки (рішення Роберта). Читання HTML-сторінок систем — ні.
- Ліміти стрічок: 10 МБ, 20 с, 500 вакансій, раз на 6 год на фірму (як 0.14.0).
- Тексти — 6 мов (de, en, uk, ru, pl, ro); тест i18n має бути зеленим.
- Тести без мережі; правило 14 днів для бібліотек.

## Review Focus

1. Remote-вакансія, яку також знайшов міський запит (Дрезден + remote), — це міська картка: без перевірки тексту, без `remoteDe`. → тест у задачі 3.
2. Деталі remote-вакансії не читаються (помилка/зникла) — не памʼятається як відкинута, наступний пошук пробує знову; бюджет 40 витрачено — решта чекає наступного пошуку, теж не відкинута. → тест у задачі 3.
3. Пошкоджений або відсутній `remote-rejects.json` — пошук іде далі як з порожньою памʼяттю, файл відкладається (як інші файли). → тест у задачі 3.
4. Фірма, за якою вже стежать, або досягнуто 20 фірм — кнопки «Стежити» немає; «Стежити», коли стрічка не читається, — зрозуміла помилка, підказка лишається. → тести в задачах 5 і 7.
5. Старий `companies.json` без `declined` і старі дослідження без `board` читаються без втрат. → тест у задачі 2.

---

### Task 1: Жива перевірка нових систем вакансій (ворота)

**Files:**
- Create: `scripts/check-boards.mjs` (живий скрипт, не входить у реліз, не запускається в CI)
- Modify: журнал `.superpowers/sdd/2026-12-09-bewerbungspilot-more-sources-v0190/progress.md`

**Interfaces:**
- Produces: `NEW_SERVICES` — список систем, що пройшли (записати в журнал рядком `NEW_SERVICES: [...]`), для кожної: шаблон посилання на сторінку вакансій фірми, адреса стрічки, формат, поля (id, назва, місто, remote, текст, дата, посилання), розмір найбільшої побаченої стрічки.

- [ ] **Step 1:** Для кожного кандидата (Recruitee, SmartRecruiters, Workable, softgarden, JOIN) знайти 2–3 справжні фірми (спершу Дрезден/Саксонія) і їх публічну адресу стрічки; `node scripts/check-boards.mjs <service> <account>` читає її й друкує кількість вакансій, назви полів, розмір.
- [ ] **Step 2:** Прочитати умови використання/API кожної системи (web-fetch агент) і записати в журнал цитату-підставу.
- [ ] **Step 3:** Застосувати правило з Global Constraints; записати таблицю «система / стрічка / умови / рішення» і `NEW_SERVICES`. Якщо порожньо — задача 6 пропускається.
- [ ] **Step 4:** Commit `chore: live check of job-board feeds for 0.19.0`.

### Task 2: Типи, схема вакансій 8, `declined`

**Files:**
- Modify: `shared/types/vacancy.d.ts`, `server/src/vacancies/schema.ts`, `server/src/vacancies/companies.ts`
- Test: `server/test/vacancy-store.test.ts`, `server/test/companies.test.ts`

**Interfaces:**
- Produces: `FilterReason` + `'notFullyRemote'`; `Vacancy.remoteDe?: true`; `CompanyResearch.board?: CompanyBoardRef | null` де `interface CompanyBoardRef { service: CompanyService; account: string; host: string }` (у shared); `VACANCIES_SCHEMA_VERSION = 8`; `Companies.declined(): string[]`, `Companies.decline(key: string): void` (≤200, найстаріші випадають, зберігається атомарно разом з `companies`).

- [ ] **Step 1: Failing tests**
  - `vacancy-store`: файл зі `schemaVersion: 7` і картками без нових полів читається, записується як 8, дані ті самі; картка з `remoteDe: true` і `research.board: {service:'personio',account:'acme',host:'acme.jobs.personio.de'}` проходить `isValidVacancy`; `remoteDe: false` — ні.
  - `companies`: `companies.json` без `declined` → `declined()` = `[]`; після `decline('personio:acme:')` перезапуск `load()` повертає `['personio:acme:']`; 201-й ключ витісняє перший; повторний ключ не дублюється.
- [ ] **Step 2:** Run `npm run test -w server -- vacancy-store companies` → FAIL.
- [ ] **Step 3:** Типи; `schema.ts`: `remoteDe: { const: true }`, `board` у `RESEARCH` (nullable obj, `service` enum з `CompanyService`, `account` ≤60, `host` ≤253), `7: (doc) => doc` у міграціях; `companies.ts`: `declined` при `load`/запису.
- [ ] **Step 4:** Run → PASS; `npm run typecheck` (або `tsc -b`) чистий.
- [ ] **Step 5:** Commit `feat: vacancies schema 8 (remoteDe, research.board), declined company boards`.

### Task 3: Remote по всій Німеччині (сервер)

**Files:**
- Create: `server/src/vacancies/remote-check.ts`, `server/src/vacancies/remote-rejects.ts`
- Modify: `server/src/vacancies/sources/types.ts`, `sources/arbeitsagentur.ts` (`buildSearchUrl`), `search-job.ts` (`planQueries`, `run`, `cardFrom`), `filter.ts`, місце створення `SearchJob` (передати `remoteRejects`)
- Test: `server/test/remote-check.test.ts`, `server/test/vacancy-search.test.ts`, `server/test/vacancy-filter.test.ts`

**Interfaces:**
- Consumes: задача 2 (`remoteDe`, `'notFullyRemote'`).
- Produces: `SearchQuery.remoteDe: boolean`; `isFullyRemote(title: string, text: string, remote: RemoteKind): boolean`; `class RemoteRejects { constructor(d:{file:string; logger:Logger; now?:()=>Date}); load(): void; has(id:string): boolean; add(ids:string[]): void /* пише файл */ }`; `MAX_REMOTE_DETAILS = 40`; `SearchJobDeps.remoteRejects?: RemoteRejects`.

- [ ] **Step 1: Failing tests — `remote-check.test.ts`** (`isFullyRemote`):
  - true: `"Senior Frontend Entwickler (m/w/d) - 100% Remote"`, `"Junior Dart/ Flutter Entwickler (m/w/d) – full remote"`, `"SAP UI5/ Fiori Entwickler (m/w/d) | bis zu 100% Remote/ Hybrid"`, текст `"Sie arbeiten vollständig remote"`, `"ortsunabhängig"`, `"deutschlandweit remote"`, `"remote-first"`, `"Homeoffice bis zu 80 %"`, `"90% Home Office"`; `remote: 'yes'` з будь-яким текстом.
  - false: `"IT-Administrator (m/w/d) - hybrides Arbeiten (Remote & Präsenz)"`, `"ERP Softwareentwickler (m/w/d) - Homeoffice / Remote möglich"`, `"2 Tage Homeoffice"`, `"Homeoffice bis zu 50 %"`, `"kein Remote"`, порожній текст з `remote: 'partial'`.
- [ ] **Step 2: Failing tests — `vacancy-search.test.ts`** (фальшиве джерело, `pauseMs: 0`):
  - `planQueries` з `remote:'hybrid'`, 2 посади, 1 місто → 4 запити: спершу 2 міські, потім 2 з `remoteDe:true, location:null, radiusKm:null`; `onsite` → 2; `remote:'remote'` → лише 2 remote.
  - `buildSearchUrl` для `remoteDe` → `was=<посада> remote`, без `wo`/`umkreis`.
  - Пошук: remote-хіт з текстом «100% Remote» → картка з `remoteDe: true`, `remote` як дало джерело; hybrid-текст → картки немає, `filteredOut.notFullyRemote = 1`, `remoteRejects.has(id)`; той самий хіт, повернений і міським запитом, → звичайна картка без `remoteDe`, без перевірки.
  - Наступний пошук з відкинутим id → `details` для нього не викликається, рахується як `notFullyRemote`.
  - 45 remote-хітів → `details` викликається для 40; 5 решти не в `remoteRejects`.
  - `details` кидає помилку для remote-хіта → не в `remoteRejects`, `warnings` містить `someQueriesFailed`.
  - Пройдені remote-вакансії й міські разом не перевищують `maxNew`; посада чергується (`takeFairly`) як раніше.
  - Пошкоджений `remote-rejects.json` → пошук `done`, файл відкладено (`*.corrupt-*`), лог `remote_rejects_corrupt`.
  - Запис у `remote-rejects.json` старший за 60 днів не діє; понад 3000 — найстаріші випадають.
- [ ] **Step 3: Failing test — `vacancy-filter.test.ts`:** хіт з `remoteDe`-запиту при `wishes.remote:'remote'` і `h.remote:'unknown'` не відкидається як `notRemote`; хіт стрічки фірми — як раніше.
- [ ] **Step 4:** Run `npm run test -w server -- remote-check vacancy-search vacancy-filter` → FAIL.
- [ ] **Step 5: Implement.** `planQueries`: remote-запит на посаду, коли `remote !== 'onsite'`; при `remote === 'remote'` — лише remote-запити. `run`: множина `remoteOnly` = id, вперше знайдені remote-запитом і не повернені жодним міським; `filterHits(..., { remoteOnly })` пропускає `notRemote` для них; після фільтра `remoteOnly`-хіти, що не в `remoteRejects`, читаються (до 40, пауза як для деталей) — `isFullyRemote(title, text, remote)` → пройдені стають у `takeFairly` разом із рештою (їхній текст уже є — у кроці 3 повторно не читати), відкинуті → `remoteRejects.add`, `filteredOut.notFullyRemote++`. Фаза стану під час цього — `details`. `cardFrom` ставить `remoteDe: true` для пройдених remote-only.
- [ ] **Step 6:** Run → PASS; `npm run test -w server` повністю зелений.
- [ ] **Step 7:** Commit `feat: search remote offers across Germany with a full-remote text check`.

### Task 4: Дослідження фірми знаходить її сторінку вакансій

**Files:**
- Modify: `server/src/research/collect.ts` (`Collected.board`), `server/src/research/task.ts` (`toResearch`), `server/src/research/job.ts`
- Test: `server/test/research-collect.test.ts`, `server/test/research-job.test.ts`

**Interfaces:**
- Consumes: `parseCompanyLink` з `sources/company-feeds.ts` (після задачі 6 — з новими системами автоматично).
- Produces: `Collected.board: CompanyBoardRef | null`; `research.board` записується в кожному завершеному дослідженні (і `contact`, і `full`).

- [ ] **Step 1: Failing tests:** прочитані сторінки з посиланням `https://acme.jobs.personio.de/job/123` → `board = {service:'personio', account:'acme', host:'acme.jobs.personio.de'}`; сторінка, куди переадресовано (`read.url`) — `job-boards.greenhouse.io/acme` → greenhouse; посилань на системи немає → `null`; перше знайдене за порядком сторінок перемагає; `research-job`: картка після дослідження має `research.board`.
- [ ] **Step 2:** Run `npm run test -w server -- research-collect research-job` → FAIL.
- [ ] **Step 3:** Implement: обійти `pages` (url сторінки, потім її `links`) через `parseCompanyLink`; жодних нових читань.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: company research notes the company's job board`.

### Task 5: Підказки фірм — API

**Files:**
- Modify: `server/src/vacancies/companies.ts`, `server/src/vacancies/routes.ts`, `shared/types/vacancy.d.ts`
- Test: `server/test/companies.test.ts`, `server/test/research-routes.test.ts` або новий `server/test/company-suggestions-api.test.ts`

**Interfaces:**
- Consumes: `research.board` (задача 4), `declined`/`decline` (задача 2).
- Produces: `interface CompanySuggestion { key: string; service: CompanyService; account: string; host: string; name: string; url: string /* boardUrl */; vacancyIds: string[] }`; `Companies.suggestions(vacancies: Vacancy[]): CompanySuggestion[]` (з не прихованих карток з `research.board`, без тих, за ким стежать, і без `declined`; назва — `company` першої картки; одна пропозиція на ключ); `GET /api/companies` → `{ companies, suggestions, limitReached: boolean }`; `POST /api/companies/suggestions/decline` body `{ key }` → той самий вигляд; «Стежити» = наявний `POST /api/companies` з `url = suggestion.url`, `name`.

- [ ] **Step 1: Failing tests:** дві картки однієї фірми → одна пропозиція з обома `vacancyIds`; фірма вже в стеженні → немає; після `decline` → немає і після перезапуску; прихована картка не дає пропозиції; 20 фірм → `limitReached: true`, пропозиції лишаються; `decline` з невідомим ключем → 400 `BAD_REQUEST`; `POST /api/companies` за адресою пропозиції, коли стрічка не читається → наявна помилка, пропозиція лишається в наступному `GET`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; повний `npm run test -w server` зелений.
- [ ] **Step 5:** Commit `feat: suggest following a company's job board`.

### Task 6: Нові системи вакансій (лише `NEW_SERVICES` із задачі 1)

**Files:**
- Modify: `shared/types/vacancy.d.ts` (`CompanyService`), `server/src/vacancies/sources/company-feeds.ts` (`COMPANY_SERVICES`, `parseCompanyLink`, `boardUrl`, `feedUrl`, розбір у `readFeed`), `server/src/vacancies/schema.ts` (enum служб, якщо є)
- Create: `e2e/fixtures/company-board/<service>.json` (або `.xml`) — знімок справжньої стрічки з задачі 1, без особистих даних
- Test: `server/test/companies.test.ts` (або наявний тест стрічок)

**Interfaces:**
- Consumes: таблиця задачі 1.
- Produces: нові значення `CompanyService`; `parseCompanyLink` розпізнає їхні посилання → автоматично працюють «Фірми, за якими я стежу», задача 4 і 5.

- [ ] **Step 1: Failing tests** для кожної нової системи: `parseCompanyLink(<справжнє посилання>)` → `{service, account, host}`; чуже/кривe посилання → `null`; `feedUrl`/`boardUrl` — точні адреси з задачі 1; `readFeed` на знімку → правильні `title`, `locations`, `remote` (з поля системи), `text` непорожній, `url` https, `sourceId` = `boardKey + id`; стрічка >10 МБ / не той формат → та сама помилка, що в наявних систем.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement за шаблоном наявних чотирьох.
- [ ] **Step 4:** Run → PASS; `npm run test -w server` зелений.
- [ ] **Step 5:** Commit `feat: read <services> company job boards`.

### Task 7: Веб — позначка remote, причина фільтра, підказки

**Files:**
- Modify: `web/src/vacancies/VacancyCard.tsx`, `web/src/vacancies/SearchProgress.tsx`, `web/src/vacancies/CompanyBlock.tsx`, `web/src/vacancies/CompaniesBlock.tsx`, API-клієнт веба, `web/src/locales/{de,en,uk,ru,pl,ro}.json`
- Test: `web/src/vacancies/CompanyBlock.test.tsx`, `CompaniesBlock.test.tsx`, `SearchProgress.test.tsx`, `VacancyList.test.tsx`

**Interfaces:**
- Consumes: `remoteDe`, `'notFullyRemote'`, `GET /api/companies` (`suggestions`, `limitReached`), `POST /api/companies/suggestions/decline`, `POST /api/companies`.
- Produces: тексти `vacancies.remoteDe` («Remote · Deutschland»), `search.filtered.notFullyRemote` («не повністю remote»), `companies.suggest` («Ця фірма публікує вакансії на {{service}} — стежити?»), `companies.follow`, `companies.decline`, `companies.suggestions`, `companies.limitReached`.

- [ ] **Step 1: Failing tests:** картка з `remoteDe` показує «Remote · Deutschland» поруч із містом; `SearchProgress` показує кількість `notFullyRemote`; `CompanyBlock` з `research.board`, що є в `suggestions`, показує рядок і кнопки; «Стежити» викликає `POST /api/companies` з адресою й назвою пропозиції і рядок зникає; помилка → текст помилки, рядок лишається; «Ні» → `decline` і рядок зникає; `limitReached` → замість кнопок «Досягнуто 20 фірм»; `CompaniesBlock` показує список «Пропозиції» з тими ж кнопками.
- [ ] **Step 2:** Run `npm run test -w web -- CompanyBlock CompaniesBlock SearchProgress VacancyList` → FAIL.
- [ ] **Step 3:** Implement; тексти 6 мовами (uk — на «ти»/як наявні тексти розділу).
- [ ] **Step 4:** Run → PASS; `npm run test -w web`, lint, перевірка i18n — зелені.
- [ ] **Step 5:** Вигляд у демо-копії на тимчасових даних (світла/темна, 1280/390 px, Playwright + Edge).
- [ ] **Step 6:** Commit `feat(web): remote across Germany label, follow-company suggestions`.

### Task 8: e2e, документи, версія 0.19.0

**Files:**
- Modify: `e2e/app.spec.ts`, тестове джерело AA у тестовому режимі (дає remote-хіт з «100% Remote» і hybrid-хіт), `docs/privacy.html` (нові системи — назви й адреси стрічок, дата), `README.md`, `CHANGELOG.md`, `package.json` версії (усі), `release/version.json` за `bp-release`
- Test: `e2e/app.spec.ts`

- [ ] **Step 1: e2e:** пошук у тестовому режимі → картка «Remote · Deutschland», hybrid відсіяно; дослідження фірми з тестовою сторінкою, що посилається на тестову стрічку, → рядок «стежити?» → «Стежити» → фірма в списку.
- [ ] **Step 2:** Run `npm run e2e` → PASS (2 прогони).
- [ ] **Step 3:** Документи й версія 0.19.0.
- [ ] **Step 4:** Повна перевірка: `npm run lint`, типи, i18n, `npm test`, `npm run e2e`, `npm audit --omit=dev` = 0.
- [ ] **Step 5:** Жива перевірка на тимчасовій копії даних (порт 4281, `BP_DATA_DIR`): пошук із профілем Роберта знаходить remote-вакансії; дослідження справжньої фірми з Personio дає підказку.
- [ ] **Step 6:** Commit `chore: 0.19.0`.

Після задач — фінальне ревʼю (opus) → `bp-release` (зупинки на «так» Роберта).
