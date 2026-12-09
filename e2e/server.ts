import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const START_TIMEOUT_MS = 30_000;

/** Everything the spec needs to reach the copy of the app started for the run. */
export interface E2eEnv { url: string; port: number; key: string; dataDir: string; backupDir: string; cloudLog: string; testPages: string }

export interface Running extends E2eEnv {
  stop(): Promise<void>;
  /** Stops the server, runs `whileStopped` (a change to the files on disk), and starts it again on the same data. */
  restart(whileStopped?: () => void): Promise<void>;
}

/**
 * Starts the built app on its own temporary data and backup folders, with scripted AI, mail written to files
 * and the update check pointed at a local copy of `version-newer.json`. Never touches the installed app:
 * a different data folder means a different server.json, and the server picks a free port itself.
 */
export interface StartOptions {
  /** The real AI helper chosen on this PC instead of the scripted one (presentation recordings). */
  realAi?: boolean;
  /** false: the update feed announces the running version, so no update bar shows. */
  updateFeed?: boolean;
}

export async function startApp(opts: StartOptions = {}): Promise<Running> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-e2e-'));
  const dataDir = path.join(base, 'data');
  const backupDir = path.join(base, 'backups');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  const feed = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'version-newer.json'), 'utf8')) as { latest: string; url: string };
  if (opts.updateFeed === false) {
    const current = (JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
    feed.latest = current;
    feed.url = `https://github.com/RobiKovach/bewerbungs-pilot/releases/tag/v${current}`;
  }
  const versionServer = await serveJson(Buffer.from(JSON.stringify(feed)));
  const versionUrl = `http://127.0.0.1:${(versionServer.address() as { port: number }).port}/version.json`;

  // Our cloud service and the release download, both faked on this machine. The cloud writes what it receives to a
  // file the spec reads; the "release" is bytes that cannot match the checksum announced in version-newer.json.
  const cloudLog = path.join(base, 'cloud-requests.jsonl');
  const cloudServer = await serveCloud(cloudLog);
  const cloudUrl = `http://127.0.0.1:${(cloudServer.address() as { port: number }).port}`;
  const releaseServer = await serveBytes(Buffer.from('this is not a release zip'));
  const releaseUrl = `http://127.0.0.1:${(releaseServer.address() as { port: number }).port}/BewerbungsPilot-v99.0.0.zip`;
  // A company site for the research (0.13.0): in test mode the app reads links only from this server (test-pages.ts).
  const pagesServer = await servePages(path.join(FIXTURES, 'company-board'));
  const pagesPort = (pagesServer.address() as { port: number }).port;

  const launch = () => spawn(process.execPath, [path.join(ROOT, 'server', 'dist', 'index.js'), ...(opts.realAi ? [] : ['--fake-llm']), '--fake-mail', '--no-open'], {
    cwd: ROOT,
    env: { ...process.env, BP_DATA_DIR: dataDir, BP_BACKUP_DIR: backupDir, BP_UPDATE_URL: versionUrl, BP_CLOUD_URL: cloudUrl, BP_DEV_UPDATE_SOURCE: releaseUrl, BP_TEST_PAGES_PORT: String(pagesPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output: string[] = [];
  const watch = (c: ReturnType<typeof launch>) => {
    c.stdout?.on('data', (b: Buffer) => output.push(b.toString()));
    c.stderr?.on('data', (b: Buffer) => output.push(b.toString()));
    return c;
  };
  let child = watch(launch());

  const info = await waitForServerFile(path.join(dataDir, 'server.json'), child, output);
  const env: E2eEnv = { url: `http://127.0.0.1:${info.port}`, port: info.port, key: info.key, dataDir, backupDir, cloudLog, testPages: `http://127.0.0.1:${pagesPort}` };

  const running: Running = {
    ...env,
    async restart(whileStopped) {
      await shutdown({ ...env, url: running.url, key: running.key }, child);
      fs.rmSync(path.join(dataDir, 'server.json'), { force: true });
      whileStopped?.();
      child = watch(launch());
      const again = await waitForServerFile(path.join(dataDir, 'server.json'), child, output);
      Object.assign(running, { url: `http://127.0.0.1:${again.port}`, port: again.port, key: again.key });
    },
    async stop() {
      await shutdown({ ...env, url: running.url, key: running.key }, child);
      for (const srv of [versionServer, cloudServer, releaseServer, pagesServer]) await new Promise<void>((resolve) => srv.close(() => resolve()));
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
  return running;
}

function serveJson(body: Buffer): Promise<http.Server> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** The fixture company site: a vacancy page and its Impressum; anything else is 404. */
function servePages(dir: string): Promise<http.Server> {
  const routes: Record<string, string> = { '/jobs/webentwickler': 'job.html', '/impressum': 'impressum.html' };
  // An offer that is taken down right after it was added (0.16.0): served once, then 404.
  let goneServed = false;
  const server = http.createServer((req, res) => {
    if ((req.url ?? '').split('?')[0] === '/jobs/bald-weg') {
      if (goneServed) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
      goneServed = true;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(dir, 'job.html')));
      return;
    }
    // A followed company's Lever board (0.14.0): one offer that fits the wishes, one that does not.
    if ((req.url ?? '').split('?')[0] === '/feeds/lever/beispielwerk') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(leverBoard()));
      return;
    }
    // The same company's Workable board (0.19.0), linked from its vacancy page: the research suggests following it.
    if ((req.url ?? '').split('?')[0] === '/feeds/workable/beispielwerk') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ name: 'Beispielwerk', jobs: [{ title: 'Projektmanager (m/w/d)', shortcode: 'E2EPM1', employment_type: 'Full-time', published_on: new Date().toISOString().slice(0, 10), city: 'Dresden', url: 'https://apply.workable.com/j/E2EPM1', description: '<p>Projekte leiten.</p>' }] }));
      return;
    }
    const file = routes[(req.url ?? '').split('?')[0]];
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(dir, file)));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Lever's answer shape (`/v0/postings/<site>?mode=json`), published now so the "published within" filter keeps it. */
function leverBoard(): unknown[] {
  const text = 'Wir entwickeln unsere eigene Webplattform weiter und suchen Verstärkung für das Frontend-Team. '.repeat(6);
  const offer = (id: string, title: string, workplaceType: string) => ({
    id, text: title, createdAt: Date.now(), workplaceType, hostedUrl: `https://jobs.lever.co/beispielwerk/${id}`,
    categories: { location: 'Dresden', allLocations: ['Dresden'], commitment: 'Vollzeit' },
    descriptionPlain: text, lists: [], additionalPlain: '',
  });
  return [offer('e2e-web-1', 'Web Developer (m/w/d)', 'remote'), offer('e2e-acc-2', 'Buchhalter (m/w/d)', 'onsite')];
}

