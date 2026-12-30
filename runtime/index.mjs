// What `import ... from 'vitest'` resolves to.

import {AssertionError, chai, createExpect} from './expect.mjs';
import './snapshot.mjs';
import {builtin} from './host.mjs';
import {current} from './state.mjs';
import {vi} from './vi.mjs';

export {afterAll, afterEach, aroundAll, aroundEach, beforeAll, beforeEach, describe, describe as suite, onTestFailed, onTestFinished, test, test as it, TestRunner} from './runner.mjs';
export {chai, createExpect, vi, vi as vitest, vi as jest};

export const expect = createExpect();
chai.expect = expect;

export const inject = (key) => current.config.provide?.[key];

const anyType = new Proxy(function () {}, {get: (_, key) => (key === 'then' ? undefined : anyType), apply: () => anyType});
export const expectTypeOf = () => anyType;
export const assertType = () => {};

// chai's `assert`, in terms of the chai-style words `expect` already knows.
const about = (value, message) => new chai.Assertion(value, message);
const unary = (check) => (value, message) => void check(about(value, message).to);
const binary = (check) => (value, other, message) => void check(about(value, message).to, other);
const typed = (type) => [unary((it) => it.be.a(type)), unary((it) => it.not.be.a(type))];
const failWith = (message) => {
  throw new AssertionError(message);
};

export const assert = Object.assign((value, message) => {
  if (!value) failWith(message ?? 'Unspecified AssertionError');
}, {
  fail: (first, second, message) => failWith(message ?? (second === undefined ? first : undefined) ?? 'assert.fail()'),
  equal: (a, b, message) => void about(a, message).assert(a == b, 'expected #{this} to equal #{exp}', 'expected #{this} to not equal #{act}', b, a),
  notEqual: (a, b, message) => void about(a, message).assert(a != b, 'expected #{this} to not equal #{exp}', 'expected #{this} to equal #{act}', b, a),
  strictEqual: binary((it, b) => it.equal(b)), notStrictEqual: binary((it, b) => it.not.equal(b)),
  deepEqual: binary((it, b) => it.eql(b)), notDeepEqual: binary((it, b) => it.not.eql(b)),
  isAbove: binary((it, b) => it.be.above(b)), isAtLeast: binary((it, b) => it.be.least(b)),
  isBelow: binary((it, b) => it.be.below(b)), isAtMost: binary((it, b) => it.be.most(b)),
  isEmpty: unary((it) => it.be.empty), isNotEmpty: unary((it) => it.not.be.empty),
  isDefined: unary((it) => it.not.be.undefined), isFinite: unary((it) => it.satisfy(Number.isFinite)),
  exists: unary((it) => it.exist), notExists: unary((it) => it.not.exist),
  typeOf: binary((it, type) => it.be.a(type)), notTypeOf: binary((it, type) => it.not.be.a(type)),
  instanceOf: binary((it, type) => it.be.instanceOf(type)), notInstanceOf: binary((it, type) => it.not.be.instanceOf(type)),
  include: binary((it, item) => it.include(item)), notInclude: binary((it, item) => it.not.include(item)),
  deepInclude: binary((it, item) => it.deep.include(item)), notDeepInclude: binary((it, item) => it.not.deep.include(item)),
  match: binary((it, pattern) => it.match(pattern)), notMatch: binary((it, pattern) => it.not.match(pattern)),
  property: binary((it, name) => it.have.property(name)), notProperty: binary((it, name) => it.not.have.property(name)),
  propertyVal: (value, name, expected, message) => void about(value, message).to.have.property(name, expected),
  notPropertyVal: (value, name, expected, message) => void about(value, message).to.not.have.property(name, expected),
  deepPropertyVal: (value, name, expected, message) => void about(value, message).to.have.deep.property(name, expected),
  lengthOf: binary((it, length) => it.have.lengthOf(length)), hasAllKeys: binary((it, keys) => it.have.keys(keys)),
  sameMembers: binary((it, items) => it.have.members(items)), notSameMembers: binary((it, items) => it.not.have.members(items)),
  sameDeepMembers: binary((it, items) => it.have.deep.members(items)), oneOf: binary((it, items) => it.be.oneOf(items)),
  closeTo: (value, expected, delta, message) => void about(value, message).to.be.closeTo(expected, delta),
  throws: (body, expected, pattern, message) => void about(body, message ?? (typeof pattern === 'string' && !(expected instanceof RegExp) ? undefined : pattern)).to.throw(expected),
  doesNotThrow: (body, expected, message) => void about(body, message).to.not.throw(typeof expected === 'string' ? undefined : expected),
  rejects: (...args) => builtin('assert').rejects(...args), doesNotReject: (...args) => builtin('assert').doesNotReject(...args)
});
for (const word of ['ok', 'true', 'false', 'null', 'undefined', 'NaN']) {
  const name = word === 'NaN' ? word : word[0].toUpperCase() + word.slice(1);
  assert[`is${name}`] = unary((it) => it.be[word]);
  assert[`isNot${name}`] = unary((it) => it.not.be[word]);
}
for (const type of ['function', 'object', 'array', 'string', 'number', 'boolean', 'symbol']) {
  const name = type[0].toUpperCase() + type.slice(1);
  [assert[`is${name}`], assert[`isNot${name}`]] = typed(type);
}
for (const [alias, name] of Object.entries({ok: 'isOk', notOk: 'isNotOk', deepStrictEqual: 'deepEqual', approximately: 'closeTo', throw: 'throws', Throw: 'throws', isCallable: 'isFunction', isInstanceOf: 'instanceOf'})) assert[alias] = assert[name];

chai.assert = expect.assert = assert;
export const should = () => {};
