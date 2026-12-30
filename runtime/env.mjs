// `import.meta.env` and DOM environments.

import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {isAbsolute, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {findTool} from './files.mjs';
import {host} from './host.mjs';
import {current} from './state.mjs';

const FLAGS = new Set(['DEV', 'PROD', 'SSR']);
const asEnv = (key, value) => (value === undefined ? undefined : FLAGS.has(key) ? (value ? '1' : '') : String(value));

export function setEnv(name, value) {
  const text = asEnv(name, value);
  if (text === undefined) delete process.env[name];
  else process.env[name] = text;
}

// The same values as `process.env`, except that Vite's flags read as booleans.
export const metaEnv = new Proxy(process.env, {
  get: (env, key) => (typeof key === 'string' && FLAGS.has(key) ? Boolean(env[key]) : env[key]),
  set: (_, key, value) => (setEnv(key, value), true)
});

// ---- DOM environments ----

// Names Node already has that a DOM environment replaces with its own. The rest of Node's stay.
const REPLACED = ['DOMException', 'EventTarget', 'Event', 'CloseEvent', 'CustomEvent', 'MessageEvent', 'Crypto', 'Performance', 'Navigator', 'FormData', 'Blob', 'File', 'WebSocket', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Uint8ClampedArray', 'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array', 'ArrayBuffer', 'navigator', 'Storage', 'localStorage', 'sessionStorage'];
const SELF = ['window', 'self', 'top', 'parent'];

// Puts a window's properties on the global object. The result undoes it.
export function populateGlobal(global, window, {bindFunctions = false, additionalKeys = []} = {}) {
  const replaced = new Set([...REPLACED, ...additionalKeys].filter((key) => key in window));
  const names = new Set(additionalKeys);
  for (let at = window; at && !Object.hasOwn(at, 'hasOwnProperty'); at = Object.getPrototypeOf(at)) {
    for (const key of Object.getOwnPropertyNames(at)) if (!key.startsWith('_') && !SELF.includes(key)) names.add(key);
  }
  const originals = new Map();
  for (const key of names) {
    if (key in global && !replaced.has(key)) continue;
    originals.set(key, Object.getOwnPropertyDescriptor(global, key));
    const bound = bindFunctions && !/^[A-Z]/.test(key) && typeof window[key] === 'function' ? window[key].bind(window) : undefined;
    let own;
    Object.defineProperty(global, key, {
      configurable: true,
      get: () => (own ? own.value : (bound ?? window[key])),
      // The window has to know too: setting `innerWidth` changes what `matchMedia` answers.
      set(value) {
        own = {value};
        window[key] = value;
      }
    });
  }
  for (const key of SELF) {
    originals.set(key, Object.getOwnPropertyDescriptor(global, key));
    Object.defineProperty(global, key, {configurable: true, writable: true, enumerable: true, value: global});
  }
  if (global.document?.defaultView) Object.defineProperty(global.document, 'defaultView', {get: () => global, enumerable: true, configurable: true});
  return {
    keys: new Set(originals.keys()),
    originals,
    restore() {
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(global, key, descriptor);
        else delete global[key];
      }
    }
  };
}

const findBundler = () => findTool('rolldown');

// Node's own classes, before a window replaces them. Reading them loads its fetch, so only then.
const nodeClasses = () => ({NodeRequest: globalThis.Request, NodeFormData: globalThis.FormData, NodeBlob: globalThis.Blob, NodeURL: globalThis.URL});

// A jsdom window and what goes with it.
function openJsdom(near, {html = '<!DOCTYPE html>', console: forward = false, cookieJar = false, userAgent, resources, ...options} = {}) {
  const {CookieJar, JSDOM, ResourceLoader, VirtualConsole} = host.loadPackage(near.resolve('jsdom'), findBundler);
  const settings = {pretendToBeVisual: true, url: 'http://localhost:3000', runScripts: 'dangerously', ...options};
  if (forward) {
    settings.virtualConsole = new VirtualConsole();
    (settings.virtualConsole.forwardTo ?? settings.virtualConsole.sendTo).call(settings.virtualConsole, globalThis.console);
  }
  if (cookieJar) settings.cookieJar = new CookieJar();
  if (resources ?? userAgent) settings.resources = resources ?? (ResourceLoader ? new ResourceLoader({userAgent}) : {userAgent});
  const dom = new JSDOM(html, settings);
  acceptNodeSignals(dom.window);
  return dom;
}

function jsdomEnvironment(near, options) {
  const classes = nodeClasses();
  const dom = openJsdom(near, options);
  const {window} = dom;
  const {restore} = populateGlobal(globalThis, window, {bindFunctions: true});
  const stopReporting = reportErrors(globalThis);
  Object.assign(globalThis, {jsdom: dom, ...fetchClasses(window, near, classes)});
  return () => {
    stopReporting();
    window.close();
    delete globalThis.jsdom;
    Object.assign(globalThis, {Request: classes.NodeRequest, URL: classes.NodeURL});
    restore();
  };
}

// An exception inside an event listener reaches the window, not the test. Unless the test listens
// for it, it counts as an uncaught error.
function reportErrors(global) {
  const addEventListener = global.addEventListener.bind(global);
  const removeEventListener = global.removeEventListener.bind(global);
  let listeners = 0;
  const report = (event) => {
    if (listeners > 0 || event.error == null) return;
    event.preventDefault();
    process.emit('uncaughtException', event.error);
  };
  addEventListener('error', report);
  global.addEventListener = (type, ...rest) => {
    if (type === 'error') listeners++;
    return addEventListener(type, ...rest);
  };
  global.removeEventListener = (type, ...rest) => {
    if (type === 'error' && listeners > 0) listeners--;
    return removeEventListener(type, ...rest);
  };
  return () => removeEventListener('error', report);
}

// jsdom's listeners take only jsdom's signals, while `fetch` needs Node's, which is the global one.
function acceptNodeSignals(window) {
  const {AbortController, AbortSignal, EventTarget} = window;
  const {addEventListener} = EventTarget.prototype;
  const twins = new WeakMap();
  EventTarget.prototype.addEventListener = function (type, callback, options) {
    const signal = options?.signal;
    if (signal == null || signal instanceof AbortSignal) return addEventListener.call(this, type, callback, options);
    if (!twins.has(signal)) {
      const twin = new AbortController();
      signal.addEventListener('abort', () => twin.abort(signal.reason));
      twins.set(signal, twin);
    }
    return addEventListener.call(this, type, callback, {...options, signal: twins.get(signal).signal});
  };
}

// Node's fetch does not know jsdom's Blob and FormData, so bodies are converted on the way in.
function fetchClasses(window, near, {NodeRequest, NodeFormData, NodeBlob, NodeURL}) {
  const implOf = ['jsdom/lib/generated/idl/utils.js', 'jsdom/lib/jsdom/living/generated/utils.js'].map((id) => {
    try {
      return host.loadPackage(near.resolve(id)).implForWrapper;
    } catch {
      return undefined;
    }
  }).find(Boolean) ?? ((blob) => blob[Object.getOwnPropertySymbols(blob)[0]]);
  const toBlob = (blob) => {
    const impl = implOf(blob);
    return new NodeBlob([impl._bytes ?? impl._buffer], {type: blob.type});
  };
  const toBody = (body) => {
    if (body instanceof window.Blob) return toBlob(body);
    if (!(body instanceof window.FormData)) return body;
    const form = new NodeFormData();
    body.forEach((value, key) => form.append(key, value instanceof window.Blob ? toBlob(value) : value));
    return form;
  };
  return {
    Request: class Request extends NodeRequest {
      constructor(input, init) {
        super(input, init?.body == null ? init : {...init, body: toBody(init.body)});
      }
      static [Symbol.hasInstance] = (value) => value instanceof NodeRequest;
    },
    URL: class URL extends NodeURL {
      static createObjectURL = (blob) => NodeURL.createObjectURL(blob instanceof window.Blob ? toBlob(blob) : blob);
      static [Symbol.hasInstance] = (value) => value instanceof NodeURL;
    }
  };
}

const openHappyDom = (near, options, name) => {
  const library = host.loadPackage(near.resolve('happy-dom'), findBundler);
  return new (library[name] ?? library.Window)({...options, console: globalThis.console, url: options.url || 'http://localhost:3000', settings: {...options.settings, disableErrorCapturing: true}});
};

function happyDomEnvironment(near, options = {}) {
  const window = openHappyDom(near, options, 'GlobalWindow');
  const {restore} = populateGlobal(globalThis, window, {bindFunctions: true, additionalKeys: ['Request', 'Response', 'MessagePort', 'fetch', 'Headers', 'AbortController', 'AbortSignal', 'URL', 'URLSearchParams', 'FormData']});
  return async () => {
    await window.happyDOM.abort?.();
    window.close?.();
    restore();
  };
}

// A package named `vitest-environment-<name>`, or a file.
async function findEnvironment(near, name, method) {
  const isPath = name.startsWith('.') || isAbsolute(name);
  let path;
  try {
    path = isPath ? resolve(current.config.root, name) : near.resolve(`vitest-environment-${name}`);
  } catch {
    throw new Error(`Failed to load custom Environment. "vitest-environment-${name}" was not found.`);
  }
  const environment = (await import(pathToFileURL(path).href)).default;
  if (typeof environment?.[method] !== 'function') throw new TypeError(`Environment "${name}" is not a valid environment. Path "${path}" should export default object with a "${method}" method.`);
  return environment;
}

// The environment a file asks for in its first comment, or the project's.
export function environmentOf(file, config) {
  const comment = readFileSync(file, 'utf8').slice(0, 2000);
  const name = /@(?:vitest|jest)-environment\s+([\w-]+)/.exec(comment)?.[1] ?? config.environment;
  const given = /@(?:vitest|jest)-environment-options\s+(\{.*\})/.exec(comment)?.[1];
  return {name, options: given ? {[name === 'happy-dom' ? 'happyDOM' : name]: JSON.parse(given)} : config.environmentOptions};
}

const isDom = (name) => name === 'jsdom' || name === 'happy-dom';

export async function setUpEnvironment(name, options = {}) {
  current.environment = name || 'node';
  // With `vmForks` the window is already this context.
  if (!name || name === 'node' || (host.isWorld && !isDom(name))) return () => {};
  const near = createRequire(`${current.config.root}/`);
  let tearDown = () => {};
  if (!host.isWorld) {
    if (!isDom(name)) {
      const {teardown} = (await (await findEnvironment(near, name, 'setup')).setup(globalThis, options)) ?? {};
      return () => teardown?.(globalThis);
    }
    tearDown = name === 'jsdom' ? jsdomEnvironment(near, options.jsdom) : happyDomEnvironment(near, options.happyDOM);
  }
  setEnv('SSR', false);
  return () => {
    setEnv('SSR', true);
    return tearDown();
  };
}

// ---- environments that are contexts ----

// Node's globals a fresh context does not have. Reading some of them loads code, so that waits.
function nodeWorld() {
  const context = vm.createContext();
  const global = vm.runInContext('globalThis', context);
  for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(globalThis))) {
    if (name in global || name === 'global') continue;
    const set = (value) => Object.defineProperty(global, name, {value, configurable: true, writable: true, enumerable: descriptor.enumerable});
    Object.defineProperty(global, name, {configurable: true, enumerable: descriptor.enumerable, set, get: () => (set(globalThis[name]), global[name])});
  }
  // `Buffer` and `TextEncoder` make these, so tests have to compare with the same ones.
  Object.assign(global, {global, Buffer, ArrayBuffer, Uint8Array});
  return {context, tearDown() {}};
}

