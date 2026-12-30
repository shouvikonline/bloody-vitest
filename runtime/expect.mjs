// `expect`: the assertion object, every matcher, and the error shape the host turns into a diff.

import {
  AsymmetricMatcher, LOOSE, STRICT, asymmetric, customMatcher, customTesters, equals, isAsymmetric, isError, iterableEquality, relevantSubset, subsetEquality
} from './equals.mjs';
import {difference, differenceBody, differenceOrLabels} from './difference.mjs';
import {brief, display, inline, pretty} from './format.mjs';
import {isMockFunction} from './spy.mjs';
import {current, realTimers} from './state.mjs';
import {timers} from './timers.mjs';

export class AssertionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'AssertionError';
    Object.assign(this, details);
  }
}

const customMatchers = new Map();

export class Assertion {
  constructor(value, message, test, flags = {}) {
    Object.defineProperties(this, {
      _obj: {value, writable: true},
      flags: {value: {message, test, ...flags}}
    });
  }

  variant(flags) {
    return new Assertion(this._obj, this.flags.message, this.flags.test, {...this.flags, ...flags});
  }

  render(template, expected, actual) {
    const text = template
      .replace(/#\{this\}/g, () => display(this._obj))
      .replace(/#\{act\}/g, () => display(actual))
      .replace(/#\{exp\}/g, () => display(expected));
    return this.flags.message ? `${this.flags.message}: ${text}` : text;
  }

  assert(pass, yes, no, expected, ...rest) {
    if (Boolean(pass) !== Boolean(this.flags.negate)) return this;
    const [actual = rest.length > 0 ? undefined : this._obj, showDiff = expected !== undefined || rest.length > 0] = rest;
    throw new AssertionError(this.render(this.flags.negate ? no : yes, expected, actual), {actual, expected, showDiff});
  }

  get not() {
    return this.variant({negate: !this.flags.negate});
  }
  get deep() {
    return this.variant({deep: true});
  }
  get own() {
    return this.variant({own: true});
  }
  get resolves() {
    return this.settle('resolves');
  }
  get rejects() {
    return this.settle('rejects');
  }

  settle(kind) {
    const origin = new Error(kind);
    if (this.flags.poll) throw new SyntaxError(`expect.poll() is not supported in combination with .${kind}`);
    const subject = typeof this._obj === 'function' && kind === 'rejects' ? this._obj() : this._obj;
    if (typeof subject?.then !== 'function') {
      throw new TypeError(`You must provide a Promise to expect() when using .${kind}, not '${typeof subject}'.`);
    }
    return new Assertion(subject, this.flags.message, this.flags.test, {...this.flags, promise: kind, origin});
  }
}

for (const word of ['to', 'be', 'been', 'is', 'and', 'has', 'have', 'with', 'that', 'which', 'at', 'of', 'same', 'but', 'does', 'still', 'also', 'any', 'all', 'nested', 'itself']) {
  Object.defineProperty(Assertion.prototype, word, {
    get() {
      return this;
    },
    configurable: true
  });
}

function restack(error, origin) {
  if (error instanceof Error && origin.stack) error.stack = origin.stack.replace(`Error: ${origin.message}`, `${error.name}: ${error.message}`);
  return error;
}

function softly(assertion, run) {
  const {test} = assertion.flags;
  if (!test) throw new Error('expect.soft() can only be used inside a test');
  const record = (error) => test.fail(error);
  try {
    const result = run();
    return typeof result?.then === 'function' ? result.then(undefined, record) : result;
  } catch (error) {
    return void record(error);
  }
}

function call(assertion, name, body, args) {
  const {promise, origin, soft} = assertion.flags;
  if (!promise) return soft ? softly(assertion, () => body.apply(assertion, args)) : body.apply(assertion, args);

  const unsettled = (...args) => {
    const error = new AssertionError(...args);
    error.stack = origin.stack.replace(origin.message, error.message);
    return Object.defineProperty(error, 'isPlaced', {value: true});
  };
  const settled = Promise.resolve(assertion._obj).then(
    (value) => {
      if (promise === 'rejects') throw unsettled(`promise resolved "${brief(value, 40)}" instead of rejecting`, {showDiff: true, expected: new Error('rejected promise'), actual: value});
      return value;
    },
    (reason) => {
      if (promise === 'resolves') throw unsettled(`promise rejected "${brief(reason, 40)}" instead of resolving`, {showDiff: false, cause: reason});
      return reason;
    }
  );
  const outcome = settled
    .then((value) => {
      const subject = promise === 'rejects' && /^(?:to)?throws?(?:Error)?(?:Matching(?:Inline)?Snapshot)?$/i.test(name) ? Object.assign(() => { throw value; }, {settledError: true}) : value;
      return body.apply(new Assertion(subject, assertion.flags.message, assertion.flags.test, {...assertion.flags, promise: undefined, settled: promise}), args);
    })
    .then(() => undefined, (error) => Promise.reject(error?.isPlaced ? error : restack(error, origin)));
  const label = `expect${soft ? '.soft' : ''}(actual).${promise}.${assertion.flags.negate ? 'not.' : ''}${name}(${args.length ? 'expected' : ''})`;
  return track(assertion.flags.test, soft ? outcome.catch((error) => assertion.flags.test.fail(error)) : outcome, label, origin);
}

// An async assertion nobody awaited still has to finish, and has to fail the test.
export function track(test, promise, label, origin) {
  if (!test) return promise;
  let awaited = false;
  promise = promise.finally(() => test.promises.delete(promise));
  promise.catch(() => {});
  test.promises.add(promise);
  test.unawaited.push(() => {
    if (awaited) return;
    throw restack(new Error(`Promise returned by \`${label}\` was not awaited. This assertion is asynchronous and must be awaited; otherwise, it is not guaranteed to complete before the test finishes:\n\nawait ${label}\n`), origin);
  });
  const forward = (method) => (...args) => {
    awaited = true;
    return promise[method](...args);
  };
  return {then: forward('then'), catch: forward('catch'), finally: forward('finally'), [Symbol.toStringTag]: 'Promise'};
}

export function define(names, body) {
  for (const name of [names].flat()) {
    Object.defineProperty(Assertion.prototype, name, {
      configurable: true,
      writable: true,
      value(...args) {
        return call(this, name, body, args) ?? (this.flags.promise ? undefined : this);
      }
    });
  }
}

function property(names, body) {
  for (const name of [names].flat()) {
    Object.defineProperty(Assertion.prototype, name, {
      configurable: true,
      get() {
        return call(this, name, body, []) ?? this;
      }
    });
  }
}

const numeric = (value, name) => {
  if (typeof value !== 'number' && typeof value !== 'bigint') throw new TypeError(`${name} value must be number or bigint, received "${typeof value}"`);
};

// ---- values ----

define('toBe', function (expected) {
  const actual = this._obj;
  const pass = Object.is(actual, expected);
  let hint = '';
  if (!pass) {
    const deep = equals(actual, expected, STRICT, true) ? 'toStrictEqual' : equals(actual, expected, LOOSE) ? 'toEqual' : '';
    if (deep) hint = `\n\nIf it should pass with deep equality, replace "toBe" with "${deep}"\n\nExpected: #{this}\nReceived: serializes to the same string\n`;
  }
  return this.assert(pass, `expected #{this} to be #{exp} // Object.is equality${hint}`, 'expected #{this} not to be #{exp} // Object.is equality', expected, actual);
});
define('toEqual', function (expected) {
  return this.assert(equals(this._obj, expected, LOOSE), 'expected #{this} to deeply equal #{exp}', 'expected #{this} to not deeply equal #{exp}', expected, this._obj);
});
define('toStrictEqual', function (expected) {
  return this.assert(equals(this._obj, expected, STRICT, true), 'expected #{this} to strictly equal #{exp}', 'expected #{this} to not strictly equal #{exp}', expected, this._obj);
});
define('toMatchObject', function (expected) {
  const pass = equals(this._obj, expected, [iterableEquality, subsetEquality]);
  if (pass !== Boolean(this.flags.negate)) return this;
  const {subset, stripped} = relevantSubset(this._obj, expected);
  const text = this.render(pass ? 'expected #{this} to not match object #{exp}' : 'expected #{this} to match object #{exp}', expected);
  throw new AssertionError(stripped ? `${text}\n(${stripped} matching ${stripped === 1 ? 'property' : 'properties'} omitted from actual)` : text, {showDiff: true, expected, actual: subset});
});
define('toBeTruthy', function () {
  return this.assert(this._obj, 'expected #{this} to be truthy', 'expected #{this} to not be truthy', true, this._obj);
});
define('toBeFalsy', function () {
  return this.assert(!this._obj, 'expected #{this} to be falsy', 'expected #{this} to not be falsy', false, this._obj);
});
define('toBeNaN', function () {
  return this.assert(Number.isNaN(this._obj), 'expected #{this} to be NaN', 'expected #{this} not to be NaN', NaN, this._obj);
});
define('toBeUndefined', function () {
  return this.assert(this._obj === undefined, 'expected #{this} to be undefined', 'expected #{this} not to be undefined', undefined, this._obj);
});
define('toBeNull', function () {
  return this.assert(this._obj === null, 'expected #{this} to be null', 'expected #{this} not to be null', null, this._obj);
});
define('toBeNullable', function () {
  return this.assert(this._obj == null, 'expected #{this} to be nullish', 'expected #{this} not to be nullish', null, this._obj);
});
define('toBeDefined', function () {
  return this.assert(this._obj !== undefined, 'expected #{this} to be defined', 'expected #{this} to be undefined', this._obj);
});
define('toBeTypeOf', function (expected) {
  return this.assert(typeof this._obj === expected, 'expected #{this} to be type of #{exp}', 'expected #{this} not to be type of #{exp}', expected, typeof this._obj);
});
define(['toBeInstanceOf', 'instanceof', 'instanceOf'], function (type) {
  if (typeof type !== 'function' && typeof type?.[Symbol.hasInstance] !== 'function') throw new AssertionError('The instanceof assertion needs a constructor but ' + typeof type + ' was given.');
  const name = type.name || 'an unnamed constructor';
  return this.assert(this._obj instanceof type, `expected #{this} to be an instance of ${name}`, `expected #{this} to not be an instance of ${name}`);
});
for (const [name, test, words] of [
  ['toBeGreaterThan', (a, b) => a > b, 'greater than'],
  ['toBeGreaterThanOrEqual', (a, b) => a >= b, 'greater than or equal to'],
  ['toBeLessThan', (a, b) => a < b, 'less than'],
  ['toBeLessThanOrEqual', (a, b) => a <= b, 'less than or equal to']
]) {
  define(name, function (expected) {
    const actual = this._obj;
    numeric(actual, 'actual');
    numeric(expected, 'expected');
    return this.assert(test(actual, expected), `expected ${actual} to be ${words} ${expected}`, `expected ${actual} to be not ${words} ${expected}`, expected, actual, false);
  });
}
define('toBeCloseTo', function (expected, precision = 2) {
  const infinite = this._obj === expected && Math.abs(expected) === Infinity;
  const allowed = infinite ? 0 : 10 ** -precision / 2;
  const difference = infinite ? 0 : Math.abs(this._obj - expected);
  const tail = `received difference is ${difference}, but expected ${allowed}`;
  return this.assert(infinite || difference < allowed, `expected #{this} to be close to #{exp}, ${tail}`, `expected #{this} to not be close to #{exp}, ${tail}`, expected, this._obj, false);
});
define('toMatch', function (expected) {
  const actual = this._obj;
  if (typeof actual !== 'string') throw new TypeError(`.toMatch() expects to receive a string, but got ${typeof actual}`);
  return this.assert(typeof expected === 'string' ? actual.includes(expected) : actual.match(expected), 'expected #{this} to match #{exp}', 'expected #{this} not to match #{exp}', expected, actual);
});
define('toContain', function (item) {
  const actual = this._obj;
  if (typeof actual === 'string' && typeof item === 'string') return this.assert(actual.includes(item), 'expected #{this} to contain #{exp}', 'expected #{this} not to contain #{exp}', item, actual);
  if (typeof Node !== 'undefined' && actual instanceof Node) {
    if (!(item instanceof Node)) throw new TypeError(`toContain() expected a DOM node as the argument, but got ${typeof item}`);
    return this.assert(actual.contains(item), 'expected #{this} to contain element #{exp}', 'expected #{this} not to contain element #{exp}', item, actual);
  }
  if (typeof DOMTokenList !== 'undefined' && actual instanceof DOMTokenList) {
    if (typeof item !== 'string') throw new TypeError(`class name value must be string, received "${typeof item}"`);
    const wanted = this.flags.negate ? actual.value.replace(item, '').trim() : `${actual.value} ${item}`;
    return this.assert(actual.contains(item), `expected "${actual.value}" to contain "${item}"`, `expected "${actual.value}" not to contain "${item}"`, wanted, actual.value);
  }
  const items = actual == null ? actual : Array.from(actual);
  if (!items) throw new AssertionError(this.render(`the given combination of arguments (${actual === null ? 'null' : 'undefined'} and ${typeof item}) is invalid for this assertion. You can use an array, a map, an object, a set, a string, or a weakset instead of a ${typeof item}`));
  const subject = new Assertion(items, this.flags.message, this.flags.test, this.flags);
  subject.assert(items.includes(item), `expected #{this} to include ${brief(item)}`, `expected #{this} to not include ${brief(item)}`);
  return this;
});
define('toContainEqual', function (expected) {
  return this.assert(Array.from(this._obj).some((item) => equals(item, expected, LOOSE)), 'expected #{this} to deep equally contain #{exp}', 'expected #{this} to not deep equally contain #{exp}', expected);
});
define(['toHaveLength', 'lengthOf'], function (length) {
  const actual = this._obj?.length ?? this._obj?.size;
  if (actual === undefined) throw new AssertionError(this.render("expected #{this} to have property 'length'"));
  const word = this._obj.length === undefined ? 'size' : 'length';
  return this.assert(actual === length, `expected #{this} to have a ${word} of #{exp} but got #{act}`, `expected #{this} to not have a ${word} of #{act}`, length, actual);
});

function readPath(object, path) {
  if (object != null && Object.hasOwn(Object(object), path)) return {exists: true, value: object[path]};
  const keys = Array.isArray(path) ? path.map(String) : String(path).match(/(?:\\[.[\]]|[^.[\]])+/g)?.map((key) => key.replace(/\\([.[\]])/g, '$1')) ?? [];
  let value = object;
  for (const key of keys) {
    if (value == null || !(key in Object(value))) return {exists: false};
    value = value[key];
  }
  return {exists: true, value};
}
define('toHaveProperty', function (...args) {
  const [path, expected] = args;
  if (this._obj == null) throw new TypeError(`.toHaveProperty() expects to receive a valid object, but got ${this._obj}`);
  const {exists, value} = readPath(this._obj, path);
  const name = Array.isArray(path) ? path.map((key) => String(key).replace(/([.[\]])/g, '\\$1')).join('.') : path;
  const tail = args.length === 1 ? '' : ` with value ${inline(expected, 40)}`;
  return this.assert(exists && (args.length === 1 || equals(expected, value, LOOSE)), `expected #{this} to have property "${name}"${tail}`, `expected #{this} to not have property "${name}"${tail}`, expected, exists ? value : undefined);
});
// ---- throwing ----

const describeThrown = (error) => (error instanceof Error ? `${error.name}: ${error.message}` : error);

define(['toThrow', 'toThrowError', 'throw', 'throws', 'Throw'], function (expected) {
  const {negate, settled} = this.flags;
  if (settled === 'resolves' && typeof this._obj !== 'function') {
    if (negate) return this;
    throw new AssertionError(this.flags.message || "expected promise to throw an error, but it didn't", {showDiff: false});
  }
  if (typeof this._obj !== 'function') throw new AssertionError(this.render('expected #{this} to be a function'));
  let thrown;
  let didThrow = false;
  try {
    this._obj();
  } catch (error) {
    didThrow = true;
    thrown = error;
  }
  if (expected === undefined) return this.assert(didThrow, 'expected #{this} to throw an error', 'expected #{this} to not throw an error but #{act} was thrown', undefined, describeThrown(thrown), false);
  if (!didThrow) {
    if (negate) return this;
    throw new AssertionError(this.render(typeof expected === 'string' || expected instanceof RegExp ? 'expected #{this} to throw an error' : "expected function to throw an error, but it didn't"), {showDiff: false});
  }
  if (typeof expected === 'string' || expected instanceof RegExp) {
    const text = typeof thrown === 'string' ? thrown : (thrown?.message ?? '');
    const isText = typeof expected === 'string';
    const how = isText ? 'including' : 'matching';
    return this.assert(isText ? text.includes(expected) : expected.test(text), `expected #{this} to throw error ${how} #{exp} but got #{act}`, `expected #{this} to throw error not ${how} #{exp}`, expected, text);
  }
  if (typeof expected === 'function') return this.assert(thrown instanceof expected, `expected error to be instance of ${expected.name}`, `expected error not to be instance of ${expected.name}`, expected, thrown);
  if (isError(expected)) return this.assert(equals(thrown, expected, LOOSE), 'expected a thrown error to be #{exp}', 'expected a thrown error not to be #{exp}', expected, thrown);
  if (isAsymmetric(expected)) return this.assert(expected.asymmetricMatch(thrown, LOOSE), 'expected error to match asymmetric matcher', 'expected error not to match asymmetric matcher', expected, thrown);
  return this.assert(equals(thrown, expected, LOOSE), 'expected a thrown value to equal #{exp}', 'expected a thrown value not to equal #{exp}', expected, thrown);
});

// ---- mocks ----

const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

function spyOf(assertion) {
  if (!isMockFunction(assertion._obj)) throw new TypeError(`${brief(assertion._obj, 40)} is not a spy or a call to a spy!`);
  return assertion._obj;
}
const sameArgs = (call, args) => call.length === args.length && call.every((arg, i) => equals(arg, args[i], LOOSE));

const readable = (value) => pretty(value, {escapeString: false, maxDepth: 10});

// Fails with every recorded call in the message, compared with `expected` when one is given.
function failCalls(message, spy, values, suffix, ...expected) {
  const rows = values.map((value, i) => `  ${ordinal(i + 1)} ${spy.getMockName()} ${suffix}:\n\n${expected.length > 0 ? differenceBody(expected[0], value) : readable(value).split('\n').map((l) => `    ${l}`).join('\n')}\n`);
  const received = rows.length > 0 ? `\n\nReceived:\n\n${rows.join('\n')}` : '';
  throw new AssertionError(`${message}${received}\n\nNumber of calls: ${spy.mock.calls.length}\n`);
}

define(['toHaveBeenCalledTimes', 'toBeCalledTimes'], function (times) {
  const spy = spyOf(this);
  const count = spy.mock.calls.length;
  return this.assert(count === times, `expected "${spy.getMockName()}" to be called #{exp} times, but got ${count} times`, `expected "${spy.getMockName()}" to not be called #{exp} times`, times, count, false);
});
define('toHaveBeenCalledOnce', function () {
  const spy = spyOf(this);
  const count = spy.mock.calls.length;
  return this.assert(count === 1, `expected "${spy.getMockName()}" to be called once, but got ${count} times`, `expected "${spy.getMockName()}" to not be called once`, 1, count, false);
});
define(['toHaveBeenCalled', 'toBeCalled'], function () {
  const spy = spyOf(this);
  const count = spy.mock.calls.length;
  if (count > 0 && this.flags.negate) failCalls(this.render(`expected "${spy.getMockName()}" to not be called at all, but actually been called ${count} times`), spy, spy.mock.calls, 'call');
  return this.assert(count > 0, `expected "${spy.getMockName()}" to be called at least once`, '', undefined, undefined, false);
});
define(['toHaveBeenCalledWith', 'toBeCalledWith'], function (...args) {
  const spy = spyOf(this);
  const pass = spy.mock.calls.some((call) => sameArgs(call, args));
  if (pass !== Boolean(this.flags.negate)) return this;
  failCalls(this.render(`expected "${spy.getMockName()}" to ${pass ? 'not ' : ''}be called with arguments: #{exp}`, args), spy, spy.mock.calls, 'call', args);
});
define('toHaveBeenCalledExactlyOnceWith', function (...args) {
  const spy = spyOf(this);
  const pass = spy.mock.calls.length === 1 && sameArgs(spy.mock.calls[0], args);
  if (pass !== Boolean(this.flags.negate)) return this;
  failCalls(this.render(`expected "${spy.getMockName()}" to ${pass ? 'not ' : ''}be called once with arguments: #{exp}`, args), spy, spy.mock.calls, 'call', args);
});
define(['toHaveBeenNthCalledWith', 'nthCalledWith'], function (n, ...args) {
  const spy = spyOf(this);
  const call = spy.mock.calls[n - 1];
  const count = spy.mock.calls.length;
  const made = n <= count;
  return this.assert(call && sameArgs(call, args), `expected ${ordinal(n)} "${spy.getMockName()}" call to have been called with #{exp}${made ? '' : `, but called only ${count} times`}`, `expected ${ordinal(n)} "${spy.getMockName()}" call to not have been called with #{exp}`, args, call, made);
});
define(['toHaveBeenLastCalledWith', 'lastCalledWith'], function (...args) {
  const spy = spyOf(this);
  const call = spy.mock.calls.at(-1);
  return this.assert(call && sameArgs(call, args), `expected last "${spy.getMockName()}" call to have been called with #{exp}`, `expected last "${spy.getMockName()}" call to not have been called with #{exp}`, args, call);
});
for (const [name, word, order] of [['toHaveBeenCalledBefore', 'before', (a, b) => a < b], ['toHaveBeenCalledAfter', 'after', (a, b) => a > b]]) {
  define(name, function (other, failIfNoFirstInvocation = true) {
    const spy = spyOf(this);
    if (!isMockFunction(other)) throw new TypeError(`${brief(other, 40)} is not a spy or a call to a spy`);
    const [mine] = spy.mock.invocationCallOrder;
    const [theirs] = other.mock.invocationCallOrder;
    const [first, second] = word === 'before' ? [mine, theirs] : [theirs, mine];
    const pass = first === undefined ? !failIfNoFirstInvocation : second !== undefined && order(mine, theirs);
    const names = [spy.getMockName(), other.getMockName()];
    return this.assert(pass, `expected "${names[0]}" to have been called ${word} "${names[1]}"`, `expected "${names[0]}" to not have been called ${word} "${names[1]}"`);
  });
}

const RETURN = {source: 'results', good: (r) => r.type === 'return', act: 'return', done: 'called'};
const RESOLVE = {source: 'settledResults', good: (r) => r.type === 'fulfilled', act: 'resolve', done: 'resolved'};
for (const [kind, names] of [
  [RETURN, {any: ['toHaveReturned', 'toReturn'], times: ['toHaveReturnedTimes', 'toReturnTimes'], with: ['toHaveReturnedWith', 'toReturnWith'], last: ['toHaveLastReturnedWith', 'lastReturnedWith'], nth: ['toHaveNthReturnedWith', 'nthReturnedWith']}],
  [RESOLVE, {any: ['toHaveResolved'], times: ['toHaveResolvedTimes'], with: ['toHaveResolvedWith'], last: ['toHaveLastResolvedWith'], nth: ['toHaveNthResolvedWith']}]
]) {
  const good = (spy) => spy.mock[kind.source].filter(kind.good);
  const same = (result, value) => Boolean(result) && kind.good(result) && equals(result.value, value, LOOSE);
  define(names.any, function () {
    const spy = spyOf(this);
    return this.assert(good(spy).length > 0, `expected "${spy.getMockName()}" to be successfully ${kind.done} at least once`, `expected "${spy.getMockName()}" to not be successfully ${kind.done}`, true, false, false);
  });
  define(names.times, function (times) {
    const spy = spyOf(this);
    return this.assert(good(spy).length === times, `expected "${spy.getMockName()}" to be successfully ${kind.done} ${times} times`, `expected "${spy.getMockName()}" to not be successfully ${kind.done} ${times} times`, times, good(spy).length, false);
  });
  define(names.with, function (value) {
    const spy = spyOf(this);
    const pass = spy.mock[kind.source].some((result) => same(result, value));
    if (pass !== Boolean(this.flags.negate)) return this;
    const text = pass ? `expected "${spy.getMockName()}" to not ${kind.act} with: #{exp}` : `expected "${spy.getMockName()}" to ${kind.act} with: #{exp} at least once`;
    failCalls(this.render(text, value), spy, spy.mock[kind.source].map((r) => r.value), 'call return', value);
  });
  define(names.last, function (value) {
    const spy = spyOf(this);
    const result = spy.mock[kind.source].at(-1);
    return this.assert(same(result, value), `expected last "${spy.getMockName()}" call to ${kind.act} #{exp}`, `expected last "${spy.getMockName()}" call to not ${kind.act} #{exp}`, value, result?.value);
  });
  define(names.nth, function (n, value) {
    const spy = spyOf(this);
    const result = spy.mock[kind.source][n - 1];
    return this.assert(same(result, value), `expected ${ordinal(n)} call "${spy.getMockName()}" call to ${kind.act} #{exp}`, `expected ${ordinal(n)} call "${spy.getMockName()}" call to not ${kind.act} #{exp}`, value, result?.value);
  });
}

// ---- the chai-style vocabulary ----

for (const [name, target, ...args] of [['called', 'toHaveBeenCalled'], ['calledOnce', 'toHaveBeenCalledOnce'], ['calledTwice', 'toHaveBeenCalledTimes', 2], ['calledThrice', 'toHaveBeenCalledTimes', 3]]) {
  property(name, function () {
    return this[target](...args);
  });
}
for (const [name, target] of Object.entries({callCount: 'toHaveBeenCalledTimes', calledWith: 'toHaveBeenCalledWith', calledOnceWith: 'toHaveBeenCalledExactlyOnceWith', returned: 'toHaveReturnedWith', returnedWith: 'toHaveReturnedWith', returnedTimes: 'toHaveReturnedTimes', calledBefore: 'toHaveBeenCalledBefore', calledAfter: 'toHaveBeenCalledAfter'})) {
  define(name, function (...args) {
    return this[target](...args);
  });
}


// chai compares errors by what they say, not by their other fields.
const deepEqual = (a, b) => (isError(a) && isError(b) ? a.name === b.name && a.message === b.message && a.code === b.code : equals(a, b, LOOSE, true));

define(['equal', 'equals', 'eq'], function (expected) {
  if (this.flags.deep) return this.assert(deepEqual(this._obj, expected), 'expected #{this} to deeply equal #{exp}', 'expected #{this} to not deeply equal #{exp}', expected);
  return this.assert(this._obj === expected, 'expected #{this} to equal #{exp}', 'expected #{this} to not equal #{exp}', expected);
});
define(['eql', 'eqls'], function (expected) {
  return this.assert(deepEqual(this._obj, expected), 'expected #{this} to deeply equal #{exp}', 'expected #{this} to not deeply equal #{exp}', expected);
});
define(['a', 'an'], function (type) {
  const actual = this._obj === null ? 'null' : Array.isArray(this._obj) ? 'array' : typeof this._obj === 'object' ? Object.prototype.toString.call(this._obj).slice(8, -1).toLowerCase() : typeof this._obj;
  const article = /^[aeiou]/i.test(type) ? 'an' : 'a';
  return this.assert(actual === type.toLowerCase(), `expected #{this} to be ${article} ${type}`, `expected #{this} not to be ${article} ${type}`);
});
define(['include', 'includes', 'contain', 'contains'], function (item) {
  const subject = this._obj;
  const same = this.flags.deep ? (a, b) => equals(a, b, LOOSE, true) : (a, b) => a === b;
  let pass;
  if (typeof subject === 'string') pass = subject.includes(item);
  else if (Array.isArray(subject) || subject instanceof Set) pass = [...subject].some((other) => same(other, item));
  else if (subject instanceof Map) pass = [...subject.values()].some((other) => same(other, item));
  else pass = Object.keys(item).every((key) => key in subject && same(subject[key], item[key]));
  return this.assert(pass, `expected #{this} to include ${brief(item)}`, `expected #{this} to not include ${brief(item)}`);
});
for (const [names, test, words] of [
  [['above', 'gt', 'greaterThan'], (a, b) => a > b, 'be above'],
  [['least', 'gte', 'greaterThanOrEqual'], (a, b) => a >= b, 'be at least'],
  [['below', 'lt', 'lessThan'], (a, b) => a < b, 'be below'],
  [['most', 'lte', 'lessThanOrEqual'], (a, b) => a <= b, 'be at most']
]) {
  define(names, function (expected) {
    return this.assert(test(this._obj, expected), `expected #{this} to ${words} #{exp}`, `expected #{this} to not ${words} #{exp}`, expected);
  });
}
define('within', function (low, high) {
  return this.assert(this._obj >= low && this._obj <= high, `expected #{this} to be within ${low}..${high}`, `expected #{this} to not be within ${low}..${high}`);
});
define(['closeTo', 'approximately'], function (expected, delta) {
  return this.assert(Math.abs(this._obj - expected) <= delta, `expected #{this} to be close to ${expected} +/- ${delta}`, `expected #{this} not to be close to ${expected} +/- ${delta}`);
});
define(['match', 'matches'], function (pattern) {
  return this.assert(pattern.exec(this._obj), `expected #{this} to match ${pattern}`, `expected #{this} not to match ${pattern}`);
});
define('string', function (text) {
  return this.assert(String(this._obj).includes(text), `expected #{this} to contain ${brief(text)}`, `expected #{this} to not contain ${brief(text)}`);
});
define(['property', 'ownProperty', 'haveOwnProperty'], function (...args) {
  const [name, expected] = args;
  const {exists, value} = readPath(this._obj, name);
  const same = args.length === 1 || (this.flags.deep ? equals(value, expected, LOOSE, true) : value === expected);
  const words = `${this.flags.deep ? 'deep ' : ''}property ${brief(name)}`;
  if (args.length === 1) this.assert(exists, `expected #{this} to have ${words}`, `expected #{this} to not have ${words}`);
  else this.assert(exists && same, exists ? `expected #{this} to have ${words} of #{exp}, but got #{act}` : `expected #{this} to have ${words}`, `expected #{this} to not have ${words} of #{act}`, expected, value);
  return new Assertion(value, this.flags.message, this.flags.test);
});
define(['keys', 'key'], function (...names) {
  const wanted = names.flat();
  const actual = this._obj instanceof Map ? [...this._obj.keys()] : Object.keys(this._obj);
  return this.assert(wanted.length === actual.length && wanted.every((key) => actual.includes(key)), `expected #{this} to have keys ${wanted.map((k) => brief(k)).join(', ')}`, `expected #{this} to not have keys ${wanted.map((k) => brief(k)).join(', ')}`, wanted, actual);
});
define('members', function (items) {
  const rest = [...this._obj];
  const same = this.flags.deep ? (a, b) => equals(a, b, LOOSE, true) : (a, b) => a === b;
  const pass = items.length === rest.length && items.every((item) => {
    const at = rest.findIndex((other) => same(other, item));
    if (at !== -1) rest.splice(at, 1);
    return at !== -1;
  });
  return this.assert(pass, 'expected #{this} to have the same members as #{exp}', 'expected #{this} to not have the same members as #{exp}', items);
});
define('oneOf', function (items) {
  return this.assert(items.includes(this._obj), 'expected #{this} to be one of #{exp}', 'expected #{this} to not be one of #{exp}', items);
});
define(['satisfy', 'satisfies'], function (predicate) {
  return this.assert(predicate(this._obj), `expected #{this} to satisfy ${brief(predicate)}`, `expected #{this} to not satisfy ${brief(predicate)}`);
});
property('ok', function () {
  return this.assert(this._obj, 'expected #{this} to be truthy', 'expected #{this} to be falsy');
});
for (const [name, value] of [['true', true], ['false', false], ['null', null], ['undefined', undefined]]) {
  property(name, function () {
    return this.assert(this._obj === value, `expected #{this} to be ${name}`, `expected #{this} not to be ${name}`);
  });
}
property('NaN', function () {
  return this.assert(Number.isNaN(this._obj), 'expected #{this} to be NaN', 'expected #{this} not to be NaN');
});
property(['exist', 'exists'], function () {
  return this.assert(this._obj != null, 'expected #{this} to exist', 'expected #{this} to not exist');
});
property('empty', function () {
  const subject = this._obj;
  const size = subject.length ?? subject.size ?? Object.keys(subject).length;
  return this.assert(size === 0, 'expected #{this} to be empty', 'expected #{this} not to be empty');
});
Object.defineProperty(Assertion.prototype, 'length', {
  configurable: true,
  get() {
    return Object.assign((n) => this.lengthOf(n), {above: (n) => new Assertion(this._obj.length, this.flags.message, this.flags.test, this.flags).above(n), least: (n) => new Assertion(this._obj.length, this.flags.message, this.flags.test, this.flags).least(n), below: (n) => new Assertion(this._obj.length, this.flags.message, this.flags.test, this.flags).below(n)});
  }
});

// ---- expect itself ----

function matcherHint(name, received = 'received', expected = 'expected', {comment = '', isDirectExpectCall = false, isNot = false, promise = '', secondArgument = ''} = {}) {
  const subject = isDirectExpectCall || received === '' ? 'expect' : `expect(${received})`;
  const path = `${promise && `.${promise}`}${isNot ? '.not' : ''}${name.includes('.') ? name : `.${name}`}`;
  return `${subject}${path}(${expected}${expected && secondArgument ? `, ${secondArgument}` : ''})${comment && ` // ${comment}`}`;
}
const dotted = (value) => readable(value).replace(/\s+$/gm, (blank) => '·'.repeat(blank.length));
const matcherUtils = {
  equals, iterableEquality, subsetEquality, matcherHint,
  diff: difference,
  printDiffOrStringify: differenceOrLabels,
  stringify: readable,
  printReceived: dotted,
  printExpected: dotted,
  printWithType: (name, value, print) => `${value == null ? '' : `${name} has type:  ${Array.isArray(value) ? 'array' : typeof value}\n`}${name} has value: ${print(value)}`,
  EXPECTED_COLOR: String, RECEIVED_COLOR: String, INVERTED_COLOR: String, BOLD_WEIGHT: String, DIM_COLOR: String
};

const verdictText = (name, words, pass, expected, actual) => `expect(received)${pass ? '.not' : ''}.${name}()\n\nExpected value to ${pass ? 'not ' : ''}${words}:\n${expected}\n${pass ? '' : '\n'}Received:\n${dotted(actual)}`;
const EXTRAS = {
  toSatisfy(actual, predicate, message) {
    const pass = predicate(actual);
    return {pass, message: () => verdictText('toSatisfy', 'satisfy', pass, message || dotted(predicate), actual)};
  },
  toBeOneOf(actual, options) {
    if (!Array.isArray(options) && !(options instanceof Set)) throw new TypeError(`You must provide an array or set to expect(received).toBeOneOf(expected), not '${typeof options}'.`);
    const items = [...options];
    const pass = items.length === 0 || items.some((item) => equals(item, actual, [...this.customTesters, iterableEquality]));
    return {pass, message: () => verdictText('toBeOneOf', 'be one of', pass, dotted(options), actual)};
  }
};

export function createExpect(localTest) {
  const testOf = () => localTest ?? current.test;
  const states = {};
  const stateOf = () => testOf()?.expectState ?? states;

  const expect = (value, message) => {
    const test = testOf();
    if (test) test.expectState.assertionCalls++;
    return new Assertion(value, message, test);
  };
  const context = (assertion, testers) => ({
    ...expect.getState(), equals, utils: matcherUtils, customTesters: testers ?? customTesters, isNot: Boolean(assertion?.flags.negate), promise: assertion?.flags.settled ?? '', poll: assertion?.flags.poll, soft: assertion?.flags.soft, task: testOf()
  });

  Object.assign(expect, {
    ...asymmetric,
    not: {...asymmetric.not},
    getState: () => ({assertionCalls: 0, isExpectingAssertions: false, expectedAssertionsNumber: null, currentTestName: testOf()?.fullTestName ?? '', testPath: current.file?.path, environment: current.environment, snapshotState: current.snapshot, ...stateOf()}),
    setState: (next) => Object.assign(stateOf(), next),
    assertions(expected) {
      const origin = new Error('assertions');
      stateOf().checkAssertions = (made) => {
        if (made !== expected) throw restack(new Error(`expected number of assertions to be ${expected}, but got ${made}`), origin);
      };
    },
    hasAssertions() {
      const origin = new Error('hasAssertions');
      stateOf().checkAssertions = (made) => {
        if (made === 0) throw restack(new Error('expected any number of assertion, but got none'), origin);
      };
    },
    unreachable(message) {
      throw new AssertionError(`expected${message ? ` "${message}" ` : ' '}not to be reached`);
    },
    fail(message = 'expect.fail()') {
      throw new AssertionError(message);
    },
    soft(value, message) {
      return expect(value, message).variant({soft: true});
    },
    poll: (body, options) => poll(expect, body, options),
    addEqualityTesters: (testers) => void customTesters.push(...testers),
    addSnapshotSerializer: (serializer) => void current.serializers.unshift(serializer),
    extend(matchers) {
      for (const [name, body] of Object.entries(matchers)) {
        customMatchers.set(name, body);
        define(name, function (...args) {
          const finish = ({pass, message = () => 'No message was specified for this matcher.', actual, expected}) => {
            if (Boolean(pass) !== Boolean(this.flags.negate)) return;
            throw Object.assign(new Error((this.flags.message ? `${this.flags.message}: ` : '') + message()), {actual, expected});
          };
          const result = body.call(context(this), this._obj, ...args);
          return typeof result?.then === 'function' ? result.then(finish) : finish(result);
        });
      }
      installCustom(expect, context);
    }
  });
  if (customMatchers.size === 0) expect.extend(EXTRAS);
  else installCustom(expect, context);
  return expect;
}

const asMatchers = new Map();
function installCustom(expect, context) {
  for (const [name, body] of customMatchers) {
    if (asMatchers.get(name)?.body !== body) {
      const make = (inverse) => (...sample) => customMatcher(name, body, sample, inverse, (testers) => context(undefined, testers));
      asMatchers.set(name, {body, plain: make(false), not: make(true)});
    }
    expect[name] = asMatchers.get(name).plain;
    expect.not[name] = asMatchers.get(name).not;
  }
}

const NOT_POLLED = new Set(['matchSnapshot', 'toMatchSnapshot', 'toMatchInlineSnapshot', 'throws', 'Throw', 'throw', 'toThrow', 'toThrowError', 'toThrowErrorMatchingSnapshot', 'toThrowErrorMatchingInlineSnapshot']);

function poll(expect, body, {interval, timeout, message} = {}) {
  const defaults = current.config.expect?.poll ?? {};
  interval ??= defaults.interval ?? 50;
  timeout ??= defaults.timeout ?? 1000;
  const first = expect(null, message).variant({poll: true});
  const {test} = first.flags;
  if (!test) throw new Error('expect.poll() must be called inside a test');
  const wrap = (assertion) =>
    new Proxy(assertion, {
      get(target, key) {
        const member = Reflect.get(target, key, target);
        if (typeof member !== 'function') return member instanceof Assertion ? wrap(member) : member;
        if (NOT_POLLED.has(key)) throw new SyntaxError(`expect.poll() is not supported in combination with .${key}(). Use vi.waitFor() if your assertion condition is unstable.`);
        return (...args) => {
          const origin = new Error('STACK_TRACE_ERROR');
          let run;
          const start = () => (run ??= attempts(target, member, args, origin, {name: key, isNot: Boolean(target.flags.negate)}));
          let awaited = false;
          test.unawaited.push(() => {
            if (awaited) return;
            const label = `expect.poll(assertion).${target.flags.negate ? 'not.' : ''}${String(key)}()`;
            throw restack(new Error(`${label} was not awaited. This assertion is asynchronous and must be awaited; otherwise, it is not executed to avoid unhandled rejections:\n\nawait ${label}\n`), origin);
          });
          const forward = (method) => (...handlers) => {
            awaited = true;
            return start()[method](...handlers);
          };
          return {then: forward('then'), catch: forward('catch'), finally: forward('finally'), [Symbol.toStringTag]: 'Promise'};
        };
      }
    });

  async function attempts(target, member, args, origin, asked) {
    const late = Symbol('late');
    const controller = new AbortController();
    let timer;
    const expired = new Promise((resolve) => {
      timer = realTimers.setTimeout(() => {
        controller.abort(new Error('expect.poll() timed out'));
        resolve(late);
      }, timeout);
    });
    const race = (promise) => Promise.race([promise, expired]);
    let failure;
    try {
      for (;;) {
        try {
          const value = await race(Promise.resolve().then(() => body({signal: controller.signal}, asked)));
          if (value === late) {
            failure ??= new Error("expect.poll() function didn't resolve in time.");
            break;
          }
          const result = await race(Promise.resolve().then(() => Reflect.apply(member, new Assertion(value, message, test, {...target.flags, origin}), args)));
          if (result === late) {
            failure ??= new Error("expect.poll() assertion didn't resolve in time.");
            break;
          }
          return result;
        } catch (error) {
          failure = error;
          if ((await race(new Promise((resolve) => realTimers.setTimeout(resolve, interval)))) === late) break;
          if (timers.isFakeTimers()) timers.advanceTimersByTime(interval);
        }
      }
    } finally {
      realTimers.clearTimeout(timer);
    }
    try {
      if (message && failure.message && !failure.message.startsWith(message)) failure.message = `${message}: ${failure.message}`;
    } catch {
      // A DOMException's message is read-only.
    }
    failure.cause ??= new Error('Matcher did not succeed in time.');
    throw restack(failure, origin);
  }
  return wrap(first);
}

// ---- chai's plugin interface ----

const addTo = (target, name, descriptor) => Object.defineProperty(target, name, {configurable: true, ...descriptor});
const chaiUtils = {
  flag(assertion, key, ...value) {
    if (key === 'object') {
      if (value.length > 0) assertion._obj = value[0];
      return assertion._obj;
    }
    if (value.length > 0) assertion.flags[key] = value[0];
    return assertion.flags[key];
  },
  inspect: (value) => brief(value),
  objDisplay: display,
  type: (value) => Object.prototype.toString.call(value).slice(8, -1),
  eql: (a, b) => equals(a, b, LOOSE, true),
  addMethod: (target, name, body) => addTo(target, name, {writable: true, value(...args) {
    return body.apply(this, args) ?? this;
  }}),
  addProperty: (target, name, body) => addTo(target, name, {get() {
    return body.call(this) ?? this;
  }}),
  overwriteMethod(target, name, make) {
    const before = target[name];
    const body = make(before);
    chaiUtils.addMethod(target, name, body);
  },
  overwriteProperty(target, name, make) {
    const before = Object.getOwnPropertyDescriptor(target, name)?.get ?? (() => undefined);
    chaiUtils.addProperty(target, name, make(before));
  },
  addChainableMethod: (target, name, body) => chaiUtils.addMethod(target, name, body)
};

export const chai = {
  Assertion, AssertionError,
  util: chaiUtils,
  config: {includeStack: false, showDiff: true, truncateThreshold: 40},
  use(plugin) {
    plugin(chai, chaiUtils);
    return chai;
  }
};

export {AsymmetricMatcher, equals};
