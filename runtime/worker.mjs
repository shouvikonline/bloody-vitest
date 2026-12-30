// The worker process. The host writes one JSON message per line to stdin; replies go to stdout,
// each line starting with a record separator and the run's token, so tests can print anything.

import {existsSync, readFileSync, readSync, statSync, writeSync} from 'node:fs';
import Module, {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {consult, keepBundle, lookAgain, openBundle, stampOf} from './bundle.mjs';
import {installMarkers, packageType} from './files.mjs';
import {builtin, host} from './host.mjs';
import {commonJs, keepArchives, useArchives} from './packages.mjs';
import {Realm} from './realm.mjs';

const exit = process.exit.bind(process);
const markOf = (files) => files.map((path) => statSync(path).mtimeMs).join();

// Earlier versions lack parts of the loader hooks. The host knows this code, and says so once.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 24 || (major === 24 && minor < 12)) exit(78);

let token = '';

function send(message) {
  const bytes = Buffer.from(`\x1e${token}${JSON.stringify(message)}\n`);
  for (let at = 0; at < bytes.length; ) {
    try {
      at += writeSync(1, bytes, at);
    } catch (error) {
      if (error.code === 'EPIPE') exit(1);
      if (error.code !== 'EAGAIN') throw error;
    }
  }
}

const packages = commonJs({
  cache: Module._cache,
  dynamicImport: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  isEsm: (file) => file.endsWith('.js') && packageType(dirname(file)) === 'module',
  other: (id, parent) => createRequire(parent?.filename ?? id)(id)
});
Object.assign(host, {send, createRequire, nativeRequire: createRequire, loadPackage: packages.enter, consult, stampOf});

// ---- config ----

async function readConfig(path) {
  let config = path ? ((await import(pathToFileURL(path).href)).default ?? {}) : {};
  if (typeof config === 'function') config = await config({mode: 'test', command: 'serve', isSsrBuild: false, isPreview: false});
  config = await config;
  const test = config.test ?? {};
  const raw = config.resolve?.alias ?? {};
  const merged = [...(Array.isArray(raw) ? raw : Object.entries(raw).map(([find, replacement]) => ({find, replacement}))), ...(Array.isArray(test.alias) ? test.alias : Object.entries(test.alias ?? {}).map(([find, replacement]) => ({find, replacement})))];
  const alias = merged.map(({find, replacement}) => (find instanceof RegExp ? {find: find.source, regex: find.flags, replacement} : {find, replacement}));
  const ignored = [];
  // What these do for tests is built in: JSX, and vitest's own needs.
  if (config.plugins?.flat(Infinity).some((plugin) => plugin && !/^(?:vite:react|vitest:)/.test(plugin.name ?? ''))) ignored.push('plugins');
  for (const key of ['projects', 'workspace', 'typecheck', 'coverage', 'globalSetup', 'server', 'deps', 'poolOptions', 'runner']) {
    if (test[key] !== undefined && !(key === 'coverage' && !test.coverage.enabled) && !(key === 'typecheck' && !test.typecheck.enabled)) ignored.push(`test.${key}`);
  }
  if (/hreads$/.test(test.pool)) ignored.push(`threads in test.pool (${test.pool} uses processes)`);
  if (test.css === true || [test.css?.include ?? []].flat().length > 0) ignored.push('processing CSS (test.css)');
  const names = [test.reporters ?? []].flat().map((entry) => (Array.isArray(entry) ? entry[0] : entry));
  const outputs = [test.reporters ?? []].flat().flatMap((entry) => (Array.isArray(entry) && (entry[1]?.outputFile || entry[1]?.stdout) ? [{key: entry[0], value: entry[1].outputFile ?? '-'}] : []));
  const reporters = names.filter((name) => typeof name === 'string');
  if (reporters.length < names.length) ignored.push('custom reporters');
  const pattern = test.testNamePattern;
  send({t: 'config', config: {
    ...pick(test, ['include', 'exclude', 'testTimeout', 'hookTimeout', 'retry', 'globals', 'environment', 'passWithNoTests', 'clearMocks', 'mockReset', 'restoreMocks', 'unstubEnvs', 'unstubGlobals', 'maxConcurrency', 'isolate', 'bail', 'root', 'dir', 'allowOnly', 'includeTaskLocation', 'slowTestThreshold', 'hideSkippedTests', 'fileParallelism', 'pool']),
    root: test.root ?? config.root,
    browser: test.browser?.enabled,
    shuffleFiles: typeof test.sequence?.shuffle === 'object' ? test.sequence.shuffle.files : test.sequence?.shuffle,
    shuffleTests: typeof test.sequence?.shuffle === 'object' ? test.sequence.shuffle.tests : test.sequence?.shuffle,
    seed: test.sequence?.seed,
    silent: test.silent === undefined ? undefined : String(test.silent),
    maxWorkers: test.maxWorkers === undefined ? undefined : String(test.maxWorkers),
    testNamePattern: pattern instanceof RegExp ? pattern.source : pattern,
    setupFiles: [test.setupFiles ?? []].flat().map((name) => setupFile(name, test.root ?? config.root ?? dirname(path ?? `${process.cwd()}/x`))),
    env: Object.entries(test.env ?? {}).map(([key, value]) => ({key, value: String(value)})),
    reporters, alias, ignored,
    outputFile: [...outputs, ...(typeof test.outputFile === 'string' ? [{key: '', value: test.outputFile}] : Object.entries(test.outputFile ?? {}).map(([key, value]) => ({key, value})))],
    extra: JSON.stringify({jsxImportSource: config.esbuild?.jsxImportSource ?? config.oxc?.jsx?.importSource, ...pick(test, ['sequence', 'fakeTimers', 'snapshotFormat', 'taskTitleValueFormatTruncate', 'environmentOptions', 'provide', 'expect', 'css']), browser: browserSettings(test.browser), configPath: path})
  }});
}
// A setup file is a path, or the name of a package.
function setupFile(name, root) {
  if (/^[./]/.test(name) || existsSync(`${root}/${name}`)) return name;
  try {
    return createRequire(`${resolve(root)}/`).resolve(name);
  } catch {
    return name;
  }
}

// A provider is code, and stays behind.
const browserSettings = (browser) => browser && {...pick(browser, ['name', 'viewport', 'testerHtmlPath', 'locators', 'screenshotDirectory']), instances: browser.instances?.map(({browser: name, viewport}) => ({browser: name, viewport}))};
const pick = (object, keys) => Object.fromEntries(keys.filter((key) => object[key] !== undefined).map((key) => [key, object[key]]));

// ---- main ----

if (process.argv[2] === 'config') {
  const {begin, describeError} = await import('./file.mjs');
  host.cache = process.argv[4];
  host.install = markOf(installMarkers(process.cwd()));
  process.setSourceMapsEnabled(true);
  begin({root: process.cwd()});
  try {
    await readConfig(process.argv[3]);
  } catch (error) {
    send({t: 'error', error: describeError(error)});
    exit(1);
  }
  exit(0);
}

const inContexts = process.argv[2] === 'vm';
// Test files run in a browser page, which this process drives.
const inBrowser = process.argv[2] === 'browser';
const FILE = new URL('./file.mjs', import.meta.url).href;
const ENV = new URL('./env.mjs', import.meta.url).href;
Object.assign(process.env, {VITEST: 'true', TEST: 'true', VITEST_MODE: 'RUN', VITEST_WORKER_ID: '1', VITEST_POOL_ID: '1', MODE: 'test', DEV: '1', PROD: '', SSR: '1', BASE_URL: '/'});
process.env.NODE_ENV ??= 'test';
if (inContexts) process.env.VITEST_VM_POOL = '1';

let config;
let running;
// The `file.mjs` that hears about what the process does, and the `env.mjs` that opens contexts.
let file;
let env;
let pages;
process.exit = (code = process.exitCode ?? 0) => {
  throw new Error(`process.exit unexpectedly called with "${code}"${running ? ` (test file: ${running})` : ''}`);
};
for (const [event, kind] of [['unhandledRejection', 'Unhandled Rejection'], ['uncaughtException', 'Uncaught Exception']]) process.on(event, (error) => file ? file.unhandled(kind, error) : fail(error));

// Something went wrong before there was anything to report it properly.
const fail = (error) => {
  console.error(error);
  exit(1);
};

function loadEnvFiles(root, mode = 'test') {
  const found = {};
  for (const name of ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`]) {
    if (!existsSync(`${root}/${name}`)) continue;
    for (const line of readFileSync(`${root}/${name}`, 'utf8').split(/\r?\n/)) {
      const [, key, raw] = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
      if (!key) continue;
      const quoted = /^(['"`])([\s\S]*)\1/.exec(raw);
      const value = quoted ? (quoted[1] === '"' ? quoted[2].replaceAll('\\n', '\n') : quoted[2]) : raw.replace(/\s+#.*$/, '');
      found[key] = quoted?.[1] === "'" ? value : value.replace(/\$\{?(\w+)\}?/g, (_, other) => found[other] ?? process.env[other] ?? '');
    }
  }
  for (const [key, value] of Object.entries(found)) if (key.startsWith('VITE_')) process.env[key] ??= value;
}

