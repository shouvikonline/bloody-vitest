// What a test does to the page. An element is found, waited for and brought into view here; the
// worker then sends the mouse and keyboard events through the browser, so they are trusted.

import {ask, host} from './page-host.mjs';
import {Locator, isLocator, locatorFor, notStrict, timeLeft, until} from './page-locators.mjs';
import {current} from './state.mjs';
import {timers} from './timers.mjs';
import {getAriaDisabled} from './vendor-ivya.mjs';

const {requestAnimationFrame} = globalThis;
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

// ---- waiting ----

// Something a test has to await. It starts when awaited, so one that is not cannot fail unseen.
class Action {
  #run;
  #promise;
  #origin = new Error('STACK_TRACE_ERROR');
  constructor(run) {
    this.#run = run;
    current.test?.unawaited.push(() => {
      if (this.#promise) return;
      throw this.#placed(new Error('The call was not awaited. This method is asynchronous and must be awaited; otherwise, the call will not start to avoid unhandled rejections.'));
    });
  }
  #placed(error) {
    error.stack = this.#origin.stack.replace('STACK_TRACE_ERROR', () => error.message).replace(/^Error/, () => error.name);
    return error;
  }
  #start() {
    return (this.#promise ??= moving(this.#run()).catch((error) => {
      throw error instanceof Error ? this.#placed(error) : error;
    }));
  }
  then(...handlers) {
    return this.#start().then(...handlers);
  }
  catch(handler) {
    return this.#start().catch(handler);
  }
  finally(handler) {
    return this.#start().finally(handler);
  }
  get [Symbol.toStringTag]() {
    return 'Action';
  }
}
export const action = (run) => new Action(run);

// The browser waits in real time, so a page on fake timers has to be moved along.
function moving(promise) {
  if (!timers.isFakeTimers()) return promise;
  const ticker = host.timers.setInterval(() => timers.isFakeTimers() && timers.advanceTimersByTime(50), 50);
  return promise.finally(() => host.timers.clearInterval(ticker));
}

const isVisible = (element) => {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility === 'visible';
};
const isEditable = (element) => !element.readOnly && element.getAttribute('aria-readonly') !== 'true';
const CHECKS = {
  visible: (element) => !isVisible(element) && 'element is not visible',
  enabled: (element) => getAriaDisabled(element) && 'element is not enabled',
  editable: (element) => !isEditable(element) && 'element is not editable',
  // Only something that is animated can still be moving.
  stable: async (element) => {
    if (document.getAnimations().length === 0) return false;
    const before = element.getBoundingClientRect();
    await frame();
    const after = element.getBoundingClientRect();
    return ['x', 'y', 'width', 'height'].some((key) => before[key] !== after[key]) && 'element is not stable';
  }
};

// The one element a locator stands for, once it is in a state to act on. `more` can ask for more.
export async function ready(locator, name, {timeout = timeLeft(), force = false} = {}, checks = [], more = (element) => ({element})) {
  const log = [`waiting for ${locator.asLocator()}`];
  const note = (line) => log.at(-1) !== line && log.push(line);
  const found = await until(timeout, async () => {
    const elements = locator.elements();
    if (elements.length > 1) throw new Error(`locator.${name}: Error: ${notStrict(locator, elements).message.replaceAll(', exact: false', '')}`);
    const [element] = elements;
    if (!element) return undefined;
    if (!force) {
      for (const check of checks) {
        const problem = await CHECKS[check](element);
        if (problem) return void note(problem);
      }
    }
    const result = await more(element, force);
    return typeof result === 'string' ? void note(result) : result;
  });
  if (!found) throw Object.assign(new Error(`locator.${name}: Timeout ${timeout}ms exceeded.\nCall log:\n${log.map((line) => `  - ${line}`).join('\n')}\n`), {name: 'TimeoutError'});
  return found;
}

// ---- where to point ----

