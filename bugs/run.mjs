import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawArg = (process.argv[2] ?? 'healthy').trim();
const choices = ['A', 'B', 'C'];
const mode = rawArg === 'random' ? choices[Math.floor(Math.random() * choices.length)] : rawArg;

if (!['healthy', 'A', 'B', 'C'].includes(mode)) {
  console.error('Usage: node bugs/run.mjs <A|B|C|healthy|random>');
  process.exit(1);
}

const bugValue = mode === 'healthy' ? '' : mode;
const runDir = path.join(root, 'bugs', 'results', `${mode}-${Date.now()}`);
fs.mkdirSync(runDir, { recursive: true });

function restartWithBug(value) {
  const res = spawnSync('docker', ['compose', 'up', '-d', '--no-deps', 'backend', 'frontend'], {
    cwd: root,
    env: { ...process.env, BUG: value },
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`docker compose up failed with status ${res.status}`);
  }
}

async function waitForHealth(timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch('http://localhost:4000/api/health');
      if (res.ok) {
        const json = await res.json();
        if (json.simulator === 'connected' && json.video === 'up') return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Timed out waiting for backend health');
}

let qaExit = 1;
try {
  restartWithBug(bugValue);
  await waitForHealth();
  await new Promise((r) => setTimeout(r, 2000));

  const qa = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['--prefix', 'testing', 'run', 'qa'],
    {
      cwd: root,
      env: { ...process.env, REPEAT: process.env.REPEAT ?? '1' },
      stdio: 'inherit',
      shell: process.platform === 'win32',
    },
  );
  qaExit = qa.status ?? 1;

  const reportSrc = path.join(root, 'testing', 'results', 'report.md');
  const jsonSrc = path.join(root, 'testing', 'results', 'last-run.json');
  if (fs.existsSync(reportSrc)) fs.copyFileSync(reportSrc, path.join(runDir, 'report.md'));
  if (fs.existsSync(jsonSrc)) fs.copyFileSync(jsonSrc, path.join(runDir, 'last-run.json'));

  console.log(`\n[bugs/run.mjs] Verdict complete. Active setting was: ${mode}`);
  console.log(`[bugs/run.mjs] Saved report to: ${runDir}`);
} finally {
  console.log('[bugs/run.mjs] Restoring healthy configuration...');
  restartWithBug('');
  await waitForHealth().catch(() => undefined);
}

process.exit(qaExit);
