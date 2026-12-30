// Collecting and running one test file.

import {AssertionError, createExpect} from './expect.mjs';
import {clip, formatTitle} from './format.mjs';
import {host} from './host.mjs';
import {refreshImports} from './spy.mjs';
import {current, realTimers} from './state.mjs';

const {now, wall} = realTimers;
const config = () => current.config;

class Skipped extends Error {
  isSkip = true;
  constructor(note) {
    super('test is skipped; abort execution');
    this.note = note;
  }
}

const HOOKS = ['beforeAll', 'afterAll', 'beforeEach', 'afterEach', 'aroundAll', 'aroundEach'];
let suite = null;
let counter = 0;

const isObject = (value) => value !== null && typeof value === 'object';
const nameOf = (name) => (typeof name === 'string' ? name : typeof name === 'function' ? name.name || '<anonymous>' : String(name));

function newSuite(name, mode, options, parent) {
  const task = {
    type: 'suite', id: String(counter++), name, mode, parent, options, tasks: [], errors: [], state: undefined,
    fullTestName: parent?.parent || parent?.name ? `${parent.fullTestName} > ${name}` : name,
    hooks: Object.fromEntries(HOOKS.map((hook) => [hook, []]))
  };
  if (parent && !parent.parent) task.fullTestName = name;
  return expose(task);
}

// What tests and hooks see of a task: vitest's names for what the runner keeps flat.
function expose(task) {
  const hidden = (name, get, set) => Object.defineProperty(task, name, {configurable: true, enumerable: false, get, set});
  hidden('file', () => current.fileTask);
  hidden('suite', () => (task.parent?.parent ? task.parent : undefined));
  hidden('fullName', () => [current.fileTask?.name, task.fullTestName].filter(Boolean).join(' > '));
  const result = {
    get state() {
      return task.state;
    },
    set state(next) {
      task.state = next;
    },
    get errors() {
      return task.errors.length > 0 ? task.errors : undefined;
    },
    get duration() {
      return task.duration;
    },
    get startTime() {
      return task.startTime;
    },
    get retryCount() {
      return task.retryCount;
    },
    get repeatCount() {
      return task.repeatCount;
    }
  };
  hidden('result', () => (task.startTime === undefined ? undefined : result));
  return task;
}

const modeOf = (flags, options, hasBody) => {
  if (flags.only ?? options.only) return 'only';
  if (flags.skip ?? options.skip) return 'skip';
  if (flags.todo ?? options.todo) return 'todo';
  return hasBody ? 'run' : 'todo';
};

function parseArguments(second, third) {
  if (isObject(second)) {
    if (isObject(third)) throw new TypeError('Cannot use two objects as arguments. Please provide options and a function callback in that order.');
    return {options: {...second}, body: third};
  }
  if (typeof second === 'function') return {options: typeof third === 'number' ? {timeout: third} : isObject(third) ? {...third} : {}, body: second};
  return {options: typeof third === 'number' ? {timeout: third} : {}, body: typeof third === 'function' ? third : undefined};
}

// `test.skip.concurrent(...)`: every modifier returns the same callable with one more flag.
function chainable(names, body, extend, flags = {}) {
  const callable = (...args) => body(flags, ...args);
  for (const name of names) {
    Object.defineProperty(callable, name, {configurable: true, get: () => chainable(names, body, extend, {...flags, ...(name === 'sequential' ? {concurrent: false} : {[name]: true})})});
  }
  extend(callable, flags, (more) => chainable(names, body, extend, {...flags, ...more}));
  return callable;
}

function tableCases(cases, values) {
  if (!Array.isArray(cases) || values.length === 0) return cases;
  const header = cases.join('').trim().replace(/ /g, '').split('\n')[0].split('|');
  const rows = [];
  for (let i = 0; i + header.length <= values.length; i += header.length) rows.push(Object.fromEntries(header.map((name, j) => [name, values[i + j]])));
  return rows;
}

