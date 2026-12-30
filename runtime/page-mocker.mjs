// `mocker.mjs` for a page. The bundler already found every module a file mocks or asks for by name,
// and gave each a loader; an import of a mocked module evaluates to what is registered here.

import {ask} from './page-host.mjs';
import {automock, forgetImports, plainModules, watchImports} from './spy.mjs';

const mocks = new Map();
// By module: a loader for the real one. `names` has how the test wrote it.
let actuals = {};
let modules = {};
let names = {};
// Loaders for the `__mocks__` files that stand in for a module.
let manuals = {};

export function useModules(bundle) {
  ({actuals, modules, names, manuals} = bundle);
}

const nameOf = (id) => names[id] ?? id;
const notFound = (id) => new Error(`Cannot find module '${nameOf(id)}'. In browser tests, vi.mock() and its kin need a path written out as a string.`);

function original(id) {
  if (!Object.hasOwn(actuals, id)) throw notFound(id);
  return actuals[id]();
}

const failure = (cause) => (cause?.isMockFailure ? cause : Object.assign(new Error('[vitest] There was an error when mocking a module. If you are using "vi.mock" factory, make sure there are no top level variables inside, since this call is hoisted to top of the file. Read more: https://vitest.dev/api/vi.html#vi-mock', {cause}), {isMockFailure: true}));

function finish(mock, exports) {
  if (exports === null || typeof exports !== 'object') throw new TypeError(`[vitest] vi.mock("${nameOf(mock.id)}", factory?: () => unknown) is not returning an object. Did you mean to return an object with a "default" key?`);
  plainModules.add(exports);
  Object.assign(mock, {exports, ready: true});
}

async function run(mock) {
  if (mock.factory) finish(mock, await mock.factory(() => original(mock.id)));
  else finish(mock, automock(await original(mock.id), mock.keep));
}

// Finishes what is registered, so that importing it later is immediate.
export async function prime() {
  for (const mock of [...mocks.values()]) {
    if (mock.ready) continue;
    try {
      await (mock.pending ??= run(mock));
    } catch (error) {
      // It may only be too early. Importing it says so if not.
      mock.pending = undefined;
      mock.error = failure(error);
    }
  }
}

// What a bundled import of a mocked module gives, or nothing when it is not mocked right now.
globalThis.__bvmock = (id) => {
  const mock = mocks.get(id);
  if (!mock) return undefined;
  if (mock.ready) return mock.exports;
  if (!mock.factory) throw mock.error ?? notFound(id);
  let exports;
  try {
    exports = mock.factory(() => original(id));
  } catch (error) {
    throw failure(error);
  }
  if (typeof exports?.then === 'function') throw mock.error ?? failure(new Error(`The factory of "${nameOf(id)}" is still running.`));
  finish(mock, exports);
  return exports;
};
globalThis.__bvlive__ = watchImports;
globalThis.__bvimport__ = async (id, load, importer) => {
  await prime();
  if (load) return globalThis.__bvmock(id) ?? load();
  // A path that is only known now is looked up by the worker.
  const {id: found, address} = await ask('locate', String(id), importer);
  return globalThis.__bvmock(found) ?? actuals[found]?.() ?? import(address);
};

export const importActual = async (id) => original(id);
export async function importMock(id) {
  await prime();
  return globalThis.__bvmock(id) ?? (manuals[id] ? manuals[id]() : automock(await original(id)));
}
export function mock(id, options) {
  if (typeof id !== 'string') throw new TypeError('vi.mock() expects a string path or an `import()` call as its first argument.');
  const factory = typeof options === 'function' ? options : options?.spy ? null : (manuals[id] ?? null);
  mocks.set(id, {id, factory, keep: options?.spy === true, ready: false});
}
export const unmock = (id) => void mocks.delete(id);
export const callerURL = () => location.href;
export const resetModules = () => {};
export const clearMocks = () => (mocks.clear(), forgetImports());

// How `file.mjs` loads setup and test files, by address.
export async function importFrom(_, address) {
  await prime();
  const path = decodeURI(new URL(address.replace(/^bv:self:/, '')).pathname);
  return modules[path]();
}
export const loadedFiles = () => [];
export const setSource = () => {};
