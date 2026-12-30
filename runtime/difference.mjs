// The comparison text that has to be inside an error's message, where tests can match on it. The
// difference shown under a failed assertion is laid out by the host instead.

import {isAsymmetric} from './equals.mjs';
import {pretty} from './format.mjs';

const CONTEXT = 5;
const show = (value) => pretty(value, {printBasicPrototype: false, maxDepth: 20, printErrors: true});
const tagOf = (value) => Object.prototype.toString.call(value);
const isReplaceable = (a, b) => tagOf(a) === tagOf(b) && ['[object Object]', '[object Array]'].includes(tagOf(a));
// Frozen values, such as React elements, have copies that can change.
const copyOf = (value) => {
  if (Array.isArray(value)) return [...value];
  const own = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(own)) Object.assign(own[key], {configurable: true}, 'value' in own[key] && {writable: true});
  return Object.create(Object.getPrototypeOf(value), own);
};
const set = (object, key, value) => Object.defineProperty(object, key, {value, enumerable: Object.getOwnPropertyDescriptor(object, key)?.enumerable ?? true, configurable: true, writable: true});

// Where an asymmetric matcher accepted a value, both sides show the value, so only real
// differences remain. The inputs are left alone; changed levels are copies.
export function reconcile(actual, expected, seen = new WeakSet()) {
  if (actual instanceof Error && expected instanceof Error && actual.cause !== undefined && expected.cause === undefined) {
    const {cause, ...rest} = Object.getOwnPropertyDescriptors(actual);
    return [Object.create(Object.getPrototypeOf(actual), rest), expected];
  }
  if (isAsymmetric(expected)) {
    const sample = unwrap(expected, actual);
    return sample === undefined ? [actual, expected] : reconcile(actual, sample, seen);
  }
  if (isAsymmetric(actual)) {
    const sample = unwrap(actual, expected);
    return sample === undefined ? [actual, expected] : reconcile(sample, expected, seen);
  }
  if (actual === expected || !isReplaceable(actual, expected) || seen.has(actual) || seen.has(expected)) return [actual, expected];
  seen.add(actual).add(expected);
  const [left, right] = [copyOf(actual), copyOf(expected)];
  for (const key of Reflect.ownKeys(expected)) {
    if (key === 'length' && Array.isArray(expected)) continue;
    const [a, b] = [actual[key], expected[key]];
    if (isAsymmetric(b) && b.asymmetricMatch(a, [])) set(right, key, a);
    else if (isAsymmetric(a) && a.asymmetricMatch(b, [])) set(left, key, b);
    else if (isAsymmetric(a) || isAsymmetric(b) || isReplaceable(a, b)) {
      const [x, y] = reconcile(a, b, seen);
      if (x !== a) set(left, key, x);
      if (y !== b) set(right, key, y);
    }
  }
  return [left, right];
}

const isContaining = (matcher) => isAsymmetric(matcher) && /^(?:Object|Array)Containing$/.test(matcher.toString());

// A failed `objectContaining` or `arrayContaining` as the plain value it checks. What it does not
// check is filled in from the other side.
function unwrap(matcher, other) {
  if (!isContaining(matcher) || matcher.asymmetricMatch(other, [])) return undefined;
  const {sample} = matcher;
  if (Array.isArray(sample)) return Array.isArray(other) ? fillArray(matcher, sample, other) : undefined;
  if (tagOf(sample) !== '[object Object]' || tagOf(other) !== '[object Object]') return undefined;
  return Object.defineProperties(copyOf(other), Object.getOwnPropertyDescriptors(sample));
}

function fillArray(matcher, sample, other) {
  const includes = (items, item) => Object.create(matcher, {sample: {value: [item]}}).asymmetricMatch(items, []);
  const found = sample.filter((item) => includes(other, item));
  const free = other.map((_, i) => i).filter((i) => !includes(found, other[i]));
  const filled = [...other];
  for (const item of sample.filter((one) => !includes(other, one))) {
    const like = isContaining(item) ? item.sample : item;
    const at = isAsymmetric(like) ? -1 : free.findIndex((i) => isReplaceable(other[i], like));
    if (at === -1) filled.push(item);
    else filled[free.splice(at, 1)[0]] = item;
  }
  return filled;
}

