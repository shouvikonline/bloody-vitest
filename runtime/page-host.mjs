// `host.mjs` inside a browser page: messages leave through a binding the worker added, and what needs
// an answer gets it when the worker calls `__bvanswer`.

export const HOST = Symbol.for('bvitest.host');

// The runtime's own `process`, which is only an environment.
globalThis.__bvprocess = {env: {}};
// Where bundled code puts the result of a call it returns; see `browser-build.mjs`.
globalThis.__bvresult = undefined;

const post = globalThis.__bvpost;
const waiting = new Map();
const listeners = new Set();
let nextId = 1;

globalThis.__bvanswer = (id, value, error) => {
  const {resolve, reject} = waiting.get(id);
  waiting.delete(id);
  if (error) reject(Object.assign(new Error(error.message), {name: error.name ?? 'Error'}));
  else resolve(value);
};
globalThis.__bvevent = (event) => {
  for (const listener of listeners) listener(event);
};

export function ask(method, ...args) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, {resolve, reject});
    post(JSON.stringify({ask: method, id, args}));
  });
}
export const onEvent = (listener) => void listeners.add(listener);

// A turn of the event loop without the delay browsers add to nested timeouts.
const channel = new MessageChannel();
const immediates = new Map();
channel.port1.onmessage = ({data}) => {
  const run = immediates.get(data);
  immediates.delete(data);
  run?.();
};
const bound = Object.fromEntries(['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'].map((name) => [name, globalThis[name].bind(globalThis)]));

export const host = {
  send: (message) => post(JSON.stringify({send: message})),
  hasRealm: true,
  isPage: true,
  // A browser announces an unhandled rejection a turn or two later.
  async settle() {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => bound.setTimeout(resolve, 0));
  },
  timers: {
    ...bound,
    setImmediate(run, ...args) {
      const id = nextId++;
      immediates.set(id, () => run(...args));
      channel.port2.postMessage(id);
      return id;
    },
    clearImmediate: (id) => void immediates.delete(id),
    now: performance.now.bind(performance)
  }
};

const unavailable = (name) => () => {
  throw new Error(`node:${name} is not available in a browser.`);
};
export const builtin = (name) => (name === 'console' ? {Console: PageConsole} : new Proxy({}, {get: () => unavailable(name)}));

// `format` is set by `page.mjs`, which can load the printer.
export const printing = {format: (args) => args.join(' ')};

// The page's console, passing on what is written. The browser's own still gets it, for its tools.
class PageConsole {
  constructor({stdout, stderr}) {
    const own = globalThis.console;
    const timers = new Map();
    const counts = new Map();
    const out = (stream, text) => stream.write(`${text}\n`);
    const both = (name, stream) => (...args) => {
      // React says this in every top-level page of a Chrome.
      if (/^%cDownload the React DevTools/.test(args[0])) return;
      own[name]?.(...args);
      out(stream, printing.format(args));
    };
    for (const name of Object.keys(own)) if (typeof own[name] === 'function') this[name] = own[name].bind(own);
    for (const name of ['log', 'info', 'debug', 'dirxml', 'group', 'groupCollapsed', 'table']) this[name] = both(name, stdout);
    for (const name of ['warn', 'error']) this[name] = both(name, stderr);
    Object.assign(this, {
      dir: (item) => out(stdout, printing.format([item])),
      trace: (...args) => out(stderr, `${printing.format(args)}\n${new Error('Trace').stack.split('\n').slice(2).join('\n')}`),
      assert: (value, ...args) => void (value || out(stderr, printing.format(typeof args[0] === 'string' ? [`Assertion failed: ${args[0]}`, ...args.slice(1)] : ['Assertion failed', ...args]))),
      time: (label = 'default') => void timers.set(label, performance.now()),
      timeLog: (label = 'default') => out(...(timers.has(label) ? [stdout, `${label}: ${performance.now() - timers.get(label)} ms`] : [stderr, `Timer "${label}" does not exist`])),
      timeEnd: (label = 'default') => (this.timeLog(label), void timers.delete(label)),
      count: (label = 'default') => (counts.set(label, (counts.get(label) ?? 0) + 1), out(stdout, `${label}: ${counts.get(label)}`)),
      countReset: (label = 'default') => void counts.set(label, 0)
    });
  }
}