function deepest(x, y) {
  let found = document.elementFromPoint(x, y);
  while (found?.shadowRoot) {
    const inner = found.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === found) break;
    found = inner;
  }
  return found;
}
const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? node.getRootNode().host ?? null;
const contains = (outer, inner) => {
  for (let at = inner; at; at = parentOf(at)) if (at === outer) return true;
  return false;
};

// The offset of an element's own document inside the page.
function offsetOf(element) {
  let [x, y] = [0, 0];
  for (let view = element.ownerDocument.defaultView; view.frameElement && view !== window; view = view.parent) {
    const box = view.frameElement.getBoundingClientRect();
    x += box.x + view.frameElement.clientLeft;
    y += box.y + view.frameElement.clientTop;
  }
  return {x, y};
}

const pointAt = ({position} = {}) => async (element, force) => {
  const spot = () => {
    const box = element.getClientRects()[0] ?? element.getBoundingClientRect();
    return position ? {x: box.x + position.x, y: box.y + position.y} : {x: box.x + box.width / 2, y: box.y + box.height / 2};
  };
  const {innerWidth, innerHeight} = element.ownerDocument.defaultView;
  const isInside = ({x, y}) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  let at = spot();
  if (!isInside(at)) {
    element.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
    at = spot();
    if (!isInside(at)) return 'element is outside of the viewport';
  }
  if (!force && element.ownerDocument === document) {
    const hit = deepest(at.x, at.y);
    const label = hit?.closest?.('label');
    if (!hit || !(contains(element, hit) || label?.control === element)) return `${hit ? describe(hit) : 'nothing'} intercepts pointer events`;
  }
  const offset = offsetOf(element);
  return {element, x: at.x + offset.x, y: at.y + offset.y};
};
const describe = (element) => {
  const copy = element.cloneNode(false);
  if (element.childNodes.length > 0) copy.textContent = element.children.length > 0 ? '…' : element.textContent.trim().slice(0, 50);
  return copy.outerHTML;
};

// ---- mouse ----

const click = (name, count) => (target, options = {}) =>
  action(async () => {
    const {x, y} = await ready(locatorFor(target), name, options, ['visible', 'enabled', 'stable'], pointAt(options));
    if (!options.trial) await ask('click', {x, y, count: options.clickCount ?? count, button: options.button ?? 'left', delay: options.delay ?? 0, modifiers: options.modifiers ?? [], detailed: count > 1});
  });

const DELTAS = {up: {y: -100}, down: {y: 100}, left: {x: -100}, right: {x: 100}};

export const pointer = {
  click: click('click', 1),
  dblClick: click('dblclick', 2),
  tripleClick: click('click', 3),
  hover: (target, options = {}) =>
    action(async () => {
      const {x, y} = await ready(locatorFor(target), 'hover', options, ['visible', 'stable'], pointAt(options));
      await ask('move', {x, y, modifiers: options.modifiers ?? []});
    }),
  unhover: (_, options = {}) => action(() => ask('move', {x: innerWidth / 2, y: Math.min(innerHeight, document.documentElement.scrollHeight) - 1, modifiers: options.modifiers ?? []})),
  wheel: (target, options) =>
    action(async () => {
      const {x, y} = await ready(locatorFor(target), 'wheel', options, ['visible', 'stable'], pointAt());
      const {x: dx = 0, y: dy = 0} = options.delta ?? DELTAS[options.direction];
      for (let i = 0; i < (options.times ?? 1); i++) await ask('wheel', {x, y, dx, dy});
      await frame();
    }),
  dropTo: (source, target, options = {}) =>
    action(async () => {
      const from = await ready(locatorFor(source), 'dragAndDrop', options, ['visible', 'stable'], pointAt({position: options.sourcePosition}));
      await ask('press', {x: from.x, y: from.y});
      // Bringing the target into view can move the page under the pointer.
      const to = await ready(locatorFor(target), 'dragAndDrop', options, ['visible', 'stable'], pointAt({position: options.targetPosition}));
      await ask('release', {from: {x: from.x, y: from.y}, x: to.x, y: to.y, steps: options.steps ?? 1});
    })
};

