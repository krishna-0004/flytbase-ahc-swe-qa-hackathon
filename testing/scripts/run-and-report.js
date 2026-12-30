import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const resultsDir = path.join(root, 'results');
const jsonPath = path.join(resultsDir, 'last-run.json');
const reportPath = path.join(resultsDir, 'report.md');
const repeat = process.env.REPEAT ?? '3';

fs.mkdirSync(resultsDir, { recursive: true });

const res = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['playwright', 'test', '--config', 'playwright.config.js', `--repeat-each=${repeat}`],
  { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
);

if (!fs.existsSync(jsonPath)) {
  console.error('Playwright JSON report not found at', jsonPath);
  process.exit(res.status ?? 1);
}

const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const rows = [];

function walkSuite(suite) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      for (const r of test.results ?? []) {
        const verdict =
          r.status === 'passed' ? 'pass' : r.status === 'skipped' ? 'inconclusive' : 'fail';
        const errText = r.error?.message ? r.error.message.replace(/\n+/g, ' ').slice(0, 180) : '';
        const evidence = (r.attachments ?? []).map((a) => a.path).filter(Boolean).join(', ') || '—';
        rows.push({
          title: spec.title,
          verdict,
          expected: 'Meets scenario requirement',
          actual: verdict === 'pass' ? 'Observed expected behaviour' : errText || r.status,
          evidence,
          duration: `${(r.duration / 1000).toFixed(1)}s`,
        });
      }
    }
  }
  for (const child of suite.suites ?? []) walkSuite(child);
}

for (const suite of data.suites ?? []) walkSuite(suite);

const passed = rows.filter((r) => r.verdict === 'pass').length;
const failed = rows.filter((r) => r.verdict === 'fail').length;
const inconclusive = rows.filter((r) => r.verdict === 'inconclusive').length;

const md = [
  '# Independent QA Report',
  '',
  `- Generated: ${new Date().toISOString()}`,
  `- Repeat each: ${repeat}`,
  `- Summary: **${passed} pass**, **${failed} fail**, **${inconclusive} inconclusive** (${rows.length} total)`,
  '',
  '| Scenario | Verdict | Expected | Actual | Evidence | Duration |',
  '|---|---|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.title} | ${r.verdict} | ${r.expected} | ${r.actual.replace(/\|/g, '\\|')} | ${r.evidence} | ${r.duration} |`,
  ),
  '',
  'Repeat command: `npm --prefix testing run qa`',
].join('\n');

fs.writeFileSync(reportPath, md, 'utf8');
console.log(`\nWrote ${reportPath}`);
process.exit(res.status ?? 0);
