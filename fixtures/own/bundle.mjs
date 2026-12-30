// The bundle must never give a test something out of date. Each step changes one thing on disk and
// says what the tests have to see; every step runs with a full bundle and again with none.
//
//   node fixtures/own/bundle.mjs <bloody-vitest>

import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {tmpdir} from 'node:os';

const program = process.argv[2];
const env = {...process.env, NO_COLOR: '1'};

function project(pool) {
  const root = mkdtempSync(join(tmpdir(), 'bloody-vitest-bundle-'));
  const caches = mkdtempSync(join(tmpdir(), 'bloody-vitest-cache-'));
  const cache = join(caches, 'main');
  const args = ['run', `--pool=${pool}`, '--maxWorkers=2'];
  const write = (files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), {recursive: true});
      writeFileSync(join(root, name), text);
    }
  };
  const run = (wanted, home = cache) => spawnSync(program, args, {cwd: root, encoding: 'utf8', env: {...env, XDG_CACHE_HOME: home, WANT: JSON.stringify(wanted)}});
  const parts = () => readdirSync(join(cache, 'bloody-vitest/archives'), {recursive: true}).filter((name) => /bundle-/.test(name)).map((name) => join(cache, 'bloody-vitest/archives', name));
  return {root, cache, caches, args, write, run, parts};
}

const test = (body) => `import {expect, test, vi} from 'vitest';\nconst want = JSON.parse(process.env.WANT);\n${body}`;

