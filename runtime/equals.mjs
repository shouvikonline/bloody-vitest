// Deep equality with asymmetric matchers, in the two strengths `toEqual` and `toStrictEqual` need.

import {ASYMMETRIC, pretty} from './format.mjs';
import {plainModules} from './spy.mjs';

const tagOf = (value) => Object.prototype.toString.call(value);
const isObject = (value) => value !== null && typeof value === 'object';
export const isAsymmetric = (value) => isObject(value) && typeof value.asymmetricMatch === 'function';

export const isError = (value) => value instanceof Error || tagOf(value) === '[object Error]' || tagOf(value) === '[object DOMException]';

const NodeURL = globalThis.URL;

// Real own or inherited properties. `in` would believe a proxy that only answers `get`.
export function hasProperty(object, key) {
  for (let at = Object(object); at; at = Object.getPrototypeOf(at)) if (Object.hasOwn(at, key)) return true;
  return false;
}

export const customTesters = [];

// A mocked module is a namespace only because of how it is built; it compares as its factory's object.
const typeOf = (value) => (plainModules.has(value) ? '[object Object]' : tagOf(value));

export function equals(a, b, testers = [], strict = false) {
  return compare(a, b, [], [], [...customTesters, ...testers], strict);
}

function compare(a, b, aStack, bStack, testers, strict) {
  const aMatcher = isAsymmetric(a);
  const bMatcher = isAsymmetric(b);
  if (aMatcher !== bMatcher) {
    const inner = testers.filter((tester) => !tester.isSubset);
    return Boolean(aMatcher ? a.asymmetricMatch(b, inner) : b.asymmetricMatch(a, inner));
  }
  for (const tester of testers) {
    const verdict = tester.call({equals}, a, b, testers);
    if (verdict !== undefined) return verdict;
  }
  if (a instanceof NodeURL && b instanceof NodeURL) return a.href === b.href;
  if (Object.is(a, b)) return true;
  if (a === null || b === null) return false;
  const tag = typeOf(a);
  if (tag !== typeOf(b)) return false;
  if (tag === '[object Boolean]' || tag === '[object String]' || tag === '[object Number]') {
    return typeof a === typeof b && isObject(a) && Object.is(a.valueOf(), b.valueOf());
  }
  if (tag === '[object Date]') return +a === +b || (Number.isNaN(+a) && Number.isNaN(+b));
  if (tag === '[object RegExp]') return a.source === b.source && a.flags === b.flags;
  if (tag.startsWith('[object Temporal.')) return a.toString() === b.toString();
  if (!isObject(a) || !isObject(b)) return false;
  if (typeof a.isEqualNode === 'function' && typeof b.isEqualNode === 'function') return a.isEqualNode(b);

  for (let i = aStack.length - 1; i >= 0; i--) {
    if (aStack[i] === a) return bStack[i] === b;
    if (bStack[i] === b) return false;
  }
  if (tag === '[object Array]' && a.length !== b.length) return false;
  aStack = [...aStack, a];
  bStack = [...bStack, b];
  if (isError(a) && isError(b)) {
    return (
      a.name === b.name &&
      a.message === b.message &&
      (b.cause === undefined || compare(a.cause, b.cause, aStack, bStack, testers, strict)) &&
      (!(a instanceof AggregateError) || compare(a.errors, b.errors, aStack, bStack, testers, strict)) &&
      compare({...a}, {...b}, aStack, bStack, testers, strict)
    );
  }
  const has = (object, key) => Object.hasOwn(object, key) && (strict || object[key] !== undefined);
  const keys = ownKeys(a).filter((key) => has(a, key));
  if (ownKeys(b).filter((key) => has(b, key)).length !== keys.length) return false;
  return keys.every((key) => has(b, key) && compare(a[key], b[key], aStack, bStack, testers, strict));
}

export function ownKeys(object) {
  return [...Object.keys(object), ...Object.getOwnPropertySymbols(object).filter((s) => Object.getOwnPropertyDescriptor(object, s).enumerable)];
}

