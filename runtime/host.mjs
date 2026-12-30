// What belongs to the process and not to one test file. With `vmForks` every file gets its own copy
// of the other modules, in its own context, and all of them find this one object.

const HOST = Symbol.for('bvitest.host');

// Modules of Node's that few runs need. Loading them would slow every process down.
export const builtin = (name) => process.getBuiltinModule(`node:${name}`);

// A name for some text. Not for secrets, only to tell texts apart.
export function digest(text) {
  let [a, b, c, d] = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0xdeadbeef];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x85ebca6b);
    b = Math.imul(b ^ code, 0xc2b2ae35);
    c = Math.imul(c ^ code, 0x9e3779b1) + a;
    d = Math.imul(d ^ code, 0x27d4eb2f) + b;
  }
  return [a ^ (d >>> 15), b ^ (c >>> 13), c ^ (a >>> 16), d ^ (b >>> 14)].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

export const host = (globalThis[HOST] ??= {
  // Set by the worker: how to answer the host, and how to load a CommonJS package.
  send: undefined,
  loadPackage: undefined,
  // Node's `createRequire`, for what belongs to the runner and not to the tests.
  nativeRequire: undefined,
  // Where things worth keeping between runs are kept, and a mark that changes with each install.
  cache: '',
  install: '',
  // Settings files that decided how a module was made ready, with their stamps, and how to add one.
  consulted: new Map(),
  consult: (path) => path,
  stampOf: () => '',
  // Compiled sources, for the files that follow in this process.
  compiled: new Map(),
  timers: {
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    setImmediate: globalThis.setImmediate, clearImmediate: globalThis.clearImmediate, queueMicrotask: globalThis.queueMicrotask, now: performance.now.bind(performance)
  }
});
export {HOST};