for (const pool of ['forks', 'vmForks']) {
  const {root, cache, caches, args, write, run, parts} = project(pool);
  const wanted = {};
  const step = (name, files, changes) => {
    write(files);
    Object.assign(wanted, changes);
    // Twice, because the first run is the one that updates the bundle.
    for (const [how, home] of [['with the old bundle', cache], ['with the new bundle', cache], ['with none', join(caches, name.replace(/\W/g, ''))]]) {
      const {status, stdout, stderr} = run(wanted, home);
      if (status !== 0) {
        console.log(`${stdout}${stderr}\nbundle (${pool}): wrong after "${name}", ${how}`);
        process.exit(1);
      }
    }
  };

  step('start', {
    'package.json': '{"name": "app", "type": "module", "sideEffects": false}',
    'src/plain.ts': "export const plain: string = 'one'",
    'src/both.ts': "export const both = 'ts'",
    'src/dir/index.ts': "export const dir = 'index'",
    'src/names.ts': 'export type Shape = {a: number}\nexport const other = 1',
    'src/user.ts': "import {Shape, other} from './names'\nexport {Shape}\nexport const seen = [typeof other]",
    'src/index.ts': "export {plain} from './plain'\nexport * from './left'\nexport * from './right'",
    'src/left.ts': "(globalThis as any).left = true\nexport const left = 'left'",
    'src/right.ts': "export const right = 'right'\nexport const say = () => 'said'",
    'src/barrel-user.ts': "import {plain, right} from './index'\nexport const through = `${plain} ${right}`",
    'src/enum.ts': 'export enum Color { Red = 1 }\nexport const fail = () => { throw new Error(`red ${Color.Red}`) }',
    'a.test.ts': test(`
import {plain} from './src/plain';
import {both} from './src/both';
import {dir} from './src/dir';
import * as user from './src/user';
import {through} from './src/barrel-user';
import {fail} from './src/enum';
test('values', () => {
  expect({plain, both, dir, shape: user.Shape ?? 'none', through}).toEqual(want.values);
  expect(Boolean((globalThis as any).left)).toBe(want.left);
});
test('places', () => { try { fail() } catch (error: any) { expect(error.stack).toMatch(want.place) } });
`),
    // Mocks have to hold whether or not the other file has filled the bundle.
    'mocks.test.ts': test(`
import {through} from './src/barrel-user';
vi.mock('./src/index', () => ({plain: 'mocked', right: 'index'}));
test('an index file that is stepped over', () => { expect(through).toBe('mocked index') });
test('later mocks', async () => {
  vi.resetModules(); vi.doUnmock('./src/index'); vi.doMock('./src/right', () => ({right: 'mocked right'}));
  expect((await import('./src/barrel-user')).through).toBe((want.mocked ?? want.values.plain) + ' mocked right');
  vi.resetModules(); vi.doUnmock('./src/right');
  expect((await import('./src/barrel-user')).through).toBe(want.values.through);
});
`),
    'spies.test.ts': test(`
import * as right from './src/right';
test('a spy on a bundled module', () => {
  const spy = vi.spyOn(right, 'say').mockReturnValue('spied');
  expect(right.say()).toBe('spied'); spy.mockRestore(); expect(right.say()).toBe('said');
});
`),
    // A module a test writes itself is different every time.
    'writes.test.ts': test(`
import {writeFileSync} from 'node:fs';
test('its own module', async () => {
  const value = Math.random();
  writeFileSync(new URL('./src/written.ts', import.meta.url), 'export const value: number = ' + value);
  expect((await import('./src/written')).value).toBe(value);
});
`)
  }, {values: {plain: 'one', both: 'ts', dir: 'index', shape: 'none', through: 'one right'}, left: false, place: 'enum.ts:2:35'});

  if (!parts().some((path) => path.endsWith('.idx') && readFileSync(path, 'utf8').includes('src/plain.ts'))) throw new Error('nothing was bundled');
  if (parts().some((path) => path.endsWith('.idx') && readFileSync(path, 'utf8').includes('written.ts'))) throw new Error('a file written by a test was bundled');

  step('a changed module', {'src/plain.ts': "export const plain: string = 'two'"}, {values: {...wanted.values, plain: 'two', through: 'two right'}});
  step('a new file that comes first', {'src/both.js': "export const both = 'js'"}, {values: {...wanted.values, both: 'js'}});
  step('a new file in place of a folder', {'src/dir.ts': "export const dir = 'file'"}, {values: {...wanted.values, dir: 'file'}});
  rmSync(join(root, 'src/both.js'));
  step('a removed file', {}, {values: {...wanted.values, both: 'ts'}});
  step('a type that became a value', {'src/names.ts': "export const Shape = 'shape'\nexport const other = 1"}, {values: {...wanted.values, shape: 'shape'}});
  step('and a type again', {'src/names.ts': 'export type Shape = {a: number}\nexport const other = 1'}, {values: {...wanted.values, shape: 'none'}});
  step('an index file that leads elsewhere', {'src/index.ts': "export {left as plain} from './left'\nexport * from './right'"}, {values: {...wanted.values, through: 'left right'}, left: true, mocked: 'left'});
  step('an index file that leads back', {'src/index.ts': "export {plain} from './plain'\nexport * from './left'\nexport * from './right'"}, {values: {...wanted.values, through: 'two right'}, left: false, mocked: undefined});
  step('a package that has side effects now', {'package.json': '{"name": "app", "type": "module"}'}, {left: true});
  step('lines that moved', {'src/enum.ts': `\n\n${readFileSync(join(root, 'src/enum.ts'), 'utf8')}`}, {place: 'enum.ts:4:35'});
  step('an alias', {'vitest.config.ts': "import {defineConfig} from 'vitest/config'\nexport default defineConfig({resolve: {alias: [{find: './src/plain', replacement: new URL('./src/left-plain.ts', import.meta.url).pathname}]}})", 'src/left-plain.ts': "export const plain = 'alias'"}, {values: {...wanted.values, plain: 'alias', through: 'two right'}, mocked: 'two'});

  // A bundle that is damaged, or being written by several runs at once, costs time and nothing else.
  for (const path of parts()) if (path.endsWith('.src')) truncateSync(path, statSync(path).size >> 1);
  step('half of the bundle missing', {}, {});
  for (const path of parts()) if (path.endsWith('.idx')) writeFileSync(path, readFileSync(path, 'utf8').replaceAll('"at":', '"at":1').slice(0, -40));
  step('a scrambled index', {}, {});
  for (const path of parts()) rmSync(path);
  // Without the test that writes, since these runs would write over each other's file.
  const start = () => spawn(program, [...args, 'a.test', 'mocks', 'spies'], {cwd: root, env: {...env, XDG_CACHE_HOME: cache, WANT: JSON.stringify(wanted)}, stdio: 'ignore'});
  const codes = await Promise.all(Array.from({length: 6}, () => new Promise((resolve) => start().on('exit', resolve))));
  if (codes.some((code) => code !== 0)) throw new Error(`runs at the same time (${pool}): exit codes ${codes}`);
  for (let delay = 40; delay < 400; delay += 60) {
    const child = start();
    await new Promise((resolve) => setTimeout(resolve, delay));
    child.kill('SIGKILL');
  }
  step('killed runs', {'src/plain.ts': "export const plain: string = 'three'"}, {values: {...wanted.values, through: 'three right'}, mocked: 'three'});

  // With an empty bundle, everything is made ready inside the tests' own contexts, and none of it may
  // keep a finished one alive.
  if (pool === 'vmForks') {
    write(Object.fromEntries(Array.from({length: 24}, (_, i) => [`worlds/${i}.test.ts`, `import v8 from 'node:v8';\nimport vm from 'node:vm';\nimport {appendFileSync} from 'node:fs';\nimport {expect, test} from 'vitest';\nimport {plain} from '../src/plain';\nimport {fail} from '../src/enum';\nimport {through} from '../src/barrel-user';\ntest('counts', async () => {\n  expect(typeof plain + typeof through + typeof fail).toBe('stringstringfunction');\n  v8.setFlagsFromString('--expose-gc'); vm.runInNewContext('gc')();\n  appendFileSync('counts.txt', v8.getHeapStatistics().number_of_native_contexts + '\\n');\n});`])));
    const {status, stdout} = spawnSync(program, ['run', 'worlds', '--pool=vmForks', '--maxWorkers=1'], {cwd: root, encoding: 'utf8', env: {...env, XDG_CACHE_HOME: join(caches, 'worlds')}});
    const counts = status === 0 ? readFileSync(join(root, 'counts.txt'), 'utf8').trim().split('\n').map(Number) : [];
    if (counts.length !== 24 || Math.max(...counts.slice(12)) > Math.max(...counts.slice(0, 12)) + 2) throw new Error(`finished contexts stay alive: ${counts}\n${stdout}`);
  }
  for (const dir of [root, caches]) rmSync(dir, {recursive: true});
  console.log(`bundle (${pool}): ok`);
}
