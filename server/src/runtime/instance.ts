import { execFileSync } from 'node:child_process';
import { readJson } from '../data/atomic.js';

/** `key`: this launch's key (see launch-key.ts); missing in files written before 0.8.3. */
export interface ServerInfo { port: number; pid: number; startedAt: string; key?: string }

export interface RunningInstance { port: number; key: string }

export function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Image name of a running process ("node.exe"), or null when it can't be read (not Windows, tasklist failed). */
export function processImageName(pid: number): string | null {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    // `"node.exe","1234",...`; with no match a localized "INFO: …" line, which is no CSV.
    const m = /^"([^"]+)","(\d+)"/m.exec(out);
    return m && Number(m[2]) === pid ? m[1]! : null;
  } catch {
    return null;
  }
}

/**
 * Is `pid` still one of our servers? A pid from server.lock / server.json may belong to a different program by now:
 * after a restart Windows reuses pids (0.18.3: the lock pointed at ShellHost.exe and the app waited for itself
 * forever). Only a node process counts; if the name can't be read, a live pid counts, as before.
 */
export function isAppProcess(pid: number, imageName: (pid: number) => string | null = processImageName): boolean {
  if (!isAlive(pid)) return false;
  const name = imageName(pid);
  return name === null || name.toLowerCase() === 'node.exe' || name.toLowerCase() === 'node';
}

// A second double-click on the shortcut must reuse the running server, not start another one.
export async function findRunningInstance(serverJsonFile: string): Promise<RunningInstance | null> {
  let info: ServerInfo | null;
  try { info = readJson<ServerInfo>(serverJsonFile); } catch { return null; }
  if (!info || typeof info.port !== 'number' || typeof info.pid !== 'number' || !isAlive(info.pid)) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { app?: string };
    // A server from before 0.8.3 wrote no key (key ''): the caller then opens plain /.
    return res.ok && body.app === 'bewerbungs-pilot' ? { port: info.port, key: typeof info.key === 'string' ? info.key : '' } : null;
  } catch {
    return null;
  }
}

/** The loser of the start-up race waits here for the winner's server.json, then opens the browser to it. */
export async function waitForRunningInstance(serverJsonFile: string, timeoutMs: number, intervalMs = 250): Promise<RunningInstance | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await findRunningInstance(serverJsonFile);
    if (found !== null) return found;
    if (Date.now() + intervalMs > deadline) return null;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
