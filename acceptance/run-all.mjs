/**
 * Runs every acceptance suite one after the other (the API must be running):
 *   node acceptance/run-all.mjs
 */
import { spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const suites = ['acceptance-f1-f8.mjs', 'acceptance-f9-f12.mjs', 'acceptance-f13-f16.mjs', 'acceptance-f17-f20.mjs'];
const results = [];
for (const s of suites) {
  console.log(`\n================ ${s} ================`);
  const r = spawnSync(process.execPath, [join(HERE, s)], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  process.stdout.write(r.stdout);
  const m = r.stdout.match(/(\d+) passed, (\d+) failed/);
  results.push({ suite: s, passed: m ? Number(m[1]) : 0, failed: m ? Number(m[2]) : 1 });
}
console.log('\n================ SUMMARY ================');
for (const r of results) console.log(`${r.failed ? '✗' : '✓'} ${r.suite}: ${r.passed} passed, ${r.failed} failed`);
const total = results.reduce((t, r) => ({ p: t.p + r.passed, f: t.f + r.failed }), { p: 0, f: 0 });
console.log(`TOTAL: ${total.p} passed, ${total.f} failed`);
process.exit(total.f ? 1 : 0);