// The arguments as given, with another function in place of the test's.
const withBody = (second, third, body) => (typeof second === 'function' ? [body, third] : typeof third === 'function' ? [second, body] : [second, third]);

const titled = (name, items, index) => formatTitle(name, items, index, config().taskTitleValueFormatTruncate ?? 40);

function parameterised(callable, withContext) {
  callable.each = (cases, ...values) => {
    const rows = tableCases(cases, values);
    return (name, second, third) => {
      const {body} = parseArguments(second, third);
      const spread = rows.every(Array.isArray);
      rows.forEach((row, i) => callable(titled(nameOf(name), Array.isArray(row) ? row : [row], i), ...withBody(second, third, () => (spread ? body(...row) : body(row)))));
    };
  };
  callable.for = (cases, ...values) => (name, second, third) => {
    const {body} = parseArguments(second, third);
    tableCases(cases, values).forEach((row, i) => {
      const run = withContext ? Object.assign((context) => body(row, context), {fixtureSource: body, fixtureIndex: 1}) : () => body(row);
      callable(titled(nameOf(name), Array.isArray(row) ? row : row == null ? [] : [row], i), ...withBody(second, third, run));
    });
  };
}

export const describe = chainable(
  ['concurrent', 'sequential', 'shuffle', 'skip', 'only', 'todo'],
  (flags, name, second, third) => {
    if (current.test) throw new Error('Calling the suite function inside test function is not allowed. It can be only called at the top level or inside another suite function.');
    const {options, body} = parseArguments(second, third);
    const {only, skip, todo, ...inherited} = suite.options;
    const merged = {...inherited, ...options};
    const concurrent = flags.concurrent ?? merged.concurrent;
    if (concurrent !== undefined) merged.concurrent = concurrent;
    if (flags.shuffle) merged.shuffle = options.shuffle ?? true;
    const task = newSuite(nameOf(name), modeOf(flags, options, body), merged, suite);
    task.location = locate();
    task.concurrent = concurrent;
    task.body = body;
    suite.tasks.push(task);
  },
  (callable, flags, extend) => {
    parameterised(callable, false);
    callable.skipIf = (condition) => (condition ? extend({skip: true}) : callable);
    callable.runIf = (condition) => (condition ? callable : extend({skip: true}));
  }
);

function locate() {
  if (!config().includeTaskLocation) return undefined;
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 12;
  const {stack} = new Error('location');
  Error.stackTraceLimit = limit;
  return stack;
}

