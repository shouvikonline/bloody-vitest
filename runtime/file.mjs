// One test file, from environment to report. With `vmForks` this runs inside the file's own context.

import {readFileSync} from 'node:fs';
import {relative} from 'node:path';
import {Writable} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {compare} from './difference.mjs';
import {environmentOf, setUpEnvironment} from './env.mjs';
import {builtin, host} from './host.mjs';
import {clearMocks, importFrom, loadedFiles, setSource} from './mocker.mjs';
import {clearAllMocks, resetAllMocks, restoreAllMocks} from './spy.mjs';
import {current, realTimers} from './state.mjs';

const {now} = realTimers;
const RUNTIME = new URL('./', import.meta.url).href;
const {send} = host;

// ---- errors ----

export function describeError(error, depth = 0) {
  if (!error || typeof error !== 'object') return {name: 'Unknown Error', message: String(error), stack: ''};
  const out = {name: String(error.name || 'Unknown Error'), message: String(error.message ?? ''), stack: typeof error.stack === 'string' ? error.stack : ''};
  // A page writes the heading when the error is made, before a class has set its name.
  if (host.isPage && out.name === error.constructor?.name && out.stack.startsWith(`Error: ${out.message}`)) out.stack = out.name + out.stack.slice(5);
  // V8 names the place of a syntax error above the message instead of in a frame.
  const [, file, line, caret] = /^((?:file:\/\/|\/).+):(\d+)\n.*\n( *)\^/.exec(out.stack) ?? [];
  if (file && error.name === 'SyntaxError') out.stack = `SyntaxError: ${out.message}\n    at ${file}:${line}:${caret.length + 1}`;
  try {
    const wantsDiff = error.showDiff || (error.showDiff === undefined && error.expected !== undefined && error.actual !== undefined);
    if (wantsDiff) out.diff = compare(error.actual, error.expected);
    const missing = current.missing.find(({name}) => error instanceof TypeError && new RegExp(`\\b${name}\\b`).test(out.message));
    if (missing) out.message += `\n\n[vitest] No "${missing.name}" export is defined on the "${missing.specifier}" mock. Did you forget to return it from "vi.mock"?\nTo mock only part of a module, spread "await importOriginal()" into what the factory returns.`;
    if (error.cause != null && error.cause !== error && depth < 8) out.cause = [describeError(error.cause, depth + 1)];
  } catch (failure) {
    out.message += `\n(Bloody Vitest could not describe this error fully: ${failure.message})`;
  }
  return out;
}

const describeAll = (errors) => errors.flatMap((error) => (error instanceof AggregateError && error.errors.length > 0 ? error.errors : [error])).map((error) => describeError(error));

// ---- console ----

const buffers = new Map();
let flushQueued = false;

function flushLogs() {
  flushQueued = false;
  for (const {stream, task, text} of buffers.values()) send({t: 'log', stream, task, text});
  buffers.clear();
}

function capture(stream) {
  return new Writable({
    write(data, _, done) {
      const running = current.test ?? (current.running.size === 1 ? [...current.running][0] : null);
      const task = running?.fullTestName ?? '';
      const key = `${stream}\0${task}`;
      const entry = buffers.get(key) ?? {stream, task, text: ''};
      entry.text += data;
      buffers.set(key, entry);
      if (!flushQueued) {
        flushQueued = true;
        realTimers.queueMicrotask(flushLogs);
      }
      done();
    }
  });
}

// ---- results ----

const round = (ms) => (ms === undefined ? undefined : Math.round(ms * 1000) / 1000);

function lineFrame(stack) {
  return (stack ?? '').split('\n').slice(1).find((line) => !line.includes(RUNTIME) && !line.includes('node:'))?.trim() ?? '';
}

function encodeTask(task) {
  const out = {id: task.id, kind: task.type, name: task.parent || task.type === 'test' ? task.name : '', mode: task.mode === 'only' ? 'run' : task.mode, state: task.state ?? task.mode, duration: round(task.duration), start: task.startTime, errors: task.errors.flatMap((error, i) => describeAll([error]).map((one) => (task.attemptCount > 1 ? {...one, attempt: task.attempts[i]} : one)))};
  if (task.location) out.frame = lineFrame(task.location);
  if (task.type === 'suite') return {...out, tasks: task.tasks.map(encodeTask)};
  Object.assign(out, {retry: task.retryCount, repeat: task.repeatCount, fails: task.fails, note: task.note, tags: task.tags, tasks: []});
  if (Object.keys(task.meta).length > 0) out.meta = JSON.stringify(task.meta);
  if (task.annotations.length > 0) out.annotations = task.annotations.map(({message, type, stack}) => ({message: String(message), kind: type, frame: lineFrame(stack)}));
  return out;
}

// ---- running a file ----

let api;
let filesRun = 0;