function serveBytes(body: Buffer): Promise<http.Server> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/zip' });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Answers like the cloud service (204) and appends every request as one JSON line: { method, url, body }. */
function serveCloud(logFile: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      fs.appendFileSync(logFile, JSON.stringify({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString('utf8') }) + '\n');
      res.writeHead(204);
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function waitForServerFile(file: string, child: ChildProcess, output: string[]): Promise<{ port: number; key: string }> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`app exited with ${child.exitCode}:\n${output.join('')}`);
    try {
      const info = JSON.parse(fs.readFileSync(file, 'utf8')) as { port?: unknown; key?: unknown };
      if (typeof info.port === 'number' && typeof info.key === 'string') return { port: info.port, key: info.key };
    } catch { /* not written yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`app did not start within ${START_TIMEOUT_MS} ms:\n${output.join('')}`);
}

/** The app's own quit route (the one the "Quit" button uses); killed only if it does not exit in time. */
async function shutdown(env: E2eEnv, child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  try {
    await fetch(`${env.url}/api/shutdown`, { method: 'POST', headers: { 'x-bp-key': env.key, 'x-bp-client': '1' } });
  } catch { /* already gone */ }
  const timer = setTimeout(() => child.kill(), 10_000);
  await exited;
  clearTimeout(timer);
}
