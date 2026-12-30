// Runs the same tests under vitest and Bloody Vitest and reports every test whose outcome differs.
// usage: node conformance.mjs DIR [filters...] [--options for both, such as --pool=vmForks]     (DIR needs vitest installed; for the fixtures, npm install --prefix fixtures)
import {spawnSync} from 'node:child_process';
import {readFileSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, join, relative, resolve} from 'node:path';
import {stripVTControlCharacters} from 'node:util';

const args = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith('--'));
const [dir, ...filters] = args.filter((arg) => !arg.startsWith('--'));
const cwd = resolve(dir);
const env = {...process.env, NO_COLOR: '1'};
for (const name of ['CI', 'AI_AGENT', 'CLAUDECODE', 'OPENCODE']) delete env[name];
const showMessages = process.env.MESSAGES === '1';

function run(label, command, leading) {
  const out = join(tmpdir(), `conformance-${label}-${process.pid}.json`);
  const started = performance.now();
  const child = spawnSync(command, [...leading, 'run', ...flags, ...filters, '--reporter=json', `--outputFile=${out}`], {cwd, env, encoding: 'utf8', timeout: 600000});
  const ms = Math.round(performance.now() - started);
  const tests = new Map();
  try {
    const report = JSON.parse(readFileSync(out, 'utf8'));
    for (const file of report.testResults) {
      const name = relative(cwd, file.name);
      if (file.message) tests.set(`${name} (file)`, {status: 'file error', message: file.message.split('\n')[0]});
      const seen = new Map();
      for (const test of file.assertionResults) {
        const base = `${name} > ${[...test.ancestorTitles, test.title].filter(Boolean).join(' > ')}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        tests.set(n > 1 ? `${base} #${n}` : base, {status: test.status, message: stripVTControlCharacters(test.failureMessages.map((m) => m.split('\n    at ')[0]).join('\n'))});
      }
    }
  } catch (error) {
    console.log(`${label} wrote no report (${error.message}); exit ${child.status}\n${child.stderr.slice(0, 2000)}`);
    process.exit(2);
  } finally {
    rmSync(out, {force: true});
  }
  return {tests, ms, code: child.status};
}

const here = import.meta.dirname;
const theirs = run('vitest', process.execPath, [join(dirname(createRequire(`${cwd}/`).resolve('vitest/package.json')), 'vitest.mjs')]);
const ours = run('ours', join(here, 'bloody-vitest'), []);
const byFile = new Map();
let same = 0;
let messages = 0;
const names = new Set([...theirs.tests.keys(), ...ours.tests.keys()]);
for (const name of names) {
  const a = theirs.tests.get(name);
  const b = ours.tests.get(name);
  if (a?.status === b?.status) {
    same++;
    if (a.message !== b.message) {
      messages++;
      if (showMessages) console.log(`message differs: ${name}\n  vitest:  ${JSON.stringify(a.message)}\n  ours:    ${JSON.stringify(b.message)}`);
    }
    continue;
  }
  const file = name.split(' > ')[0].replace(' (file)', '');
  byFile.set(file, [...(byFile.get(file) ?? []), `${name.slice(file.length)}: vitest ${a?.status ?? 'missing'}, ours ${b?.status ?? 'missing'}${b?.message ? ` | ${b.message.replaceAll('\n', ' ').slice(0, 230)}` : ''}`]);
}
for (const [file, rows] of byFile) {
  console.log(`\n${file} (${rows.length})`);
  for (const row of rows.slice(0, Number(process.env.ROWS ?? 6))) console.log(`  ${row}`);
}
console.log(`\n${same}/${names.size} outcomes agree; ${messages} of those have different failure text. exit codes ${theirs.code}/${ours.code}; time ${theirs.ms}ms/${ours.ms}ms`);
process.exitCode = byFile.size > 0 ? 1 : 0;
