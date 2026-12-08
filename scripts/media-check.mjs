// Checks the presentation package (2026-12-03): `node scripts/media-check.mjs [root]`.
// Every MP4: 1920×1080, H.264, 30 fps, no sound; a frame every 3 s goes to a temp folder for looking at.
// Every PNG of the recordings: 1920×1080 (the guide pictures in 02-Screenshots/Anleitung keep their own size).
// Every text file: no real names or addresses, no test-mode text. Exit 1 on any problem.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? path.join(os.homedir(), 'Downloads', 'BewerbungsPilot-Praesentation'));
const problems = [];
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' }));

if (!fs.existsSync(root)) {
  console.error(`not found: ${root}`);
  process.exit(1);
}
const files = walk(root);
const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-media-frames-'));

for (const file of files.filter((f) => f.endsWith('.mp4'))) {
  const info = probe(file);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const name = path.relative(root, file);
  if (!video || video.width !== 1920 || video.height !== 1080) problems.push(`${name}: not 1920×1080`);
  if (video?.codec_name !== 'h264') problems.push(`${name}: codec ${video?.codec_name}`);
  if (video?.r_frame_rate !== '30/1') problems.push(`${name}: ${video?.r_frame_rate} fps`);
  if (info.streams.some((s) => s.codec_type === 'audio')) problems.push(`${name}: has sound`);
  const base = path.basename(file, '.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=1/3', path.join(frames, `${base}-%02d.png`)]);
  console.log(`${name}  ${Number(info.format.duration).toFixed(1)} s`);
}

// Rendered Word pages (`-word-`) are A4 pictures of a document, not screen captures.
for (const file of files.filter((f) => f.endsWith('.png') && !f.includes(`${path.sep}Anleitung${path.sep}`) && !/-word-\d+\.png$/.test(f))) {
  const s = probe(file).streams[0];
  if (s.width !== 1920 || s.height !== 1080) problems.push(`${path.relative(root, file)}: ${s.width}×${s.height}`);
}

const FORBIDDEN = /dd-00-kovrob1|kovach|kovrob|gmail\.com|\(fake AI answer\)|127\.0\.0\.1/i;
for (const file of files.filter((f) => /\.(md|txt)$/.test(f))) {
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
    // The project's public addresses carry the GitHub name; anything else with it is personal.
    const plain = line.replace(/github\.com\/RobiKovach\/bewerbungs-pilot|robikovach\.github\.io/gi, '');
    if (FORBIDDEN.test(plain)) problems.push(`${path.relative(root, file)}:${i + 1}: ${line.trim().slice(0, 80)}`);
  });
}

console.log(`\nframes to look at: ${frames}`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('OK');