// What a file can change about the process, put back for the next one.
function rememberProcess() {
  const env = {...process.env};
  const cwd = process.cwd();
  const listeners = new Map(process.eventNames().map((name) => [name, process.rawListeners(name)]));
  return () => {
    for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
    Object.assign(process.env, env);
    if (process.cwd() !== cwd) process.chdir(cwd);
    for (const name of process.eventNames()) for (const listener of process.rawListeners(name)) if (!listeners.get(name)?.includes(listener)) process.removeListener(name, listener);
    process.exitCode = undefined;
  };
}

const HEAP_LIMIT = 512 * 2 ** 20;
let collect;

// Whether this process has grown so much that a new one is better. Most of a large heap is finished
// files that V8 has seen no reason to collect, so that comes first.
function isFull() {
  const limit = Math.min(HEAP_LIMIT, builtin('os').totalmem() / config.workers / 2);
  if (process.memoryUsage().heapUsed < limit) return false;
  if (!collect) {
    builtin('v8').setFlagsFromString('--expose-gc');
    collect = vm.runInNewContext('gc');
  }
  collect();
  return process.memoryUsage().heapUsed > limit / 2;
}

// Runs a file in a context of its own.
async function runInWorld(message) {
  const restore = rememberProcess();
  const started = performance.now();
  let world;
  try {
    const {name, options} = env.environmentOf(message.file, config);
    world = await env.openWorld(name, options, config.root);
  } catch (error) {
    send({t: 'file', root: {kind: 'suite', name: '', state: 'fail', errors: [file.describeError(error)], tasks: []}, timing: {}, snapshot: null, files: []});
    return;
  }
  const realm = new Realm(world.context, {isWorld: true, environmentTime: performance.now() - started, isFull});
  const own = file;
  try {
    file = (await realm.importFrom(FILE, import.meta.url)).namespace;
    file.begin({...config});
    await file.runFile(message);
  } finally {
    file = own;
    await world.tearDown();
    realm.close();
    restore();
  }
}

