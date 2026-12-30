// Times Bloody Vitest, vitest and rstest on the same suites.
//
//   npm install --prefix bench && npx --prefix bench playwright install chromium-headless-shell
//   node bench/run.mjs [runs]
//
// The runners take turns, so that something else keeping the machine busy hits all of them. The first
// round fills their caches and is not counted.

import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {writeSuites} from './suites.mjs';

const here = import.meta.dirname;
const runs = Number(process.argv[2] ?? 5);
const bin = (name) => join(here, 'node_modules/.bin', name);
const RUNNERS = {
  vitest: {program: bin('vitest'), kind: 'vt'},
  rstest: {program: bin('rstest'), kind: 'rs'},
  'Bloody Vitest': {program: join(here, '../bloody-vitest'), kind: 'vt'}
};
const SUITES = [
  {title: '200 small test files', name: 'small', shared: true},
  {title: '100 React files in jsdom', name: 'react', shared: true},
  {title: '20 files, each importing one of 2,000 re-exports', name: 'index', shared: true},
  {title: '300 files over 5,000 modules', name: 'large', shared: true},
  {title: '60 React files in a browser', name: 'browser', only: ['vitest', 'Bloody Vitest']}
];

const env = {...process.env, NO_COLOR: '1', VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true'};
for (const name of ['CI', 'AI_AGENT', 'CLAUDECODE', 'OPENCODE', 'AGENT']) delete env[name];
const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const seconds = (ms) => `${(ms / 1000).toFixed(2)}&nbsp;s`; // Kept on one line in a narrow column.

const root = writeSuites();
const rows = [];
for (const {title, name, shared, only} of SUITES) {
  for (const pool of shared ? ['forks', 'vmForks'] : [undefined]) {
    const times = {};
    const names = only ?? Object.keys(RUNNERS);
    for (let round = 0; round <= runs; round++) {
      for (const runner of names) {
        const {program, kind} = RUNNERS[runner];
        const started = performance.now();
        const {status, stdout, stderr} = spawnSync(program, ['run', ...(pool ? ['--pool', pool] : [])], {cwd: join(root, `${name}-${kind}`), env, encoding: 'utf8'});
        const took = performance.now() - started;
        if (status !== 0) throw new Error(`${runner} failed on ${name}:\n${(stdout + stderr).slice(-2000)}`);
        if (round > 0) (times[runner] ??= []).push(took);
      }
    }
    const row = [`${title}${pool === 'vmForks' ? ', `vmForks`' : ''}`, ...Object.keys(RUNNERS).map((runner) => (times[runner] ? seconds(middle(times[runner])) : '–'))];
    console.error(row.join(' | '));
    rows.push(row);
  }
}
// From the numbers as printed, so that the table adds up.
const saved = (theirs, ours) => (theirs === '–' ? '–' : `**${Math.round((1 - parseFloat(ours) / parseFloat(theirs)) * 100)}%**`);
console.log(`| | ${Object.keys(RUNNERS).join(' | ')} | Time saved over vitest | Time saved over rstest |\n| --- |${' ---: |'.repeat(5)}`);
for (const [title, vitest, rstest, ours] of rows) console.log(`| ${[title, vitest, rstest, ours, saved(vitest, ours), saved(rstest, ours)].join(' | ')} |`);