export function iterableEquality(a, b, testers = [], aStack = [], bStack = []) {
  if (!isObject(a) || !isObject(b) || Array.isArray(a) || Array.isArray(b) || ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return undefined;
  if (!(Symbol.iterator in a) || !(Symbol.iterator in b)) return undefined;
  if (a.constructor !== b.constructor) return false;
  for (let i = aStack.length - 1; i >= 0; i--) if (aStack[i] === a) return bStack[i] === b;
  aStack.push(a);
  bStack.push(b);
  const nested = (x, y) => iterableEquality(x, y, others, aStack, bStack);
  const others = testers.filter((tester) => tester !== iterableEquality);
  const same = (x, y) => equals(x, y, [...others, nested]);
  try {
    if (a instanceof Set && b instanceof Set) {
      if (a.size !== b.size) return false;
      const rest = [...b];
      return [...a].every((item) => {
        const at = rest.findIndex((other) => Object.is(item, other) || same(item, other));
        if (at === -1) return false;
        rest.splice(at, 1);
        return true;
      });
    }
    if (a instanceof Map && b instanceof Map) {
      if (a.size !== b.size) return false;
      const rest = [...b];
      return [...a].every(([key, value]) => {
        const at = rest.findIndex(([otherKey, other]) => same(key, otherKey) && same(value, other));
        if (at === -1) return false;
        rest.splice(at, 1);
        return true;
      });
    }
    const right = b[Symbol.iterator]();
    for (const item of a) {
      const next = right.next();
      if (next.done || !same(item, next.value)) return false;
    }
    if (!right.next().done) return false;
    // Immutable collections keep caches in own fields, which say nothing about their contents.
    return Object.keys(a).some((key) => key.startsWith('_') || key.startsWith('@@__IMMUTABLE')) && '@@__IMMUTABLE_ITERABLE__@@' in a ? true : equals(Object.entries(a), Object.entries(b), others);
  } finally {
    aStack.pop();
    bStack.pop();
  }
}

export function subsetEquality(object, subset, testers = []) {
  const others = testers.filter((tester) => !tester.isSubset);
  const walk = (seen) => Object.assign((whole, part) => {
    if (!isObject(part) || Array.isArray(part) || isError(part) || part instanceof Date || isAsymmetric(part) || Symbol.iterator in part) return undefined;
    if (!isObject(whole)) return whole === undefined && ownKeys(part).length === 0 ? undefined : false;
    return ownKeys(part).every((key) => {
      if (isObject(part[key])) {
        if (seen.has(part[key])) return equals(whole[key], part[key], others);
        seen.add(part[key]);
      }
      const ok = hasProperty(whole, key) && equals(whole[key], part[key], [...others, walk(seen)]);
      seen.delete(part[key]);
      return ok;
    });
  }, {isSubset: true});
  return walk(new WeakSet())(object, subset);
}
subsetEquality.isSubset = true;

export function typeEquality(a, b) {
  if (a == null || b == null || a.constructor === b.constructor) return undefined;
  return false;
}

export function sparseArrayEquality(a, b, testers = []) {
  if (!Array.isArray(a) || !Array.isArray(b)) return undefined;
  return equals(a, b, testers.filter((tester) => tester !== sparseArrayEquality), true) && equals(Object.keys(a), Object.keys(b));
}

export function arrayBufferEquality(a, b) {
  const bytes = (value) => (tagOf(value) === '[object ArrayBuffer]' ? new Uint8Array(value) : tagOf(value) === '[object DataView]' ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : null);
  const [left, right] = [bytes(a), bytes(b)];
  return left && right ? Buffer.compare(left, right) === 0 : undefined;
}

export const LOOSE = [iterableEquality];
export const STRICT = [iterableEquality, typeEquality, sparseArrayEquality, arrayBufferEquality];

// The part of `object` that `subset` talks about, so a `toMatchObject` diff shows only relevant keys.
export function relevantSubset(object, subset) {
  let stripped = 0;
  const seen = new WeakMap();
  const walk = (whole, part) => {
    if (Array.isArray(whole)) {
      return Array.isArray(part) && part.length === whole.length ? part.map((item, i) => walk(whole[i], item)) : whole;
    }
    if (whole instanceof Date || !isObject(whole) || !isObject(part)) return whole;
    if (equals(whole, part, [iterableEquality, subsetEquality])) return part;
    const kept = {};
    seen.set(whole, kept);
    if (typeof whole.constructor === 'function') Object.defineProperty(kept, 'constructor', {enumerable: false, value: whole.constructor});
    for (const key of ownKeys(whole)) {
      if (hasProperty(part, key)) kept[key] = seen.get(whole[key]) ?? walk(whole[key], part[key]);
      else if (!seen.has(whole[key])) {
        stripped += 1;
        if (isObject(whole[key]) && !Array.isArray(whole[key])) stripped += ownKeys(whole[key]).length;
        walk(whole[key], part[key]);
      }
    }
    return ownKeys(kept).length > 0 ? kept : whole;
  };
  return {subset: walk(object, subset), stripped};
}

// ---- asymmetric matchers ----

const isA = (type, value) => tagOf(value) === `[object ${type}]`;

export class AsymmetricMatcher {
  $$typeof = ASYMMETRIC;
  constructor(sample, inverse = false) {
    this.sample = sample;
    this.inverse = inverse;
  }
}

class Anything extends AsymmetricMatcher {
  asymmetricMatch = (other) => other != null;
  toString = () => 'Anything';
  toAsymmetricMatcher = () => 'Anything';
}

const PRIMITIVES = new Map([[String, 'string'], [Number, 'number'], [Function, 'function'], [Boolean, 'boolean'], [BigInt, 'bigint'], [Symbol, 'symbol']]);

class Any extends AsymmetricMatcher {
  constructor(sample) {
    if (sample === undefined) throw new TypeError('any() expects to be passed a constructor function. Please pass one or use anything() to match any object.');
    super(sample);
  }
  asymmetricMatch(other) {
    if (this.sample === Object) return typeof other === 'object';
    return typeof other === PRIMITIVES.get(this.sample) || other instanceof this.sample;
  }
  toString() {
    return 'Any';
  }
  getExpectedType() {
    return this.sample === Object ? 'object' : (PRIMITIVES.get(this.sample) ?? this.sample.name);
  }
  toAsymmetricMatcher() {
    return `Any<${this.sample.name || '<anonymous>'}>`;
  }
}

class StringContaining extends AsymmetricMatcher {
  constructor(sample, inverse) {
    if (!isA('String', sample)) throw new Error('Expected is not a string');
    super(sample, inverse);
  }
  asymmetricMatch(other) {
    return (isA('String', other) && other.includes(this.sample)) !== this.inverse;
  }
  toString() {
    return `String${this.inverse ? 'Not' : ''}Containing`;
  }
  getExpectedType() {
    return 'string';
  }
}

class StringMatching extends AsymmetricMatcher {
  constructor(sample, inverse) {
    if (!isA('String', sample) && !isA('RegExp', sample)) throw new Error('Expected is not a String or a RegExp');
    super(new RegExp(sample), inverse);
  }
  asymmetricMatch(other) {
    return (isA('String', other) && this.sample.test(other)) !== this.inverse;
  }
  toString() {
    return `String${this.inverse ? 'Not' : ''}Matching`;
  }
  getExpectedType() {
    return 'string';
  }
}

class ObjectContaining extends AsymmetricMatcher {
  asymmetricMatch(other, testers) {
    if (typeof this.sample !== 'object') throw new TypeError(`You must provide an object to ${this}, not '${typeof this.sample}'.`);
    const ok = ownKeys(this.sample).every((key) => other != null && hasProperty(other, key) && equals(this.sample[key], other[key], testers));
    return ok !== this.inverse;
  }
  toString() {
    return `Object${this.inverse ? 'Not' : ''}Containing`;
  }
  getExpectedType() {
    return 'object';
  }
}

class ArrayContaining extends AsymmetricMatcher {
  asymmetricMatch(other, testers) {
    if (!Array.isArray(this.sample)) throw new TypeError(`You must provide an array to ${this}, not '${typeof this.sample}'.`);
    const ok = this.sample.length === 0 || (Array.isArray(other) && this.sample.every((item) => other.some((another) => equals(item, another, testers))));
    return ok !== this.inverse;
  }
  toString() {
    return `Array${this.inverse ? 'Not' : ''}Containing`;
  }
  getExpectedType() {
    return 'array';
  }
}

export function isClose(a, b, precision) {
  if (a === b) return true;
  return Math.abs(a - b) < 10 ** -precision / 2;
}

class CloseTo extends AsymmetricMatcher {
  constructor(sample, precision = 2, inverse = false) {
    if (!isA('Number', sample)) throw new Error('Expected is not a Number');
    super(sample, inverse);
    this.precision = precision;
  }
  asymmetricMatch(other) {
    return isA('Number', other) && isClose(this.sample, other, this.precision) !== this.inverse;
  }
  toString() {
    return `Number${this.inverse ? 'Not' : ''}CloseTo`;
  }
  getExpectedType() {
    return 'number';
  }
  toAsymmetricMatcher() {
    return `${this} ${this.sample} (${this.precision} ${this.precision === 1 ? 'digit' : 'digits'})`;
  }
}

class SchemaMatching extends AsymmetricMatcher {
  constructor(sample, inverse) {
    if (typeof sample?.['~standard']?.validate !== 'function') throw new TypeError('SchemaMatching expected to receive a Standard Schema.');
    super(sample, inverse);
  }
  asymmetricMatch(other) {
    const result = (this.result = this.sample['~standard'].validate(other));
    if (typeof result?.then === 'function') throw new TypeError('Async schema validation is not supported in asymmetric matchers.');
    return !result.issues?.length !== this.inverse;
  }
  toString() {
    return `Schema${this.inverse ? 'Not' : ''}Matching`;
  }
  getExpectedType() {
    return 'object';
  }
  toAsymmetricMatcher() {
    if (this.result?.issues?.length > 0) return `${this} ${pretty(this.result, {escapeString: false, maxDepth: 10, printBasicPrototype: false})}`;
    return this.toString();
  }
}

export function customMatcher(name, implementation, sample, inverse, context) {
  const matcher = new AsymmetricMatcher(sample, inverse);
  matcher.asymmetricMatch = (other, testers) => implementation.call(context(testers), other, ...sample).pass !== inverse;
  matcher.toString = () => `${inverse ? 'not.' : ''}${name}`;
  matcher.getExpectedType = () => 'any';
  matcher.toAsymmetricMatcher = () => `${matcher}<${sample.map((item) => pretty(item, {escapeString: false, maxDepth: 10})).join(', ')}>`;
  return matcher;
}

export const asymmetric = {
  anything: () => new Anything(),
  any: (type) => new Any(type),
  stringContaining: (sample) => new StringContaining(sample, false),
  stringMatching: (sample) => new StringMatching(sample, false),
  objectContaining: (sample) => new ObjectContaining(sample, false),
  arrayContaining: (sample) => new ArrayContaining(sample, false),
  closeTo: (sample, precision) => new CloseTo(sample, precision, false),
  schemaMatching: (sample) => new SchemaMatching(sample, false),
  not: {
    stringContaining: (sample) => new StringContaining(sample, true),
    stringMatching: (sample) => new StringMatching(sample, true),
    objectContaining: (sample) => new ObjectContaining(sample, true),
    arrayContaining: (sample) => new ArrayContaining(sample, true),
    closeTo: (sample, precision) => new CloseTo(sample, precision, true),
    schemaMatching: (sample) => new SchemaMatching(sample, true)
  }
};