const kindOf = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value !== 'object') return typeof value;
  for (const type of [RegExp, Map, Set, Date]) if (value instanceof type) return type.name;
  return 'object';
};

// What the host needs to draw a difference: how to compare, and both sides printed.
export function compare(actual, expected) {
  if (typeof actual === 'string' && typeof expected === 'string') {
    if (actual === expected) return undefined;
    const isBlock = actual.includes('\n') || expected.includes('\n') || actual === '' || expected === '';
    return isBlock ? {kind: 'text', expected, actual} : {kind: 'label', expected: `"${expected}"`, actual: `"${actual}"`};
  }
  const [received, wanted] = reconcile(actual, expected);
  if (Object.is(wanted, received)) return undefined;
  const wantedKind = isAsymmetric(wanted) ? wanted.getExpectedType?.() : kindOf(wanted);
  if (wantedKind === undefined) return undefined;
  if (wantedKind !== kindOf(received)) return {kind: 'types', expected: show(wanted), actual: show(received)};
  if (isAsymmetric(wanted) && wantedKind === 'string') return undefined;
  return {kind: 'pretty', expected: show(wanted), actual: show(received)};
}

function align(a, b) {
  const best = Array.from({length: a.length + 1}, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i][j] = a[i].trimStart() === b[j].trimStart() ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const rows = [];
  let added = [];
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i].trimStart() === b[j].trimStart()) {
      rows.push(...added, [' ', b[j]]);
      added = [];
      i++;
      j++;
    } else if (i < a.length && (j === b.length || best[i + 1][j] >= best[i][j + 1])) rows.push(['-', a[i++]]);
    else added.push(['+', b[j++]]);
  }
  return [...rows, ...added];
}

const line = ([mark, text]) => (text ? `${mark} ${text}` : mark.trim());

export function changedLines(expected, actual) {
  const rows = align(expected === '' ? [] : expected.split('\n'), actual === '' ? [] : actual.split('\n'));
  const near = rows.map((_, i) => rows.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(([mark]) => mark !== ' '));
  if (near.every(Boolean)) return rows.map(line).join('\n');
  const out = [];
  let [a, b] = [0, 0];
  for (let i = 0; i < rows.length; ) {
    if (!near[i]) {
      a++;
      b++;
      i++;
      continue;
    }
    const [fromA, fromB, hunk] = [a, b, []];
    for (; i < rows.length && near[i]; i++) {
      if (rows[i][0] !== '+') a++;
      if (rows[i][0] !== '-') b++;
      hunk.push(line(rows[i]));
    }
    out.push(`@@ -${fromA + 1},${a - fromA} +${fromB + 1},${b - fromB} @@`, ...hunk);
  }
  return out.join('\n');
}

const SAME = 'Compared values have no visual difference.';

// The body of a difference as text, without the two heading lines.
export function differenceBody(expected, actual) {
  if (typeof expected === 'string' && typeof actual === 'string') return expected === actual ? '' : changedLines(expected, actual);
  const d = compare(actual, expected);
  if (!d) return Object.is(expected, actual) ? '' : SAME;
  if (d.kind === 'types') return `- Expected:\n${d.expected}\n\n+ Received:\n${d.actual}`;
  if (d.kind === 'pretty' && d.expected === d.actual) return SAME;
  return changedLines(d.expected, d.actual);
}

export function difference(expected, actual) {
  const body = differenceBody(expected, actual);
  return body === '' || body === SAME || body.startsWith('- Expected:') ? body : `- Expected\n+ Received\n\n${body}`;
}

export function differenceOrLabels(actual, expected) {
  const d = compare(actual, expected);
  return d?.kind === 'label' ? `Expected: ${d.expected}\nReceived: ${d.actual}` : difference(expected, actual);
}
