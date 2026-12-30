// Finding elements, as vitest does: `ivya` is the library behind its locators and error messages.

import {HOST, host} from './page-host.mjs';
import {current} from './state.mjs';
import {timers} from './timers.mjs';
import {
  Ivya, aria, asLocator, getByAltTextSelector, getByLabelSelector, getByPlaceholderSelector, getByRoleSelector, getByTestIdSelector, getByTextSelector, getByTitleSelector
} from './vendor-ivya.mjs';
import {pretty} from './format.mjs';

const {now, setTimeout: later} = host.timers;
export const LOCATOR = Symbol.for('$$vitest:locator');

// What tests can read about where they run. `page.mjs` fills in the configuration.
export const server = {platform: '', version: '', provider: 'playwright', browser: 'chromium', config: {browser: {name: 'chromium', locators: {}}}, commands: {}};

let engine;
const locatorSettings = () => server.config.browser.locators;
export const engineOf = () => (engine ??= Ivya.create({browser: 'chromium', exact: locatorSettings().exact ?? true, testIdAttribute: locatorSettings().testIdAttribute ?? 'data-testid'}));

// What is left of the running test's time, less a moment to report.
export const timeLeft = () => (current.test?.deadline === undefined ? undefined : Math.max(0, current.test.deadline - now() - 100));

const sleep = (ms) => new Promise((resolve) => later(resolve, ms));
const PAUSES = [0, 20, 50, 100, 100, 500];

// Repeats `look` until it gives something, with growing pauses, moving fake timers along.
export async function until(timeout, look) {
  const start = now();
  for (let i = 0; ; i++) {
    const last = timeout !== undefined && now() - start >= timeout;
    const found = await look(last);
    if (found !== undefined || last) return found;
    const pause = Math.min(PAUSES[Math.min(i, PAUSES.length - 1)], timeout === undefined ? Infinity : Math.max(0, timeout - (now() - start)));
    if (timers.isFakeTimers()) timers.advanceTimersByTime(pause);
    await sleep(pause);
  }
}

