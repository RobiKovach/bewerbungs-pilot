import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Running } from '../server';
import de from '../../web/src/locales/de.json' with { type: 'json' };

// Recording kit for the presentation video (spec 2026-12-03): one browser context per scene, each recorded to its own
// MP4. Never the installed app, never real data: scenes run on startApp's temporary copy.

const root = process.env.BP_MEDIA_OUT ?? 'C:\\Users\\dd-00-kovrob1\\Downloads\\BewerbungsPilot-Praesentation';
export const OUT = {
  root,
  video: path.join(root, '01-Aufnahmen'),
  shots: path.join(root, '02-Screenshots'),
  info: path.join(root, '03-Infos'),
};

/** A German UI text by its key, so the scripts and the app never disagree. */
export const t = (key: string, vars: Record<string, string | number> = {}): string => {
  const raw = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], de);
  if (typeof raw !== 'string') throw new Error(`no German text for ${key}`);
  return raw.replace(/\{\{(\w+)\}\}/g, (_m, v: string) => String(vars[v] ?? ''));
};

/** What stands on screen instead of this machine's temporary folders. */
export const NEUTRAL_PATH = 'C:\\Users\\Max\\Documents\\BewerbungsPilot\\Backups';

/**
 * Runs in every page before the app: a mouse pointer and a click ring drawn on top (styled through element.style, as
 * the app's CSP blocks <style> tags), and a watcher that keeps machine paths and scripted-AI notes off the screen.
 */
