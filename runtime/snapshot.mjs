// Snapshot matching. The host parses and writes the files; this side compares and records.

import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {equals, iterableEquality, subsetEquality} from './equals.mjs';
import {AssertionError, define} from './expect.mjs';
import {pretty} from './format.mjs';
import {isMockFunction} from './spy.mjs';
import {current} from './state.mjs';

const mockSerializer = {
  test: isMockFunction,
  serialize(mock, config, pad, depth, seen, print) {
    const name = mock.getMockName();
    const label = `[MockFunction${name === 'vi.fn()' ? '' : ` ${name}`}]`;
    if (mock.mock.calls.length === 0) return label;
    const at = pad + config.step;
    const field = (key, value) => `${at}"${key}": ${print(value, config, at, depth, seen)}${config.min ? '' : ','}`;
    return `${label} {${config.outer}${field('calls', mock.mock.calls)}${config.min ? ', ' : config.outer}${field('results', mock.mock.results)}${config.outer}${pad}}`;
  }
};
current.serializers.push(mockSerializer);

const RUNTIME = new URL('./', import.meta.url).href;
const lf = (text) => text.replace(/\r\n|\r/g, '\n');
const pad = (text) => (text.includes('\n') ? `\n${text}\n` : text);
const unpad = (text) => (text.length > 2 && text.startsWith('\n') && text.endsWith('\n') ? text.slice(1, -1) : text);

export const serialize = (value) => {
  const options = {escapeRegex: true, escapeString: false, printBasicPrototype: false, printFunctionName: false, serializers: current.serializers, ...current.config.snapshotFormat};
  return lf(pretty(value, options));
};

export class SnapshotState {
  counts = new Map();
  tallies = {added: new Map(), matched: new Map(), unmatched: new Map(), updated: new Map()};
  keysByTest = new Map();
  inline = [];
  places = new Map();
  constructor(saved, update) {
    this.exists = saved !== null;
    this.saved = {...saved};
    this.data = {...saved};
    this.unchecked = new Set(Object.keys(this.data));
    this.update = update;
    this.dirty = false;
  }

  tally(kind, id) {
    const map = this.tallies[kind];
    map.set(id, (map.get(id) ?? 0) + 1);
  }

  // A retried test starts over, so its earlier attempt must leave nothing behind.
  clearTest(id) {
    for (const key of this.keysByTest.get(id) ?? []) {
      const name = key.replace(/ \d+$/, '');
      this.counts.set(name, Math.max(0, (this.counts.get(name) ?? 0) - 1));
      if (key in this.saved) this.data[key] = this.saved[key];
      else delete this.data[key];
    }
    this.keysByTest.delete(id);
    this.inline = this.inline.filter((entry) => entry.test !== id);
    for (const map of Object.values(this.tallies)) map.delete(id);
  }

  keepSkipped(name) {
    for (const key of this.unchecked) {
      if (key.startsWith(name) && /^ \d+$|^ > /.test(key.slice(name.length))) this.unchecked.delete(key);
    }
  }

  // `shown` is what to keep, when it is not the printed value, and `fits` compares it in its own way.
  match({test, name, received, inline, stack, matcher, shown, fits, isPolled}) {
    const count = (this.counts.get(name) ?? 0) + 1;
    const key = `${name} ${count}`;
    // A polled assertion may fit the next time, so a miss leaves nothing behind.
    if (isPolled && this.update !== 'all') {
      const before = matcher === undefined ? this.data[key] : inline;
      if (before !== undefined && !fits(before.trim())) return {key, actual: shown, expected: unpad(before.trim())};
    }
    this.counts.set(name, count);
    this.keysByTest.set(test.id, [...(this.keysByTest.get(test.id) ?? []), key]);
    const isInline = matcher !== undefined;
    if (!(isInline && key in this.data)) this.unchecked.delete(key);
    const text = pad(shown ?? serialize(received));
    if (isInline) {
      // One place in the source holds one snapshot, so a loop cannot fill it with several.
      const place = stack.split('\n').slice(1).find((line) => !line.includes(RUNTIME));
      if ((this.places.get(place) ?? text) !== text) throw Object.assign(new Error(`${matcher} with different snapshots cannot be called at the same location`), {actual: unpad(text), expected: unpad(this.places.get(place))});
      this.places.set(place, text);
    }
    const expected = isInline ? inline : this.data[key];
    const pass = fits && expected !== undefined ? fits(expected.trim()) : expected?.trim() === text.trim();
    const known = expected !== undefined;
    const persisted = isInline || this.exists;
    if (pass && !isInline && !fits) this.data[key] = text;

    const write = this.update === 'all' ? !pass : this.update === 'new' && (!known || !persisted);
    if (write) {
      this.tally(known && this.update === 'all' ? 'updated' : 'added', test.id);
      if (isInline) this.inline.push({test: test.id, stack, snapshot: text, matcher});
      else this.data[key] = text;
      this.dirty = true;
      return null;
    }
    if (pass) return this.tally('matched', test.id), null;
    this.tally('unmatched', test.id);
    return {key, actual: unpad(text).trim() === '' ? unpad(text) : unpad(text), expected: known ? unpad(expected.trim()) : undefined};
  }