const escaped = (text) => (typeof text === 'string' ? `${JSON.stringify(text)}i` : text.unicode || text.unicodeSets ? String(text) : String(text).replace(/(^|[^\\])(\\\\)*(["'`])/g, '$1$2\\$3').replace(/>>/g, '\\>\\>'));

export class Locator {
  #parsed;
  // `frame` finds the iframe to look in, for locators that do not start at the page.
  constructor(selector, container, frame) {
    this.selector = selector;
    Object.defineProperties(this, {_container: {value: container}, _frame: {value: frame}, [LOCATOR]: {value: LOCATOR}});
  }
  locator(selector) {
    return new Locator(this.selector ? `${this.selector} >> ${selector}` : selector, this._container, this._frame);
  }
  #query(all) {
    this.#parsed ??= engineOf().parseSelector(this.selector);
    const root = this._frame ? this._frame.query()?.contentDocument?.documentElement : document.documentElement;
    if (!root) return all ? [] : null;
    return all ? engineOf().querySelectorAll(this.#parsed, root) : engineOf().querySelector(this.#parsed, root, true);
  }

  getByRole = (role, options) => this.locator(getByRoleSelector(role, options));
  getByAltText = (text, options) => this.locator(getByAltTextSelector(text, options));
  getByLabelText = (text, options) => this.locator(getByLabelSelector(text, options));
  getByPlaceholder = (text, options) => this.locator(getByPlaceholderSelector(text, options));
  getByTestId = (id) => this.locator(getByTestIdSelector(locatorSettings().testIdAttribute ?? 'data-testid', id));
  getByText = (text, options) => this.locator(getByTextSelector(text, options));
  getByTitle = (text, options) => this.locator(getByTitleSelector(text, options));

  filter({hasText, hasNotText, has, hasNot} = {}) {
    const parts = [
      hasText && `internal:has-text=${escaped(hasText)}`, hasNotText && `internal:has-not-text=${escaped(hasNotText)}`,
      has && `internal:has=${JSON.stringify(has.selector)}`, hasNot && `internal:has-not=${JSON.stringify(hasNot.selector)}`
    ].filter(Boolean);
    if (parts.length === 0) throw new Error('Locator.filter expects at least one filter. None provided.');
    return this.locator(parts.join(' >> '));
  }
  and = (other) => this.locator(`internal:and=${JSON.stringify(other.selector)}`);
  or = (other) => this.locator(`internal:or=${JSON.stringify(other.selector)}`);
  nth = (index) => this.locator(`nth=${index}`);
  first = () => this.nth(0);
  last = () => this.nth(-1);

  query() {
    return this.#query(false);
  }
  elements() {
    return this.#query(true);
  }
  element() {
    const found = this.query();
    if (!found) throw elementError(this, this._container);
    return found;
  }
  all() {
    return this.elements().map(locatorFor);
  }
  get length() {
    return this.elements().length;
  }
  async findElement({timeout = timeLeft(), strict = true} = {}) {
    const found = await until(timeout, () => {
      const elements = this.elements();
      if (elements.length > 1 && strict) throw notStrict(this, elements);
      return elements[0];
    });
    if (!found) throw elementError(this, this._container);
    return found;
  }

  asLocator() {
    return (this._frame ? `${this._frame.asLocator()}.contentFrame().` : '') + asLocator('javascript', this.selector);
  }
  serialize() {
    return {selector: this.selector, locator: this.asLocator()};
  }
  toJSON() {
    return this.serialize();
  }
  toString() {
    return this.selector;
  }
  mark = async () => {};
}

export const isLocator = (value) => Boolean(value) && typeof value === 'object' && LOCATOR in value;
export const locatorFor = (value) => (isLocator(value) ? value : new Locator(engineOf().generateSelectorSimple(value), value));

export function notStrict(locator, elements) {
  const shown = elements.slice(0, 10).map((element, i) => `\n    ${i + 1}) ${engineOf().previewNode(element)} aka ${asLocator('javascript', engineOf().generateSelectorSimple(element))}`);
  return new Error(`strict mode violation: ${locator.asLocator()} resolved to ${elements.length} elements:${shown.join('')}${elements.length > 10 ? '\n    ...' : ''}\n`);
}

// ---- showing the page ----

let defaults = {};
const filterOf = (filter) => (typeof filter === 'string' ? (node) => node.nodeType !== 8 && !(node.nodeType === 1 && node.matches(filter)) : filter);

// A copy without the nodes a filter leaves out, or the blanks around them.
function filtered(node, keep) {
  const copy = node.cloneNode(false);
  for (const child of node.childNodes) if (keep(child) && !(child.nodeType === 3 && child.data.trim() === '')) copy.append(filtered(child, keep));
  return copy;
}

export function prettyDOM(dom, maxLength = defaults.maxLength ?? 7000, options = {}) {
  if (maxLength === 0) return '';
  dom ??= document.body;
  if (isLocator(dom)) dom = dom.element();
  if (typeof dom !== 'object' || !dom.outerHTML) throw new TypeError(`Expecting a valid DOM element, but got ${typeof dom === 'object' ? dom.constructor.name : typeof dom}.`);
  const {filterNode, highlight: _, maxLength: __, ...rest} = {...defaults, ...options};
  const shown = filterNode ? filtered(dom, filterOf(filterNode)) : dom;
  // Less deep until it fits.
  let depth = rest.maxDepth ?? Infinity;
  let text = pretty(shown, {escapeString: false, ...rest});
  while (text.length >= maxLength && depth > 1) text = pretty(shown, {escapeString: false, ...rest, maxDepth: (depth = Math.floor(Math.min(depth, 4095) / 2))});
  return dom.outerHTML.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

export function elementError(target, container = document.body) {
  const shown = server.config.browser.locators.errorFormat ?? 'all';
  const tree = () => `ARIA tree:\n${aria.renderAriaTree(aria.generateAriaTree(container))}`;
  const html = () => prettyDOM(container);
  const text = shown === 'aria' ? tree() : shown === 'all' ? `${tree()}\n\nHTML:\n${html()}` : html();
  return Object.assign(new Error(`Cannot find element with locator: ${typeof target === 'string' ? asLocator('javascript', target) : target.asLocator()}\n\n${text}`), {name: 'VitestBrowserElementError'});
}

export const utils = {
  aria, prettyDOM, getElementError: elementError,
  debug: (dom, ...rest) => [dom].flat().forEach((one) => console.log(prettyDOM(one, ...rest))),
  configurePrettyDOM: (options) => void (defaults = options),
  getElementLocatorSelectors(element) {
    const own = locatorFor(element);
    return Object.fromEntries(FINDERS.map((name) => [name, (...args) => own[name](...args)]));
  }
};

export const FINDERS = ['getByAltText', 'getByLabelText', 'getByPlaceholder', 'getByRole', 'getByTestId', 'getByText', 'getByTitle'];
export {HOST};