let markers = [];
async function start(message) {
  ({token} = message);
  config = {...message.config, ...JSON.parse(message.config.extra || '{}')};
  loadEnvFiles(config.root);
  for (const {key, value} of config.env ?? []) process.env[key] = value;
  markers = installMarkers(config.root);
  host.install = markOf(markers);
  useArchives(message.archives);
  openBundle(config.root, [config.alias, config.css, config.jsxImportSource]);
  const realm = new Realm();
  file = (await realm.importFrom(FILE, import.meta.url)).namespace;
  if (inContexts) env = (await realm.importFrom(ENV, import.meta.url)).namespace;
  if (inBrowser) pages = await import('./browser.mjs');
  file.begin(config);
}

// The host's next message, waited for: between files there is nothing else to do.
const input = Buffer.allocUnsafe(1 << 16);
let unread = Buffer.alloc(0);
function nextMessage() {
  for (;;) {
    const end = unread.indexOf(10);
    if (end >= 0) {
      const line = unread.toString('utf8', 0, end);
      unread = unread.subarray(end + 1);
      return JSON.parse(line);
    }
    let size;
    try {
      size = readSync(0, input);
    } catch (error) {
      if (error.code === 'EOF') return undefined;
      if (error.code !== 'EAGAIN') throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
      continue;
    }
    if (size === 0) return undefined;
    unread = Buffer.concat([unread, input.subarray(0, size)]);
  }
}

for (let message; (message = nextMessage()); ) {
  try {
    if (message.t === 'config') {
      await start(message).catch(fail);
      continue;
    }
    running = message.file;
    lookAgain();
    await (inBrowser ? pages.runInBrowser(message, {config, configPath: config.configPath, send, isFull}) : inContexts ? runInWorld(message) : file.runFile(message));
  } catch (error) {
    // Nothing can run without what is missing, so it is said once for all files.
    if (error?.isSetup) send({t: 'stop', message: error.message});
    else if (inBrowser) send({t: 'file', root: {kind: 'suite', name: '', state: 'fail', errors: [file.describeError(error)], tasks: []}, timing: {}, snapshot: null, files: [message.file]});
    else send({t: 'crash', error: file.describeError(error)});
  }
  await keepArchives(markers);
  keepBundle();
}
exit(0);
