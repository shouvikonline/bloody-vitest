// The project's bundle: every ES module the tests use, ready to run, in one file.
//
// Getting a module ready means finding it, reading it, compiling its TypeScript and working out where
// each import leads. That takes far longer than running it, and is the same for every test file. So
// it is done once: the bundle keeps the finished source, V8's compiled code and the address behind
// each import. Modules stay separate inside, which is what lets a test mock, spy on or reset one.
//
// Nothing is rebuilt as a whole. A module whose file changed is made ready again and added at the
// end, and the newest line for a module counts.

import {appendFileSync, closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeSync} from 'node:fs';
import {basename, dirname} from 'node:path';
import {digest, host} from './host.mjs';
import {codeTag, isReady, lockedNow, shelf} from './packages.mjs';

const RUNTIME = new URL('./', import.meta.url).href;
const STARTED = performance.timeOrigin;
const SEAL = 16;
const DAY = 86_400_000;
// Stands for the project's folder in the index, which would mostly consist of it.
const HERE = '\u0001';

let name = '';
let root = '';
let data;
let lines = 0;
let readTo = 0;
// By key: a line still to be parsed, or a record.
const records = new Map();
const fresh = new Set();

// ---- what is on disk now ----

// Asked once per test file, because a test may change files that the next one loads.
const stamps = new Map();
const times = new Map();

export function lookAgain() {
  stamps.clear();
  times.clear();
}

export function stampOf(path) {
  if (!stamps.has(path)) stamps.set(path, readStamp(path));
  return stamps.get(path);
}

export function readStamp(path) {
  const info = statSync(path, {bigint: true, throwIfNoEntry: false});
  return info ? `${info.size} ${info.mtimeNs}` : '- -';
}

function changedAt(dir) {
  if (!times.has(dir)) times.set(dir, statSync(dir, {throwIfNoEntry: false})?.mtimeMs ?? Infinity);
  return times.get(dir);
}

// ---- reading ----

const pathOf = (end) => `${shelf.dir}/${name}.${end}`;
const sealOf = (key, record) => digest(`${key} ${record.stamp} ${record.sizes}`).slice(0, SEAL);

const short = (text) => text.replaceAll(root, HERE);

// `settings` are the parts of the configuration that change what a module turns into.
export function openBundle(folder, settings) {
  root = folder;
  const key = JSON.stringify([import.meta.url, host.install, codeTag, settings]);
  name = shelf.dir ? `bundle-${digest(key).slice(0, 16)}` : '';
  if (!name || !isReady(name)) return;
  try {
    data = openSync(pathOf('src'), 'r');
    readLines();
  } catch {
    data = undefined;
  }
}

function readLines() {
  const text = readFileSync(pathOf('idx'), 'utf8');
  for (let end; (end = text.indexOf('\n', readTo)) >= 0; readTo = end + 1) {
    const tab = text.indexOf('\t', readTo);
    if (tab > end || tab < 0) continue;
    const key = text.slice(readTo, tab);
    records.set(key, text.slice(tab + 1, end));
    lines++;
  }
}

// A line cut short, by a full disk or a killed process, is no line.
function parse(line, key) {
  try {
    return {...JSON.parse(line.replaceAll(HERE, root)), key};
  } catch {
    return undefined;
  }
}

// The module kept under `key`, unless a file it was made from has changed since.
export function recall(key) {
  let record = records.get(short(key));
  if (typeof record === 'string') {
    record = parse(record, key);
    records.set(short(key), record);
  }
  if (!record || stampOf(record.path) !== record.stamp) return undefined;
  for (const [path, stamp] of Object.entries(record.also)) if (stampOf(path) !== stamp) return undefined;
  if (record.source === undefined && !readParts(record)) return undefined;
  // A new file can take the place of the one an import led to, so those are looked up again.
  if (record.dirs.some((dir) => changedAt(dir) > record.seen)) {
    Object.assign(record, {leads: Object.fromEntries(Object.entries(record.leads).filter(([, url]) => !isOwn(url))), dirs: [], seen: STARTED});
    fresh.add(record);
  }
  return record;
}

function readParts(record) {
  const [source, code, map] = record.sizes;
  const parts = Buffer.allocUnsafe(SEAL + source + code + map);
  try {
    // The seal tells a bundle that another process has started over.
    if (readSync(data, parts, 0, parts.length, record.at) < parts.length || parts.toString('latin1', 0, SEAL) !== sealOf(record.key, record)) return false;
  } catch {
    return false;
  }
  let at = SEAL;
  const take = (size) => parts.subarray(at, (at += size));
  record.source = take(source).toString();
  record.code = code > 0 ? take(code) : undefined;
  record.map = map > 0 ? take(map).toString() : undefined;
  return true;
}

// ---- adding ----