function overlay({ neutral, hide }: { neutral: string; hide: string[] }): void {
  const PATH = /[A-Za-z]:\\Users\\[^\\\s"]+\\[^\s"]*/g;
  const fixText = (s: string) => s.replace(PATH, neutral).replace(/\s*\(fake AI answer\)/g, '')
    // The test company site runs on this PC; on screen it reads as the invented company's address.
    .replace(/127\.0\.0\.1(:\d+)?/g, 'beispielwerk.example');
  const scrub = (node: Node) => {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const v = n.nodeValue ?? '';
      // Only when it really changes: the neutral path itself contains \Users\, and every write is a new mutation
      // (2026-12-08: an unconditional write looped forever on the settings page and froze the recording).
      if (/\\Users\\|fake AI answer|127\.0\.0\.1/.test(v)) { const f = fixText(v); if (f !== v) n.nodeValue = f; }
      // Test-mode notes (the job agency is never asked there): their whole card goes.
      if (hide.some((h) => v.includes(h))) {
        const box = (n.parentElement?.closest('.card, .notice, [role=status]') ?? n.parentElement) as HTMLElement | null;
        if (box) box.style.display = 'none';
      }
    }
    if (node instanceof Element) {
      for (const el of Array.from(node.querySelectorAll('input, textarea')) as HTMLInputElement[]) {
        if (/\\Users\\/.test(el.value)) { const f = fixText(el.value); if (f !== el.value) el.value = f; }
      }
    }
  };
  const install = () => {
    if (document.getElementById('bp-pointer')) return;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.id = 'bp-pointer';
    svg.setAttribute('width', '28');
    svg.setAttribute('height', '28');
    svg.setAttribute('viewBox', '0 0 24 24');
    const arrow = document.createElementNS(ns, 'path');
    arrow.setAttribute('d', 'M3 2 L3 19 L8 14.5 L11.5 22 L14.5 20.7 L11 13.3 L17.5 13.3 Z');
    arrow.setAttribute('fill', '#111');
    arrow.setAttribute('stroke', '#fff');
    arrow.setAttribute('stroke-width', '1.4');
    svg.appendChild(arrow);
    Object.assign(svg.style, { position: 'fixed', left: '-40px', top: '-40px', zIndex: '2147483647', pointerEvents: 'none', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.4))' });
    document.documentElement.appendChild(svg);
    const ring = document.createElement('div');
    ring.id = 'bp-ring';
    Object.assign(ring.style, { position: 'fixed', width: '36px', height: '36px', marginLeft: '-18px', marginTop: '-18px', borderRadius: '50%', border: '3px solid #2f7cf6', background: 'rgba(47,124,246,.18)', zIndex: '2147483646', pointerEvents: 'none', opacity: '0', transform: 'scale(.4)', transition: 'transform .35s ease-out, opacity .45s ease-out' });
    document.documentElement.appendChild(ring);
    scrub(document.body);
    new MutationObserver((list) => { for (const m of list) for (const n of Array.from(m.addedNodes)) scrub(n); if (list.some((m) => m.type === 'characterData')) scrub(document.body); })
      .observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  document.addEventListener('mousemove', (e) => {
    const p = document.getElementById('bp-pointer');
    if (p) { p.style.left = `${e.clientX}px`; p.style.top = `${e.clientY}px`; }
  }, true);
  (window as unknown as { bpRing: (x: number, y: number) => void }).bpRing = (x, y) => {
    const r = document.getElementById('bp-ring');
    if (!r) return;
    r.style.transition = 'none'; r.style.left = `${x}px`; r.style.top = `${y}px`; r.style.opacity = '1'; r.style.transform = 'scale(.4)';
    void r.offsetWidth;
    r.style.transition = 'transform .35s ease-out, opacity .45s ease-out'; r.style.transform = 'scale(1.3)'; r.style.opacity = '0';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
  // React can replace the whole body content: check again now and then.
  setInterval(install, 500);
}

/** Moves the pointer smoothly to the middle of the element. */
export async function point(p: Page, target: Locator): Promise<{ x: number; y: number }> {
  const el = target.first();
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  if (!box) throw new Error('element has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await p.mouse.move(x, y, { steps: 30 });
  await p.waitForTimeout(150);
  return { x, y };
}

/** Pointer to the element, a click ring, the click. */
export async function press(p: Page, target: Locator): Promise<void> {
  const { x, y } = await point(p, target);
  await p.evaluate(([cx, cy]) => (window as unknown as { bpRing: (x: number, y: number) => void }).bpRing(cx!, cy!), [x, y]);
  await target.first().click();
  await p.waitForTimeout(350);
}

/** Clicks into the field and types like a person (about 12 characters a second). */
export async function type(p: Page, target: Locator, text: string): Promise<void> {
  await press(p, target);
  await p.keyboard.type(text, { delay: 80 });
}

export const pause = (p: Page, ms: number): Promise<void> => p.waitForTimeout(ms);

/** Smooth scroll of the page (or the element) by dy pixels over about a second. */
export async function glide(p: Page, dy: number, ms = 1200): Promise<void> {
  const steps = Math.max(1, Math.round(ms / 40));
  for (let i = 0; i < steps; i++) {
    await p.mouse.wheel(0, dy / steps);
    await p.waitForTimeout(40);
  }
}

/** A clean screenshot (1920×1080) of what is on screen now. */
export async function still(p: Page, name: string): Promise<void> {
  fs.mkdirSync(OUT.shots, { recursive: true });
  await p.evaluate(() => { const el = document.getElementById('bp-pointer'); if (el) el.style.visibility = 'hidden'; });
  await p.screenshot({ path: path.join(OUT.shots, `${name}.png`) });
  await p.evaluate(() => { const el = document.getElementById('bp-pointer'); if (el) el.style.visibility = 'visible'; });
}

/** Opens the app in a fresh tab with the start key, as the desktop shortcut does. */
export async function openApp(p: Page, app: Running): Promise<void> {
  await p.goto(`${app.url}/open?key=${encodeURIComponent(app.key)}`);
  await p.waitForLoadState('networkidle');
  await p.mouse.move(960 / 1.5, 600 / 1.5);
}

const OVERLAY_ARG = { neutral: NEUTRAL_PATH, hide: [t('vacancies.progress.doneNothingFound').slice(0, 30)] };

/** Work the film should not show (setting up, waiting): the same kind of tab, nothing recorded. */
export async function backstage(app: Running, browser: Browser, fn: (p: Page) => Promise<void>, opts: { dark?: boolean } = {}): Promise<void> {
  const ctx = await browser.newContext({ locale: 'de-DE', colorScheme: opts.dark ? 'dark' : 'light', viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 });
  await ctx.addInitScript(overlay, OVERLAY_ARG);
  const p = await ctx.newPage();
  try {
    await openApp(p, app);
    await fn(p);
  } finally {
    await ctx.close();
  }
}

export interface SceneOptions { dark?: boolean; noApp?: boolean }

/**
 * Records one scene: a new browser context (1536×864 CSS pixels at 1.25× = 1920×1080; narrower wraps the top menu), the app opened, `fn` run, then the
 * Playwright video converted to `OUT.video/<name>.mp4` (H.264, yuv420p, 30 fps, no audio). Returns the MP4 path.
 */
export async function scene(app: Running, browser: Browser, name: string, fn: (p: Page) => Promise<void>, opts: SceneOptions = {}): Promise<string> {
  fs.mkdirSync(OUT.video, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-media-'));
  const ctx = await browser.newContext({
    locale: 'de-DE',
    colorScheme: opts.dark ? 'dark' : 'light',
    viewport: { width: 1536, height: 864 },
    deviceScaleFactor: 1.25,
  });
  await ctx.addInitScript(overlay, OVERLAY_ARG);
  const p = await ctx.newPage();
  // The browser's own screencast (CDP): a frame whenever the screen changes, with its time. Playwright's video would
  // need an extra ffmpeg download; the frames are turned into a steady 30 fps film with the ffmpeg on this PC.
  const cdp = await ctx.newCDPSession(p);
  const frames: { file: string; at: number }[] = [];
  cdp.on('Page.screencastFrame', (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    const file = path.join(tmp, `f${String(frames.length).padStart(6, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ file, at: f.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
  });
  try {
    if (!opts.noApp) await openApp(p, app);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    await fn(p);
    await expect(p.locator('[role=alert]')).toHaveCount(0);
    await pause(p, 1200);
    // A last frame now, so the film runs to the end even if nothing moved.
    await p.evaluate(() => { document.body.style.outline = '0px solid transparent'; });
    await pause(p, 300);
    await cdp.send('Page.stopScreencast');
  } finally {
    await ctx.close();
  }
  const end = Date.now() / 1000;
  if (frames.length === 0) throw new Error(`no frames recorded for ${name}`);
  const list = frames.map((f, i) => `file '${f.file.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? Math.min(end, f.at + 1.5)) - f.at).toFixed(3)}`).join('\n');
  const listFile = path.join(tmp, 'frames.txt');
  fs.writeFileSync(listFile, `${list}\nfile '${frames[frames.length - 1]!.file.replace(/\\/g, '/')}'\n`);
  const mp4 = path.join(OUT.video, `${name}.mp4`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-r', '30', '-fps_mode', 'cfr', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-vf', 'scale=1920:1080:flags=lanczos', '-an', mp4]);
  fs.rmSync(tmp, { recursive: true, force: true });
  return mp4;
}

export interface Probe { width: number; height: number; codec: string; fps: string; duration: number; audio: boolean }

/** What ffprobe says about a recording. */
export function probe(file: string): Probe {
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,codec_name,avg_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' })) as {
    streams: { codec_type: string; width?: number; height?: number; codec_name: string; avg_frame_rate: string }[];
    format: { duration: string };
  };
  const v = out.streams.find((s) => s.codec_type === 'video')!;
  return { width: v.width!, height: v.height!, codec: v.codec_name, fps: v.avg_frame_rate, duration: Number(out.format.duration), audio: out.streams.some((s) => s.codec_type === 'audio') };
}