const ordinal = (n) => `${n}${{1: 'st', 2: 'nd', 3: 'rd'}[n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;
const attemptName = ({repeatCount, retryIndex}) => [retryIndex > 0 ? `${ordinal(retryIndex)} retry` : '', repeatCount > 0 ? `${ordinal(repeatCount)} repeat` : ''].filter(Boolean).join(' of ') || 'initial run';

function addTest(flags, fixtures, name, second, third) {
  if (current.test) throw new Error('Calling the test function inside another test function is not allowed. Please put it inside "describe" or "suite" so it can be properly collected.');
  const {options, body} = parseArguments(second, third);
  const inherited = suite.options;
  const merged = {...inherited, only: undefined, skip: undefined, todo: undefined, ...options};
  const title = nameOf(name);
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 10;
  const origin = new Error('STACK_TRACE_ERROR');
  Error.stackTraceLimit = limit;
  const task = {
    type: 'test', id: String(counter++), name: title, mode: modeOf(flags, options, body), parent: suite, body, fixtures, origin,
    fullTestName: suite.parent ? `${suite.fullTestName} > ${title}` : title,
    concurrent: flags.concurrent ?? merged.concurrent ?? config().sequence?.concurrent,
    fails: flags.fails ?? merged.fails ?? false,
    timeout: merged.timeout ?? config().testTimeout, retry: merged.retry ?? config().retry, repeats: merged.repeats ?? 0,
    meta: {...merged.meta}, tags: merged.tags ?? [], annotations: [], errors: [], state: undefined, retryCount: 0, repeatCount: 0,
    promises: new Set(), unawaited: [], attempts: [], attemptCount: 0, retryIndex: 0, expectState: {assertionCalls: 0},
    location: config().includeTaskLocation ? origin.stack : undefined
  };
  task.fail = (error) => {
    task.state = 'fail';
    const before = task.errors.length;
    task.errors.push(...(Array.isArray(error) ? error : error instanceof AggregateError && error.name === 'AggregateError' && error.fromHooks ? error.errors : [error]));
    for (let i = before; i < task.errors.length; i++) task.attempts[i] = attemptName(task);
  };
  suite.tasks.push(expose(task));
  return task;
}

function makeTest(fixtures) {
  return chainable(
    ['concurrent', 'sequential', 'skip', 'only', 'todo', 'fails'],
    (flags, ...args) => addTest(flags, fixtures, ...args),
    (callable, flags, extend) => {
      parameterised(callable, true);
      callable.skipIf = (condition) => (condition ? extend({skip: true}) : callable);
      callable.runIf = (condition) => (condition ? callable : extend({skip: true}));
      callable.extend = (...args) => makeTest({...fixtures, ...readFixtures(args, fixtures)});
      callable.override = callable.scoped = (...args) => {
        const changes = readFixtures(args, fixtures);
        suite.overrides = {...suite.overrides, ...changes};
        return callable;
      };
      Object.assign(callable, {describe, suite: describe, beforeAll, afterAll, beforeEach, afterEach, aroundAll, aroundEach, expect: undefined});
      delete callable.expect;
    }
  );
}

// ---- fixtures ----

function readFixtures(args, known) {
  if (typeof args[0] !== 'string') {
    return Object.fromEntries(Object.entries(args[0]).map(([name, value]) => {
      const tuple = Array.isArray(value) && value.length === 2 && isObject(value[1]) && ['auto', 'scope', 'injected'].some((key) => key in value[1]);
      return [name, fixture(name, tuple ? value[0] : value, tuple ? value[1] : (known[name]?.options ?? {}), false, known[name])];
    }));
  }
  const [name, second, third] = args;
  const hasOptions = args.length > 2 || (isObject(second) && ['auto', 'scope'].some((key) => key in second));
  return {[name]: fixture(name, args.length > 2 ? third : hasOptions ? {} : second, hasOptions ? second : (known[name]?.options ?? {}), true, known[name])};
}

// `base` is the fixture this one replaces, which it may still ask for under the same name.
const fixture = (name, value, options, returns, base) => ({name, value, options, returns, base, needs: typeof value === 'function' ? usedNames(value, 0) : []});

// The names a function destructures from its context argument.
function usedNames(body, index = 0) {
  const text = String(body).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const start = /^(?:async\s*)?(?:function\s*\*?\s*[\w$]*\s*)?(?:[\w$]+\s*)?\(/.exec(text);
  if (!start) return [];
  const parts = splitTop(text.slice(start[0].length, closing(text, start[0].length - 1)));
  const param = parts[index]?.trim();
  if (!param?.startsWith('{')) return [];
  return splitTop(param.slice(1, closing(param, 0))).map((part) => part.trim().replace(/[:=][\s\S]*$/, '').trim()).filter((name) => name && !name.startsWith('...'));
}

function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i]) && --depth === 0) return i;
  }
  return text.length;
}

function splitTop(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i])) depth--;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return [...parts, text.slice(from)].filter((part) => part.trim());
}

const shared = new Map();

function fixturesFor(test) {
  const chain = [];
  for (let at = test.parent; at; at = at.parent) if (at.overrides) chain.unshift(at.overrides);
  return Object.assign({}, test.fixtures, ...chain);
}

async function provideFixtures(test, names, cleanups) {
  const all = fixturesFor(test);
  const pending = [];
  const visit = async (name, item = all[name]) => {
    if (!item || test.fixtureValues.has(item)) return test.fixtureValues.get(item);
    if (pending.includes(item)) throw new Error(`Circular fixture dependency detected: ${[...pending, item].map((f) => f.name).join(' <- ')}`);
    pending.push(item);
    const context = Object.create(test.context);
    for (const need of item.needs) {
      const wanted = need === name ? item.base : all[need];
      if (wanted) Object.defineProperty(context, need, {value: await visit(need, wanted), enumerable: true});
    }
    pending.pop();
    const wide = item.options.scope === 'file' || item.options.scope === 'worker';
    let value;
    if (wide && shared.has(item)) value = shared.get(item).value;
    else {
      const teardown = [];
      value = typeof item.value === 'function' ? await setUp(item, context, teardown) : item.value;
      if (wide) shared.set(item, {value, teardown});
      else cleanups.push(...teardown);
    }
    test.fixtureValues.set(item, value);
    if (all[name] === item) test.context[name] = value;
    return value;
  };
  for (const [name, item] of Object.entries(all)) if (item.options.auto) await visit(name);
  for (const name of names) if (all[name]) await visit(name);
}

async function setUp(item, context, teardown) {
  if (item.returns) {
    let cleanup;
    const value = await item.value(context, {onCleanup: (body) => void (cleanup = body)});
    if (cleanup) teardown.push(cleanup);
    return value;
  }
  return new Promise((resolve, reject) => {
    let finish;
    const held = new Promise((done) => (finish = done));
    let used = false;
    const running = Promise.resolve().then(() =>
      item.value(context, (value) => {
        used = true;
        resolve(value);
        return held;
      })
    );
    running.then(() => used || reject(new Error(`Fixture "${item.name}" returned without calling "use". Make sure to call "use" in every code path of the fixture function.`)), reject);
    teardown.push(async () => {
      finish();
      await running;
    });
  });
}

// ---- hooks ----

function hook(name, body, timeout) {
  if (typeof body !== 'function') throw new TypeError(`${name} expects a function as its first argument, received ${typeof body}`);
  suite.hooks[name].push({body, timeout: timeout ?? config().hookTimeout, origin: new Error('STACK_TRACE_ERROR')});
}
export const beforeAll = (body, timeout) => hook('beforeAll', body, timeout);
export const afterAll = (body, timeout) => hook('afterAll', body, timeout);
export const beforeEach = (body, timeout) => hook('beforeEach', body, timeout);
export const afterEach = (body, timeout) => hook('afterEach', body, timeout);
export const aroundAll = (body, timeout) => hook('aroundAll', body, timeout);
export const aroundEach = (body, timeout) => hook('aroundEach', body, timeout);
export const onTestFinished = (body, timeout) => needTest('onTestFinished').context.onTestFinished(body, timeout);
export const onTestFailed = (body, timeout) => needTest('onTestFailed').context.onTestFailed(body, timeout);

function needTest(name) {
  if (!current.test) throw new Error(`Hook ${name}() can only be called inside a test`);
  return current.test;
}

export const test = makeTest({});

class TimeoutError extends Error {}

function timed(run, limit, isHook, origin, onTimeout) {
  if (!(limit > 0) || limit === Infinity) return Promise.resolve().then(run);
  const expire = () => {
    const what = isHook ? 'Hook' : 'Test';
    const setting = isHook ? 'hookTimeout' : 'testTimeout';
    const error = new TimeoutError(`${what} timed out in ${limit}ms.\nIf this is a long-running ${isHook ? 'hook' : 'test'}, pass a timeout value as the last argument or configure it globally with "${setting}".`);
    error.name = isHook ? 'HookTimeoutError' : 'TestTimeoutError';
    error.stack = origin.stack.replace(/^Error: STACK_TRACE_ERROR/, `${error.name}: ${error.message}`);
    onTimeout?.(error);
    return error;
  };
  return new Promise((resolve, reject) => {
    const start = now();
    const timer = realTimers.setTimeout(() => reject(expire()), limit);
    const settle = (finish) => (value) => {
      realTimers.clearTimeout(timer);
      if (finish === resolve && now() - start >= limit) reject(expire());
      else finish(value);
    };
    try {
      const result = run();
      if (typeof result?.then === 'function') result.then(settle(resolve), settle(reject));
      else settle(resolve)(result);
    } catch (error) {
      settle(reject)(error);
    }
  });
}

const order = () => config().sequence?.hooks ?? 'stack';

async function runHooks(owner, name, args, cleanups, context) {
  const hooks = name.startsWith('after') && order() === 'stack' ? [...owner.hooks[name]].reverse() : owner.hooks[name];
  const run = async (item) => {
    if (context) await provideFixtures(context.test, usedNames(item.body), context.cleanups);
    const {body} = item;
    const result = await timed(() => body(...args), item.timeout, true, item.origin);
    if (cleanups && typeof result === 'function') cleanups.push({body: result, timeout: item.timeout, origin: item.origin});
  };
  if (order() === 'parallel') await Promise.all(hooks.map(run));
  else for (const item of hooks) await run(item);
}

async function runCleanups(cleanups) {
  const items = order() === 'stack' ? [...cleanups].reverse() : cleanups;
  for (const {body, timeout, origin} of items) await timed(() => body(), timeout, true, origin);
}

const lineage = (task) => {
  const list = [];
  for (let at = task.parent; at; at = at.parent) list.unshift(at);
  return list;
};

async function runAround(owners, name, args, inner, context) {
  const hooks = owners.flatMap((owner) => owner.hooks[name]);
  const step = async (i) => {
    if (i === hooks.length) return inner();
    let called = false;
    if (context) await provideFixtures(context.test, usedNames(hooks[i].body, 1), context.cleanups);
    await hooks[i].body(async () => {
      called = true;
      await step(i + 1);
    }, ...args);
    if (!called) throw new Error(`The \`${name === 'aroundEach' ? 'runTest()' : 'runSuite()'}\` callback was not called in the \`${name}\` hook. Make sure to call it to run the ${name === 'aroundEach' ? 'test' : 'suite'}.`);
  };
  await step(0);
}