const isOwn = (url) => url.startsWith('file:') && !url.includes('/node_modules/') && !url.startsWith(RUNTIME);

// Keeps a module that was just made ready. `also` are other files its source depends on.
export function remember(key, {path, stamp, format, source = '', map, also = [], without = []}) {
  // Copied, since an array made in a test's context would keep all of that context alive.
  const record = {key, path, stamp, format, source, map, also: Object.fromEntries(Array.from(also, (file) => [file, stampOf(file)])), without: Array.from(without), leads: {}, dirs: [], seen: STARTED};
  records.set(short(key), record);
  fresh.add(record);
  return record;
}

export function rememberLead(record, specifier, url, path) {
  record.leads[specifier] = url;
  if (isOwn(url)) {
    const dir = dirname(path);
    for (const place of basename(path).startsWith('index.') ? [dir, dirname(dir)] : [dir]) if (!record.dirs.includes(place)) record.dirs.push(place);
  }
  fresh.add(record);
}

export const forget = (record) => void (records.delete(short(record.key)), fresh.delete(record));

// Notes a settings file that modules depend on, there or not. Changing one starts the bundle over.
export const consult = (path) => {
  if (!host.consulted.has(path)) host.consulted.set(path, readStamp(path));
  return path;
};

const lineOf = ({key, source, code, map, ...rest}) => `${short(`${key}\t${JSON.stringify(rest)}`)}\n`;

function append(added) {
  const file = openSync(pathOf('src'), 'a');
  try {
    let end = fstatSync(file).size;
    const parts = [];
    for (const record of added) {
      if (record.at !== undefined) continue;
      const own = [Buffer.from(record.source), record.code ?? Buffer.alloc(0), Buffer.from(record.map ?? '')];
      record.sizes = own.map((part) => part.length);
      record.at = end;
      parts.push(Buffer.from(sealOf(record.key, record), 'latin1'), ...own);
      end += SEAL + record.sizes[0] + record.sizes[1] + record.sizes[2];
    }
    const all = Buffer.concat(parts);
    for (let at = 0; at < all.length; ) at += writeSync(file, all, at);
  } finally {
    closeSync(file);
  }
  const text = added.map(lineOf).join('');
  appendFileSync(pathOf('idx'), text);
  readTo += text.length;
  lines += added.length;
}

// Writes what this process made ready. Files newer than the run may be a test's own work, which is
// not worth keeping.
export function keepBundle() {
  if (!name || fresh.size === 0) return;
  lockedNow(pathOf('all'), (put) => {
    const mine = [...fresh].filter((record) => Number(record.stamp.split(' ')[1]) / 1e6 < shelf.since);
    fresh.clear();
    const isThere = isReady(name) && readStamp(pathOf('idx')) !== '- -';
    if (isThere) {
      readLines();
      if (data !== undefined) closeSync(data);
      data = openSync(pathOf('src'), 'r');
    } else {
      removeBundle();
      removeOld();
      for (const record of mine) record.at = undefined;
    }
    const added = mine.filter((record) => {
      const other = records.get(short(record.key));
      records.set(short(record.key), record);
      if (typeof other !== 'string') return true;
      // Another process was first. Only what it does not know is worth adding.
      const known = parse(other, record.key);
      if (known?.stamp !== record.stamp) return true;
      Object.assign(record, {at: known.at, sizes: known.sizes});
      return known.seen < record.seen && known.dirs.some((dir) => changedAt(dir) > known.seen) || Object.keys(record.leads).some((specifier) => !(specifier in known.leads));
    });
    if (added.length === 0) return;
    if (lines > 2 * records.size + 2000) return void removeBundle();
    append(added);
    const settings = readSettings();
    const before = settings.size;
    // One that changed during the run keeps its first stamp, so the next run starts over.
    for (const [path, stamp] of host.consulted) if (!settings.has(path)) settings.set(path, stamp);
    if (!isThere || settings.size > before) put(pathOf('files'), [...settings].map(([path, stamp]) => `${stamp} ${path}\n`).join(''));
  });
}

function readSettings() {
  try {
    return new Map(readFileSync(pathOf('files'), 'utf8').split('\n').filter(Boolean).map((line) => /^(\S+ \S+) (.*)$/.exec(line).slice(1)).map(([stamp, path]) => [path, stamp]));
  } catch {
    return new Map();
  }
}

// Bundles for settings the project no longer has.
function removeOld() {
  for (const file of readdirSync(shelf.dir)) {
    if (file.startsWith('bundle-') && Date.now() - (statSync(`${shelf.dir}/${file}`, {throwIfNoEntry: false})?.mtimeMs ?? Infinity) > DAY) rmSync(`${shelf.dir}/${file}`, {force: true});
  }
}

function removeBundle() {
  for (const end of ['files', 'idx', 'src']) rmSync(pathOf(end), {force: true});
  readTo = lines = 0;
}