const FROM_NODE = ['fetch', 'Response', 'Headers', 'AbortController', 'AbortSignal', 'URLSearchParams'];
const IF_MISSING = ['structuredClone', 'BroadcastChannel', 'MessageChannel', 'MessagePort', 'TextEncoder', 'TextDecoder'];

// The context a test file runs in with `vmForks`.
export async function openWorld(name, options = {}, root) {
  if (!name || name === 'node') return nodeWorld();
  const near = createRequire(`${root}/`);
  let world;
  if (name === 'jsdom') {
    const dom = openJsdom(near, options.jsdom);
    const {window} = dom;
    Object.assign(window, {Buffer, jsdom: dom, ...fetchClasses(window, near, nodeClasses()), ...Object.fromEntries(FROM_NODE.map((key) => [key, globalThis[key]])), ...Object.fromEntries(IF_MISSING.filter((key) => window[key] === undefined).map((key) => [key, globalThis[key]]))});
    const stopReporting = reportErrors(window);
    world = {context: dom.getInternalVMContext(), tearDown() {
      stopReporting();
      window.close();
    }};
  } else if (name === 'happy-dom') {
    const window = openHappyDom(near, options.happyDOM ?? {}, 'Window');
    Object.assign(window, {Buffer, structuredClone: window.structuredClone ?? structuredClone});
    world = {context: window, async tearDown() {
      await window.happyDOM.abort?.();
      window.close?.();
    }};
  } else {
    const environment = await (await findEnvironment(near, name, 'setupVM')).setupVM(options);
    world = {context: environment.getVmContext(), tearDown: () => environment.teardown?.()};
  }
  Object.assign(world.context, {process, setImmediate, clearImmediate});
  world.context.global = vm.runInContext('globalThis', world.context);
  return world;
}