// ---- running ----

function limiter(size) {
  let free = size;
  const waiting = [];
  return async (body) => {
    if (free > 0) free--;
    else await new Promise((resolve) => waiting.push(resolve));
    try {
      return await body();
    } finally {
      if (waiting.length > 0) waiting.shift()();
      else free++;
    }
  };
}

function makeContext(task) {
  const controller = {current: new AbortController()};
  const pushHook = (list) => (body, timeout) => list.push({body: () => body(context), timeout: timeout ?? config().hookTimeout, origin: new Error('STACK_TRACE_ERROR')});
  let expect;
  const context = Object.assign(() => {
    throw new Error('done() callback is deprecated, use promise instead');
  }, {
    task,
    skip(condition, note) {
      if (condition === false) return;
      task.skipped = {note: typeof condition === 'string' ? condition : note};
      throw new Skipped(typeof condition === 'string' ? condition : note);
    },
    annotate: async (message, type = 'notice') => {
      const annotation = {message, type: typeof type === 'string' ? type : 'notice', stack: new Error('annotation').stack};
      task.annotations.push(annotation);
      return annotation;
    },
    onTestFailed: pushHook(task.onFailed),
    onTestFinished: pushHook(task.onFinished)
  });
  Object.defineProperty(context, 'signal', {get: () => controller.current.signal, configurable: true});
  Object.defineProperty(context, 'expect', {get: () => (expect ??= createExpect(task)), configurable: true});
  context.abort = (reason) => controller.current.abort(reason);
  return context;
}

