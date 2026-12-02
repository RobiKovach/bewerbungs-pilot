// npm run test:stress — runs the server and web suites ROUNDS times while a second server suite runs alongside, to
// imitate a busy CI runner (0.18.0). Tests that wait a fixed time instead of for an event fail here first.
// Exit code 0 only if every round of both suites passed. Each round's output goes to tmp/stress/.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUNDS = Number(process.env.STRESS_ROUNDS ?? 5);
const outDir = path.join(root, 'tmp', 'stress');
fs.mkdirSync(outDir, { recursive: true });

function run(workspace, logName) {
  return new Promise((resolve) => {
    const log = fs.createWriteStream(path.join(outDir, logName));
    // One command string (workspace is one of our two fixed names): npm is a .cmd on Windows and needs a shell.
    const child = spawn(`npm run test -w ${workspace}`, { cwd: root, shell: true });
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    child.on('close', (code) => { log.end(); resolve(code === 0); });
  });
}

function failures(logName) {
  const text = fs.readFileSync(path.join(outDir, logName), 'utf8');
  return [...new Set(text.split('\n').filter((l) => /^\s+(×|FAIL)\s/.test(l)).map((l) => l.trim()))];
}

let ok = true;
for (let round = 1; round <= ROUNDS; round++) {
  // Each counted suite runs while one extra server suite runs alongside (only load; its result does not count).
  const noise1 = run('server', `round${round}-noise1.log`);
  const server = await run('server', `round${round}-server.log`);
  await noise1;
  const noise2 = run('server', `round${round}-noise2.log`);
  const web = await run('web', `round${round}-web.log`);
  await noise2;
  console.log(`round ${round}: server ${server ? 'ok' : 'FAILED'}, web ${web ? 'ok' : 'FAILED'}`);
  for (const [good, name] of [[server, 'server'], [web, 'web']]) {
    if (!good) for (const f of failures(`round${round}-${name}.log`)) console.log(`  ${name}: ${f}`);
  }
  ok &&= server && web;
}
console.log(ok ? `all ${ROUNDS} rounds green` : 'some rounds failed (logs in tmp/stress/)');
process.exit(ok ? 0 : 1);
