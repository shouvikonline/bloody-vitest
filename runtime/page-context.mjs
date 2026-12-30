// What `import ... from 'vitest/browser'` gives a test.

import {action, createKeyboard, forms, pointer} from './page-actions.mjs';
import {ask, onEvent} from './page-host.mjs';
import {FINDERS, Locator, isLocator, locatorFor, server, utils} from './page-locators.mjs';
import {current} from './state.mjs';
import {
  getByAltTextSelector, getByLabelSelector, getByPlaceholderSelector, getByRoleSelector, getByTestIdSelector, getByTextSelector, getByTitleSelector
} from './vendor-ivya.mjs';

const start = (selector, frame) => new Locator(selector, undefined, frame);
const finders = (frame) => ({
  getByRole: (role, options) => start(getByRoleSelector(role, options), frame),
  getByLabelText: (text, options) => start(getByLabelSelector(text, options), frame),
  getByTestId: (id) => start(getByTestIdSelector(server.config.browser.locators.testIdAttribute ?? 'data-testid', id), frame),
  getByAltText: (text, options) => start(getByAltTextSelector(text, options), frame),
  getByPlaceholder: (text, options) => start(getByPlaceholderSelector(text, options), frame),
  getByText: (text, options) => start(getByTextSelector(text, options), frame),
  getByTitle: (text, options) => start(getByTitleSelector(text, options), frame)
});

const shots = new Map();
// `<suite> <test>`, with a number for each picture a test takes.
function shotName(test) {
  const count = (shots.get(test.fullTestName) ?? 0) + 1;
  shots.set(test.fullTestName, count);
  return `${test.fullTestName.replaceAll(' > ', ' ').replace(/[^a-z0-9]/gi, '-')}-${count}.png`;
}

export const page = {
  ...finders(),
  elementLocator: (element) => locatorFor(element),
  frameLocator: (iframe) => finders(iframe),
  viewport: (width, height) => ask('viewport', {width, height}),
  screenshot(options = {}) {
    const {test} = current;
    if (!test) throw new Error('Cannot take a screenshot outside of a test.');
    const name = options.path ?? shotName(test);
    return action(async () => {
      const {element, save = true, base64 = false} = options;
      const box = (element ? (isLocator(element) ? await element.findElement(options) : element) : document.documentElement).getBoundingClientRect();
      const clip = element ? {x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height} : {x: 0, y: 0, width: innerWidth, height: Math.max(innerHeight, Math.ceil(document.documentElement.scrollHeight))};
      const {path, data} = await ask('screenshot', {name, isPath: options.path !== undefined, clip, save});
      return save ? (base64 ? {path, base64: data} : path) : data;
    });
  },
  // Vitest's traces are not recorded, so a mark only runs what it is around.
  mark: async (_, body) => (typeof body === 'function' ? body() : undefined),
  extend(methods) {
    for (const key of Reflect.ownKeys(methods)) page[key] = typeof methods[key] === 'function' ? methods[key].bind(page) : methods[key];
    return page;
  }
};

function createUserEvent() {
  const {cleanup, keyboard, pointer: point, type, tab} = createKeyboard();
  return {
    ...pointer, ...forms, pointer: point, keyboard, type, tab, cleanup,
    setup: createUserEvent,
    dragAndDrop: pointer.dropTo,
    copy: () => keyboard('{ControlOrMeta>}c{/ControlOrMeta}'),
    cut: () => keyboard('{ControlOrMeta>}x{/ControlOrMeta}'),
    paste: () => keyboard('{ControlOrMeta>}v{/ControlOrMeta}')
  };
}
export const userEvent = createUserEvent();

// Reading files and the like happens in the worker, as does a project's own `browser.commands`.
export const commands = new Proxy({}, {get: (_, name) => (typeof name === 'string' && name !== 'then' ? (...args) => ask('command', name, args) : undefined)});
server.commands = commands;

const heard = new Map();
onEvent(({cdp: method, params}) => {
  for (const listener of heard.get(method) ?? []) listener(params);
});
const session = {
  send: (method, params) => ask('cdp', method, params),
  on: (method, listener) => (heard.has(method) ? heard.get(method).add(listener) : heard.set(method, new Set([listener])), void ask('listen', method), session),
  off: (method, listener) => (heard.get(method)?.delete(listener), session),
  once: (method, listener) => {
    const once = (params) => (session.off(method, once), listener(params));
    return session.on(method, once);
  }
};
export const cdp = () => session;

export const locators = {
  createElementLocators: utils.getElementLocatorSelectors,
  extend(methods) {
    for (const [name, make] of Object.entries(methods)) {
      FINDERS.push(name);
      Locator.prototype[name] = function (...args) {
        const found = make.apply(this, args);
        return typeof found === 'string' ? this.locator(found) : found;
      };
      page[name] = (...args) => {
        const found = make.apply(page, args);
        return typeof found === 'string' ? start(found) : found;
      };
    }
  }
};

export {server, utils};