// ---- forms ----

const TYPED = new Set(['', 'email', 'number', 'password', 'search', 'tel', 'text', 'url']);
const SET = new Set(['color', 'date', 'time', 'datetime-local', 'month', 'range', 'week']);
const changed = (element) => {
  element.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
  element.dispatchEvent(new Event('change', {bubbles: true}));
};
const fieldOf = (element) => (element instanceof HTMLLabelElement && element.control) || element;

function selectAll(element) {
  if (element.select) return element.select();
  const range = document.createRange();
  range.selectNodeContents(element);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

async function fillNow(target, name, text, options) {
  const {element} = await ready(locatorFor(target), name, options, ['visible', 'enabled', 'editable'], (found) => ({element: fieldOf(found)}));
  const refuse = (why) => {
    throw new Error(`locator.${name}: Error: ${why}`);
  };
  if (element instanceof HTMLInputElement) {
    const type = element.type.toLowerCase();
    if (SET.has(type)) {
      element.focus();
      element.value = text;
      if (element.value !== text) refuse('Malformed value');
      return changed(element);
    }
    if (!TYPED.has(type)) refuse(`Input of type "${type}" cannot be filled`);
    if (type === 'number' && Number.isNaN(Number(text.trim()))) refuse('Cannot type text into input[type=number]');
  } else if (!(element instanceof HTMLTextAreaElement) && !element.isContentEditable) {
    refuse('Element is not an <input>, <textarea>, <select> or [contenteditable] and does not have a role allowing [aria-readonly]');
  }
  element.focus();
  selectAll(element);
  await ask('keys', text === '' ? [{press: 'Delete'}] : [{insert: text}]);
}

const textOf = (option) => option.label || option.textContent.trim();
async function selectNow(target, values, options) {
  const wanted = await Promise.all([values].flat().map(async (value) => (typeof value === 'string' ? value : isLocator(value) ? value.findElement() : value)));
  const {select, chosen} = await ready(locatorFor(target), 'selectOption', options, ['visible', 'enabled'], (found) => {
    const element = fieldOf(found);
    if (!(element instanceof HTMLSelectElement)) throw new Error('locator.selectOption: Error: Element is not a <select> element');
    const matching = wanted.map((value) => [...element.options].find((option) => (typeof value === 'string' ? option.value === value || textOf(option) === value : option === value)));
    return matching.every(Boolean) ? {select: element, chosen: matching} : 'did not find some options';
  });
  select.focus();
  if (!select.multiple) chosen.splice(0, chosen.length - 1);
  for (const option of select.options) option.selected = chosen.includes(option);
  changed(select);
}

async function uploadNow(target, files, options) {
  const list = await Promise.all([files].flat().map(async (file) => {
    if (typeof file !== 'string') return file;
    const {base64, name, type} = await ask('readUpload', file);
    return new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, {type});
  }));
  const {element} = await ready(locatorFor(target), 'setInputFiles', options, [], (found) => ({element: fieldOf(found)}));
  if (!(element instanceof HTMLInputElement) || element.type !== 'file') throw new Error('locator.setInputFiles: Error: Node is not an HTMLInputElement of type "file"');
  if (list.length > 1 && !element.multiple) throw new Error('locator.setInputFiles: Error: Non-multiple file input can only accept single file');
  const data = new DataTransfer();
  for (const file of list) data.items.add(file);
  element.files = data.files;
  changed(element);
}

export const forms = {
  fill: (target, text, options) => action(() => fillNow(target, 'fill', String(text), options)),
  clear: (target, options) => action(() => fillNow(target, 'clear', '', options)),
  selectOptions: (target, values, options) => action(() => selectNow(target, values, options)),
  upload: (target, files, options) => action(() => uploadNow(target, files, options))
};

// ---- keyboard ----

