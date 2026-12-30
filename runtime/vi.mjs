// The `vi` object.

import {clearAllMocks, fn, automock, isMockFunction, resetAllMocks, restoreAllMocks, spyOn} from './spy.mjs';
import * as mocker from './mocker.mjs';
import {setEnv} from './env.mjs';
import {current, realTimers} from './state.mjs';
import {timers} from './timers.mjs';
import {isWhenChain, when} from './when.mjs';

const envs = new Map();
const globals = new Map();
let savedConfig = null;

// Checks on an interval, so a callback that never settles still times out.
function until(name, body, options, accept) {
  const {timeout = 1000, interval = 50, message} = typeof options === 'number' ? {timeout: options} : (options ?? {});
  const origin = new Error('STACK_TRACE_ERROR');
  Error.captureStackTrace(origin, until);
  const explain = (error) => {
    if (!message || !(error instanceof Error)) return error;
    const before = error.message;
    try {
      error.message = `${message}: ${before}`;
    } catch {
      return error;
    }
    if (error.stack !== undefined) error.stack = error.stack.replace(before, error.message);
    return error;
  };
  return new Promise((resolve, reject) => {
    let failure;
    let waiting = false;
    let timer;
    let ticker;
    const stop = (settle, value) => {
      realTimers.clearTimeout(timer);
      realTimers.clearInterval(ticker);
      settle(value);
      return true;
    };
    const fail = (error) => (accept ? stop(reject, explain(error)) : void (failure = error));
    const take = (value) => (!accept || value ? stop(resolve, value) : false);
    const check = () => {
      if (timers.isFakeTimers()) vi.advanceTimersByTime(interval);
      if (waiting) return false;
      try {
        const value = body();
        if (value === null || typeof value !== 'object' || typeof value.then !== 'function') return take(value);
        waiting = true;
        value.then((done) => ((waiting = false), take(done)), (error) => ((waiting = false), fail(error)));
        return false;
      } catch (error) {
        return fail(error);
      }
    };
    if (check()) return;
    timer = realTimers.setTimeout(() => {
      if (!failure) {
        failure = new Error(`Timed out in ${name}!`);
        failure.stack = origin.stack.replace('STACK_TRACE_ERROR', failure.message);
      }
      stop(reject, explain(failure));
    }, timeout);
    ticker = realTimers.setInterval(check, interval);
  });
}

const chain = (method) =>
  function (...args) {
    method(...args);
    return vi;
  };

export const vi = {
  ...timers,
  fn,
  spyOn,
  isMockFunction,
  mocked: (value) => value,
  when,
  isWhenChain,
  mockObject: (value, options) => automock(value, options?.spy === true),
  clearAllMocks: chain(clearAllMocks),
  resetAllMocks: chain(resetAllMocks),
  restoreAllMocks: chain(restoreAllMocks),

  mock: (path, factory) => mocker.mock(path, factory),
  doMock(path, factory) {
    const url = mocker.callerURL();
    mocker.mock(path, factory, url);
    const undo = {...vi};
    if (Symbol.dispose) undo[Symbol.dispose] = () => mocker.unmock(path, url);
    return undo;
  },
  unmock: (path) => mocker.unmock(path),
  doUnmock: chain((path) => mocker.unmock(path)),
  hoisted: (body) => body(),
  importActual: (path) => mocker.importActual(path),
  importMock: (path) => mocker.importMock(path),
  resetModules: chain(mocker.resetModules),
  dynamicImportSettled: async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => realTimers.setImmediate(resolve));
  },

  waitFor: (body, options) => until('waitFor', body, options, false),
  waitUntil: (body, options) => until('waitUntil', body, options, true),
  defineHelper: (body) => body,

  stubEnv: chain((name, value) => {
    if (!envs.has(name)) envs.set(name, process.env[name]);
    setEnv(name, value);
  }),
  unstubAllEnvs: chain(() => {
    for (const [name, value] of envs) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    envs.clear();
  }),
  stubGlobal: chain((name, value) => {
    if (!globals.has(name)) globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, writable: true, configurable: true, enumerable: true});
  }),
  unstubAllGlobals: chain(() => {
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    globals.clear();
  }),

  setConfig(next) {
    savedConfig ??= {...current.config};
    Object.assign(current.config, next);
  },
  resetConfig() {
    if (savedConfig) Object.assign(current.config, savedConfig);
    savedConfig = null;
  }
};