async function attempt(task) {
  const cleanups = [];
  const fixtureCleanups = [];
  task.onFailed = [];
  task.onFinished = [];
  task.unawaited = [];
  task.fixtureValues = new Map();
  task.expectState = {assertionCalls: 0};
  task.context = makeContext(task);
  const owners = lineage(task);
  const fixtureContext = {test: task, cleanups: fixtureCleanups};
  const guard = async (body) => {
    try {
      await body();
      return true;
    } catch (error) {
      if (error instanceof Skipped) Object.assign(task, {state: 'skip', note: error.note, pending: true});
      else task.fail(error);
      return false;
    }
  };
  await guard(() =>
    runAround(owners, 'aroundEach', [task.context], async () => {
      const ready = await guard(async () => {
        current.beforeTry(task);
        for (const owner of owners) await runHooks(owner, 'beforeEach', [task.context, owner], cleanups, fixtureContext);
      });
      if (ready) {
        await guard(async () => {
          const source = task.body.fixtureSource ?? task.body;
          await provideFixtures(task, usedNames(source, task.body.fixtureIndex ?? 0), fixtureCleanups);
          const {body, context} = task;
          refreshImports();
          if (task.timeout > 0 && task.timeout !== Infinity) task.deadline = now() + task.timeout;
          await timed(async () => {
            await body(context);
            const rejected = (await Promise.allSettled(task.promises)).filter((r) => r.status === 'rejected').map((r) => r.reason);
            if (rejected.length > 0) throw rejected;
          }, task.timeout, false, task.origin, (error) => task.context.abort(error));
          task.expectState.checkAssertions?.(task.expectState.assertionCalls);
          if (task.state !== 'fail') task.state = 'pass';
        });
      }
      await guard(async () => {
        for (const owner of owners.toReversed()) await runHooks(owner, 'afterEach', [task.context, owner], null, fixtureContext);
        await runCleanups(cleanups);
        for (const cleanup of fixtureCleanups.reverse()) await cleanup();
      });
    }, fixtureContext)
  );
  // `skip()` counts even when the code around it swallowed what it threw.
  if (task.skipped) Object.assign(task, {state: 'skip', note: task.skipped.note});
  for (const check of task.unawaited) await guard(check);
  for (const item of task.onFinished.reverse()) await guard(() => timed(item.body, item.timeout, true, item.origin));
  if (task.state === 'fail') for (const item of task.onFailed) await guard(() => timed(item.body, item.timeout, true, item.origin));
  if (current.afterTry) await guard(current.afterTry);
}