// user-event's notation: `{Enter}` or `[Enter]`, `{Shift>}` to hold, `{/Shift}` to let go, `{a>3}` to
// repeat, `{{` for a brace.
function parseKeys(text) {
  const steps = [];
  for (let i = 0; i < text.length; ) {
    const open = text[i];
    const close = {'{': '}', '[': ']'}[open];
    if (!close) {
      const char = String.fromCodePoint(text.codePointAt(i));
      steps.push({key: char, times: 1, release: true});
      i += char.length;
      continue;
    }
    if (text[i + 1] === open) {
      steps.push({key: open, times: 1, release: true});
      i += 2;
      continue;
    }
    const end = text.indexOf(close, i + 2);
    const inner = end < 0 ? null : /^(\/)?(.+?)(?:>(\d*)(\/)?|(\/))?$/s.exec(text.slice(i + 1, end));
    if (!inner) throw new Error(`Expected key descriptor but found "" in "${text}"`);
    const [, up, key, count, thenUp] = inner;
    if (up) steps.push({key, up: true});
    else steps.push({key, times: Number(count || 1), release: count === undefined || thenUp !== undefined, isCode: open === '['});
    i = end + 1;
  }
  return steps;
}

const MOUSE = {MouseLeft: 'left', MouseRight: 'right', MouseMiddle: 'middle'};

export function createKeyboard() {
  let held = [];
  let place = {};
  // Moves the pointer, and presses mouse buttons and keys there: `{target, coords, keys}`.
  async function point(input) {
    for (const step of [input].flat()) {
      const {keys, ...where} = typeof step === 'string' ? {keys: step} : step;
      if (where.target || where.coords) place = where;
      const coords = place.coords && {x: place.coords.x ?? 0, y: place.coords.y ?? 0};
      const at = place.target ? await ready(locatorFor(place.target), 'hover', {}, ['visible', 'stable'], pointAt({position: coords})) : (coords ?? {x: 0, y: 0});
      const {x, y} = at;
      if (place.target || coords) await ask('move', {x, y, modifiers: []});
      let clicks = 0;
      for (const {key, up, times, release} of parseKeys(keys ?? '')) {
        const button = MOUSE[key];
        if (!button) await play(up ? `{/${key}}` : `{${key}>${times}${release ? '/' : ''}}`, () => document.activeElement, false);
        else if (up) await ask('release', {x, y, button});
        else for (let i = 0; i < times; i++) await ask('press', {x, y, button, count: release ? ++clicks : 1, andRelease: release});
      }
    }
  }
  async function play(text, whole, letGo) {
    const events = [];
    const flush = async () => {
      if (events.length > 0) await ask('keys', events.splice(0));
    };
    for (const {key, up, times, release, isCode} of parseKeys(text)) {
      if (held.includes(key)) {
        events.push({up: key, isCode});
        held = held.filter((one) => one !== key);
      }
      if (up) continue;
      if (key === 'selectall') {
        await flush();
        selectAll(whole());
        continue;
      }
      for (let i = 0; i < times; i++) events.push({down: key, isCode});
      if (release) events.push({up: key, isCode});
      else held.push(key);
    }
    if (letGo) for (const key of held.splice(0)) events.push({up: key});
    await flush();
  }
  return {
    pointer: (input) => action(() => point(input)),
    keyboard: (text) => action(() => play(text, () => document.activeElement, false)),
    type: (target, text, {skipClick = false, skipAutoClose = false, ...options} = {}) =>
      action(async () => {
        const {element} = await ready(locatorFor(target), 'type', options, []);
        if (!skipClick) element.focus();
        await play(text, () => element, !skipAutoClose);
      }),
    tab: ({shift = false} = {}) => action(() => ask('keys', shift ? [{down: 'Shift'}, {press: 'Tab'}, {up: 'Shift'}] : [{press: 'Tab'}])),
    cleanup: () => action(() => play('', () => document.body, true))
  };
}

for (const [name, run] of Object.entries({...pointer, ...forms})) {
  Locator.prototype[name] = function (...args) {
    return run(this, ...args);
  };
}