export async function runFile(message) {
  const started = now();
  const {config} = current;
  const {SnapshotState} = await import('./snapshot.mjs');
  api ??= {...(await import('./index.mjs')), runner: await import('./runner.mjs')};
  const {runner, vi} = api;
  if (config.globals) for (const name of ['suite', 'test', 'describe', 'it', 'chai', 'expect', 'assert', 'expectTypeOf', 'assertType', 'vitest', 'vi', 'beforeAll', 'afterAll', 'beforeEach', 'afterEach', 'aroundEach', 'aroundAll', 'onTestFinished', 'onTestFailed']) if (api[name]) globalThis[name] = api[name];

  let failures = message.failed ?? 0;
  const saved = message.snapshot ? Object.fromEntries(message.snapshot.keys.map((key, i) => [key, message.snapshot.values[i]])) : null;
  Object.assign(current, {
    file: {path: message.file, name: relative(config.root, message.file), lines: message.lines},
    snapshot: new SnapshotState(saved, config.update),
    cancelled: false,
    missing: [],
    beforeTry() {
      if (config.restoreMocks) restoreAllMocks();
      if (config.mockReset) resetAllMocks();
      if (config.clearMocks) clearAllMocks();
      if (config.unstubEnvs) vi.unstubAllEnvs();
      if (config.unstubGlobals) vi.unstubAllGlobals();
    },
    failed() {
      if (config.bail > 0 && ++failures >= config.bail) current.cancelled = true;
    },
    report(task) {
      if (buffers.size > 0) flushLogs();
      if (task.mode === 'skip' && task.state !== 'fail') task.state = 'skip';
      send({t: 'test', id: task.id, path: task.fullTestName, name: task.name, mode: task.mode, state: task.state ?? task.mode, duration: round(task.duration), retry: task.retryCount, repeat: task.repeatCount, note: task.note, errors: task.state === 'fail' ? describeAll(task.errors) : [], frame: task.location ? lineFrame(task.location) : undefined, fails: task.fails});
    },
    lineOf(stack) {
      const line = Number(lineFrame(stack).match(/:(\d+):\d+\)?$/)?.[1]);
      return host.lineOf?.(line) ?? line;
    }
  });

  const timing = {prepare: 0, environment: 0, setup: 0, collect: 0};
  let root;
  let tearDown = () => {};
  const failed = (error) => ({kind: 'suite', id: '', name: '', mode: 'run', state: 'fail', errors: describeAll([error]), tasks: []});
  try {
    const {name, options} = environmentOf(message.file, config);
    current.spies = [message.source ?? '', readFileSync(message.file, 'utf8'), ...(message.setup ?? []).map(({path}) => readFileSync(path, 'utf8'))].some((text) => /\bspyOn\s*[(<]/.test(text));
    timing.prepare = now() - started;
    let mark = now();
    tearDown = await setUpEnvironment(name, options);
    timing.environment = now() - mark + (host.environmentTime ?? 0);
    mark = now();
    const at = pathToFileURL(`${config.root}/`).href;
    const suite = runner.begin(current.file);
    filesRun++;
    for (const setup of message.setup ?? []) {
      if (setup.source !== undefined) setSource(setup.path, setup.source);
      const url = pathToFileURL(setup.path).href;
      await importFrom(at, `bv:self:${url}?bvgen=${1e6 + filesRun}`);
    }
    timing.setup = now() - mark;
    mark = now();
    if (message.source !== undefined) setSource(message.file, message.source);
    root = await runner.collect(suite, current.file, () => importFrom(at, pathToFileURL(message.file).href));
    timing.collect = now() - mark;
    send({t: 'collected', count: countTests(root)});
    if (message.list) return void send({t: 'file', root: encodeTask(root), timing, snapshot: null, files: []});
    await runner.run(root);
    for (const task of allTests(root)) if (task.mode === 'skip') current.snapshot.keepSkipped(task.fullTestName);
  } catch (error) {
    root = null;
    root = failed(error);
  }
  try {
    await tearDown();
  } catch (error) {
    root = failed(error);
  }
  vi.useRealTimers();
  vi.resetConfig();
  restoreAllMocks();
  clearMocks();
  // Rejections nobody handled surface on the next turn; let them arrive before the file is over.
  await (host.settle?.() ?? new Promise((resolve) => realTimers.setImmediate(resolve)));
  if (buffers.size > 0) flushLogs();
  const encoded = root.hooks ? encodeTask(root) : root;
  const snapshot = root.hooks && current.snapshot.finish();
  send({t: 'file', root: encoded, timing: Object.fromEntries(Object.entries(timing).map(([key, ms]) => [key, round(ms)])), snapshot: root.hooks ? snapshot : null, files: loadedFiles(), retire: host.isFull?.()});
}

// What the process hears about while this file runs.
export const unhandled = (kind, error) => error?.isSkip || send({t: 'unhandled', kind, file: current.file?.path, error: describeError(error), test_name: current.test?.fullTestName});

export function begin(config) {
  current.config = config;
  globalThis.console = new (builtin('console').Console)({stdout: capture('stdout'), stderr: capture('stderr'), colorMode: Boolean(process.env.FORCE_COLOR)});
}

const allTests = (owner) => owner.tasks.flatMap((task) => (task.type === 'suite' ? allTests(task) : [task]));
const countTests = (root) => allTests(root).length;