async function runTest(task) {
  if (task.mode !== 'run') return current.report(task);
  if (task.wasOnly && task.errors.length > 0) return (task.state = 'fail'), current.failed(task), current.report(task);
  // After a bail, what is left stays unfinished and is not reported as skipped.
  if (current.cancelled) return;
  task.startTime = wall();
  const start = now();
  current.running.add(task);
  current.test = task;
  const retries = typeof task.retry === 'number' ? task.retry : (task.retry?.count ?? 0);
  let failedRepeat = false;
  for (let repeat = 0; repeat <= task.repeats; repeat++) {
    for (let retry = 0; retry <= retries; retry++) {
      if (retry > 0 || repeat > 0) current.snapshot?.clearTest(task.id);
      task.state = 'run';
      task.repeatCount = repeat;
      task.retryIndex = retry;
      task.attemptCount++;
      const before = task.errors.length;
      await attempt(task);
      if (task.state === 'skip') break;
      if (task.fails) {
        if (task.state === 'pass') task.fail(new Error('Expect test to fail'));
        else {
          task.state = 'pass';
          task.errors.length = before;
        }
      }
      if (task.state === 'pass') break;
      if (retry < retries) {
        const {condition, delay = 0} = isObject(task.retry) ? task.retry : {};
        const last = task.errors.at(-1);
        if (condition && !(typeof condition === 'function' ? condition(last) : condition.test(last?.message ?? ''))) break;
        task.retryCount++;
        if (delay > 0) await new Promise((resolve) => realTimers.setTimeout(resolve, delay));
      }
    }
    if (task.state === 'skip') break;
    if (task.state === 'fail') failedRepeat = true;
  }
  if (failedRepeat) task.state = 'fail';
  if (task.state === 'skip') task.mode = 'skip';
  if (task.state === 'pass') task.flakyErrors = task.errors.length;
  current.running.delete(task);
  current.test = null;
  task.duration = now() - start;
  if (task.state === 'fail') current.failed(task);
  await current.report(task);
}

