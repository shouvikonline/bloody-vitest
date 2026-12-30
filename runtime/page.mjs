// Runs one test file inside a browser page. `browser.mjs` serves this with the file's configuration.

import {begin, describeError, runFile, unhandled} from './file.mjs';
import {pretty} from './format.mjs';
import {ask, host, printing} from './page-host.mjs';
import {engineOf, isLocator, server, timeLeft} from './page-locators.mjs';
import {metaEnv} from './page-env.mjs';
import {useModules} from './page-mocker.mjs';
import {chai, expect} from './index.mjs';
import {define} from './expect.mjs';
import {serialize, verify, whereCalled} from './snapshot.mjs';
import {current} from './state.mjs';
import {aria} from './vendor-ivya.mjs';
import {matchers} from './vendor-matchers.mjs';
import {page, userEvent} from './page-context.mjs';

const {config, message, env, info, bundle, lines} = globalThis.__bvstart;

// ---- the page's globals ----

Object.assign(__bvprocess.env, env);
globalThis.__bvenv = metaEnv;
globalThis.__bvstyle = (id, text) => {
  const style = document.createElement('style');
  style.dataset.vitest = id;
  style.textContent = text;
  document.head.append(style);
};

// A dialog would stop the page until somebody answers it.
for (const [name, value, example] of [['alert'], ['confirm', false, true], ['print'], ['prompt', null, 'your value']]) {
  globalThis[name] = (...params) => {
    const args = params.map((param) => JSON.stringify(param)).join(', ');
    console.warn(`Vitest encountered a \`${name}(${args})\` call that it cannot handle by default, so it returned \`${value}\`. Read more in https://vitest.dev/guide/browser/#thread-blocking-dialogs.
If needed, mock the \`${name}\` call manually like:

\`\`\`
import { expect, vi } from "vitest"

vi.spyOn(window, "${name}")${example ? `.mockReturnValue(${JSON.stringify(example)})` : ''}
${name}(${args})
expect(${name}).toHaveBeenCalledWith(${args})
\`\`\``);
    return value;
  };
}

// ---- console ----

const inspect = (value) => (typeof value === 'string' ? `'${value}'` : pretty(value, {escapeString: false, maxDepth: 10, singleQuote: true, quoteKeys: false, printBasicPrototype: false, compareKeys: null}));
const TEXT = {
  s: (value) => (typeof value === 'bigint' ? `${value}n` : Object.is(value, -0) ? '-0' : value !== null && typeof value === 'object' && value.toString === Object.prototype.toString ? inspect(value) : String(value)),
  d: (value) => (typeof value === 'bigint' ? `${value}n` : typeof value === 'symbol' ? 'NaN' : String(Number(value))),
  i: (value) => (typeof value === 'bigint' ? `${value}n` : String(Number.parseInt(String(value)))),
  f: (value) => String(Number.parseFloat(String(value))),
  o: inspect, O: inspect, c: () => '',
  j: (value) => JSON.stringify(value)
};
printing.format = ([first, ...rest]) => {
  if (typeof first !== 'string') return [first, ...rest].map(inspect).join(' ');
  const text = first.replace(/%[sdjifoOc%]/g, (mark) => (mark === '%%' ? '%' : rest.length === 0 ? mark : TEXT[mark[1]](rest.shift())));
  return [text, ...rest.map((value) => (value === null || typeof value !== 'object' ? String(value) : inspect(value)))].join(' ');
};

// ---- expect.element ----

expect.extend(matchers);
expect.element = (target, options) => {
  if (target != null && !(target instanceof HTMLElement) && !(target instanceof SVGElement) && !isLocator(target)) {
    throw new Error(`Invalid element or locator: ${target}. Expected an instance of HTMLElement, SVGElement or Locator, received ${typeof target}`);
  }
  const timeout = options?.timeout ?? config.expect?.poll?.timeout ?? timeLeft();
  const deadline = timeout === undefined ? undefined : host.timers.now() + timeout;
  return expect.poll((_, {name, isNot}) => {
    if (!isLocator(target)) return target;
    if (isNot && name === 'toBeInTheDocument') return target.query();
    if (name === 'toHaveLength') return target.elements();
    return target.findElement({...options, timeout: deadline === undefined ? undefined : Math.max(deadline - host.timers.now() - 20, 0)});
  }, {...options, timeout});
};

define('toMatchFileSnapshot', async function (file) {
  const {test} = this.flags;
  const text = typeof this._obj === 'string' ? this._obj : serialize(this._obj);
  const {update} = current.snapshot;
  const {saved, wrote} = await ask('fileSnapshot', {file, text, update});
  if (saved === text) return void current.snapshot.tally('matched', test?.id);
  if (wrote) return void current.snapshot.tally(saved === undefined ? 'added' : 'updated', test?.id);
  current.snapshot.tally('unmatched', test?.id);
  throw Object.assign(new chai.AssertionError(`Snapshot \`${file}\` mismatched`), {actual: text, expected: saved, showDiff: saved !== undefined});
});

// What assistive technology sees of an element, as a tree. A kept one may leave parts out.
function treeOf(element) {
  if (isLocator(element)) element = element.element();
  if (!(element instanceof Element)) throw new TypeError('aria adapter expects an Element');
  const tree = aria.generateAriaTree(element);
  return {shown: aria.renderAriaTree(tree), fits: (expected) => aria.matchAriaTree(tree, aria.parseAriaTemplate(expected)).pass};
}
define('toMatchAriaSnapshot', function (message) {
  verify(this, {message, ...treeOf(this._obj)});
});
define('toMatchAriaInlineSnapshot', function (inline, message) {
  verify(this, {inline, message, matcher: 'toMatchAriaInlineSnapshot', stack: whereCalled(this), ...treeOf(this._obj)});
});
define('toMatchScreenshot', () => {
  throw new Error('toMatchScreenshot() is not supported yet. page.screenshot() saves a picture without comparing it.');
});

// ---- running ----

addEventListener('error', (event) => {
  if (event.error != null) unhandled('Error', event.error);
});
addEventListener('unhandledrejection', (event) => {
  unhandled('Unhandled Rejection', event.reason);
});

// Where the bundle's lines come from, when tests are chosen by line.
if (lines) host.lineOf = (line) => lines[line];
Object.assign(server, info);
server.config = {...config, browser: {name: info.browser, headless: true, viewport: {width: 414, height: 896}, ...config.browser, locators: {testIdAttribute: 'data-testid', exact: true, errorFormat: 'all', ...config.browser?.locators}}};
// Locators take their defaults from the engine, so it has to be there before any test makes one.
engineOf();
begin(config);
current.afterTry = () => userEvent.cleanup();

const failed = (error) => host.send({t: 'file', root: {kind: 'suite', name: '', state: 'fail', errors: [describeError(error)], tasks: []}, timing: {}, snapshot: null, files: []});
const CLEANUP = Symbol.for('vitest:component-cleanup');
try {
  useModules(await import(bundle));
  await runFile(message);
  await page[CLEANUP]?.();
  await userEvent.cleanup();
} catch (error) {
  failed(error);
}
ask('done');