  finish() {
    const sum = (map) => [...map.values()].reduce((total, n) => total + n, 0);
    const unchecked = [...this.unchecked];
    if (this.update === 'all' && unchecked.length > 0) {
      for (const key of unchecked) delete this.data[key];
      this.dirty = true;
    }
    return {
      added: sum(this.tallies.added), matched: sum(this.tallies.matched), unmatched: sum(this.tallies.unmatched), updated: sum(this.tallies.updated),
      unchecked, dirty: this.dirty, keys: Object.keys(this.data), values: Object.values(this.data),
      inline: this.inline.map(({stack, snapshot, matcher}) => ({stack, snapshot, matcher}))
    };
  }
}

function dedent(text) {
  const indent = text.match(/^([^\S\n]*)\S/m)?.[1];
  if (!indent) return text;
  const lines = text.split('\n');
  if (lines.length <= 2 || lines[0].trim() !== '' || lines.at(-1).trim() !== '') return text;
  for (let i = 1; i < lines.length - 1; i++) {
    if (lines[i] === '') continue;
    if (!lines[i].startsWith(indent)) return text;
    lines[i] = lines[i].slice(indent.length);
  }
  lines[lines.length - 1] = '';
  return lines.join('\n');
}

function merge(value, properties) {
  const merged = Array.isArray(value) ? [...value] : {...value};
  for (const [key, item] of Object.entries(properties)) {
    const nested = item && typeof item === 'object' && !item.$$typeof && merged[key] && typeof merged[key] === 'object';
    merged[key] = nested ? merge(merged[key], item) : item;
  }
  return merged;
}

export function verify(assertion, {received, properties, message, inline, matcher, stack, shown, fits}) {
  if (assertion.flags.negate) throw new Error(`${matcher ?? 'toMatchSnapshot'} cannot be used with "not"`);
  const {test} = assertion.flags;
  if (!test || !current.snapshot) throw new Error('Snapshot cannot be used outside of test');
  if (properties) {
    if (received === null || typeof received !== 'object') throw new Error('Received value must be an object when the matcher has properties');
    if (!equals(received, properties, [iterableEquality, subsetEquality])) {
      throw Object.assign(new Error('Snapshot properties mismatched'), {actual: received, expected: properties});
    }
    received = merge(received, properties);
  }
  const name = [test.fullTestName, ...(message ? [message] : [])].join(' > ');
  const miss = current.snapshot.match({test, name, received, inline: inline === undefined ? undefined : dedent(inline), matcher, stack, shown, fits, isPolled: fits && assertion.flags.poll});
  if (miss) throw Object.assign(new Error(`Snapshot \`${miss.key}\` mismatched`), {actual: miss.actual, expected: miss.expected, showDiff: miss.expected !== undefined});
}

function thrownBy(assertion) {
  if (typeof assertion._obj !== 'function') throw new Error(`expected must be a function, received ${typeof assertion._obj}`);
  try {
    assertion._obj();
  } catch (error) {
    return error;
  }
  throw new Error("snapshot function didn't throw");
}

export const whereCalled = (assertion) => (assertion.flags.origin ?? new Error('snapshot')).stack;

define(['toMatchSnapshot', 'matchSnapshot'], function (properties, message) {
  if (typeof properties === 'string') [properties, message] = [undefined, properties];
  verify(this, {received: this._obj, properties, message});
});
define('toMatchInlineSnapshot', function toMatchInlineSnapshot(properties, inline, message) {
  if (typeof properties === 'string') [properties, inline, message] = [undefined, properties, inline];
  verify(this, {received: this._obj, properties, inline, message, matcher: 'toMatchInlineSnapshot', stack: whereCalled(this)});
});
define('toThrowErrorMatchingSnapshot', function (message) {
  verify(this, {received: thrownBy(this), message});
});
define('toThrowErrorMatchingInlineSnapshot', function (inline, message) {
  verify(this, {received: thrownBy(this), inline, message, matcher: 'toThrowErrorMatchingInlineSnapshot', stack: whereCalled(this)});
});
define('toMatchFileSnapshot', async function (file) {
  if (!current.snapshot) throw new Error('Snapshot cannot be used outside of test');
  const path = resolve(dirname(current.file.path), file);
  const text = typeof this._obj === 'string' ? this._obj : serialize(this._obj);
  const saved = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  const {update} = current.snapshot;
  const id = this.flags.test?.id;
  if (saved === text) return void current.snapshot.tally('matched', id);
  if (update === 'all' || (update === 'new' && saved === undefined)) {
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, text);
    return void current.snapshot.tally(saved === undefined ? 'added' : 'updated', id);
  }
  current.snapshot.tally('unmatched', id);
  throw Object.assign(new AssertionError(`Snapshot \`${file}\` mismatched`), {actual: text, expected: saved, showDiff: saved !== undefined});
});