function skipAll(owner) {
  for (const task of owner.tasks) {
    if (task.mode !== 'todo') task.mode = 'skip';
    if (task.type === 'suite') skipAll(task);
    else {
      task.state = 'skip';
      current.report(task);
    }
  }
}

function shuffled(items, seed) {
  const random = () => {
    const x = Math.sin(seed++) * 10000;
    return x - Math.floor(x);
  };
  const list = [...items];
  for (let i = list.length; i > 0; ) {
    const j = Math.floor(random() * i--);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

async function runSuite(owner, isFile = false) {
  if (owner.mode !== 'run') {
    owner.state = owner.mode;
    return void (await reportSkipped(owner));
  }
  if (owner.wasOnly && owner.errors.length > 0) {
    skipAll(owner);
    owner.state = 'fail';
    return;
  }
  const start = now();
  owner.startTime = wall();
  const cleanups = [];
  let ran = false;
  try {
    await runAround([owner], 'aroundAll', [owner], async () => {
      ran = true;
      try {
        try {
          await runHooks(owner, 'beforeAll', [owner], cleanups);
        } catch (error) {
          owner.errors.push(error);
          skipAll(owner);
          return;
        }
        for (const group of groups(owner)) {
          if (group[0].concurrent) {
            const limit = limiter(config().maxConcurrency);
            await Promise.all(group.map((task) => (task.type === 'suite' ? runSuite(task) : limit(() => runTest(task)))));
          } else {
            const seed = config().seed;
            const tasks = (owner.options.shuffle ?? config().shuffleTests)
              ? shuffled([group.filter((t) => t.type === 'suite'), group.filter((t) => t.type === 'test')], seed).flatMap((part) => shuffled(part, seed))
              : group;
            for (const task of tasks) await (task.type === 'suite' ? runSuite(task) : runTest(task));
          }
        }
      } finally {
        try {
          await runHooks(owner, 'afterAll', [owner]);
          await runCleanups(cleanups);
          if (isFile) for (const {teardown} of [...shared.values()].reverse()) for (const step of teardown) await step();
        } catch (error) {
          owner.errors.push(error);
        }
      }
    });
  } catch (error) {
    if (!ran) skipAll(owner);
    owner.errors.push(error);
  }
  const hasTest = (task) => task.type === 'test' || task.tasks.some(hasTest);
  if (!isFile && !hasTest(owner) && !config().passWithNoTests && owner.errors.length === 0) owner.errors.push(new Error(`No test found in suite ${owner.name}`));
  owner.state = owner.errors.length > 0 || owner.tasks.some((task) => task.state === 'fail') ? 'fail' : 'pass';
  owner.duration = now() - start;
}

async function reportSkipped(owner) {
  for (const task of owner.tasks) await (task.type === 'suite' ? reportSkipped(task) : current.report(task));
}

function groups(owner) {
  const all = [];
  for (const task of owner.tasks) {
    const last = all.at(-1);
    if (last && Boolean(last[0].concurrent) === Boolean(task.concurrent)) last.push(task);
    else all.push([task]);
  }
  return all;
}

// `.only`, `-t` and skipped parents decide what runs before anything does.
function decideModes(root, pattern, lines) {
  const hasOnly = (task) => task.mode === 'only' || (task.type === 'suite' && task.tasks.some(hasOnly));
  const onlyMode = hasOnly(root);
  const settle = (task, mode) => {
    task.mode = task.mode === 'todo' ? 'todo' : mode;
    task.tasks?.forEach((child) => settle(child, mode));
  };
  const visit = (owner, chosen, lineMatched) => {
    const someOnly = onlyMode && owner.tasks.some(hasOnly);
    for (const task of owner.tasks) {
      const include = someOnly ? hasOnly(task) : chosen || task.mode === 'only';
      if (onlyMode) {
        if (task.mode === 'only') {
          if (!config().allowOnly) task.errors.push(Object.assign(new Error('[Vitest] Unexpected .only modifier. Remove it or pass --allowOnly argument to bypass this error'), {}));
          task.wasOnly = true;
          task.mode = 'run';
        } else if (task.mode === 'run' && !include) task.mode = 'skip';
      }
      let matched = lineMatched;
      if (lines?.length) {
        matched ||= lines.includes(current.lineOf(task.location));
        if (matched) task.mode = 'run';
        else if (task.type === 'test') task.mode = 'skip';
      }
      if (task.type === 'test') {
        if (pattern && !pattern.test(task.fullTestName)) task.mode = 'skip';
      } else if (task.mode === 'skip' || task.mode === 'todo') settle(task, task.mode);
      else visit(task, include, matched);
    }
    if (owner.mode === 'run' && owner.tasks.length > 0 && owner.tasks.every((task) => task.mode !== 'run')) owner.mode = 'skip';
  };
  visit(root, false, false);
}

// Starts a file's root suite. Hooks in setup files belong to it, so it comes before they run.
export function begin(file) {
  counter = 0;
  shared.clear();
  const root = newSuite('', 'run', {}, null);
  root.fullTestName = undefined;
  current.fileTask = Object.assign(root, {filepath: file.path, name: file.name, pool: host.isWorld ? 'vmForks' : 'forks', projectName: ''});
  suite = root;
  return root;
}

export async function collect(root, file, load) {
  await load();
  const expand = async (owner) => {
    for (const task of owner.tasks) {
      if (task.type !== 'suite') continue;
      suite = task;
      const {body} = task;
      if (body) await body(test);
      await expand(task);
    }
    suite = root;
  };
  await expand(root);
  const pattern = config().testNamePattern ? new RegExp(config().testNamePattern) : null;
  decideModes(root, pattern, file.lines);
  return root;
}

export async function run(root) {
  if (root.tasks.length === 0 && !config().passWithNoTests) {
    root.errors.push(new Error(`No test suite found in file ${current.file.path}`));
    root.state = 'fail';
    root.duration = 0;
    return;
  }
  await runSuite(root, true);
}

// The parts of vitest's `TestRunner` that custom test functions are built from.
export class TestRunner {
  static getCurrentTest = () => current.test ?? undefined;
  static getCurrentSuite = () => ({
    task: (name, options = {}) => addTest(options, options.fixtures ?? {}, name, {...options, handler: undefined}, options.handler),
    test,
    type: 'collector',
    name: suite.name,
    options: suite.options,
    tasks: suite.tasks
  });
  static createChainable = (names, body) => chainable(names, (flags, ...args) => body.apply(flags, args), () => {});
  static createTaskCollector = (body) =>
    chainable(['concurrent', 'sequential', 'skip', 'only', 'todo', 'fails'], (flags, ...args) => body.apply(flags, args), (callable, flags, extend) => {
      parameterised(callable, true);
      callable.skipIf = (condition) => (condition ? extend({skip: true}) : callable);
      callable.runIf = (condition) => (condition ? callable : extend({skip: true}));
      callable.extend = (...args) => extend({fixtures: {...flags.fixtures, ...readFixtures(args, flags.fixtures ?? {})}});
    });
}

export {AssertionError, clip};
