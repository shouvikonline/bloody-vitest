// Loads CommonJS packages, and archives what they load.
//
// Starting jsdom or React means finding, reading and compiling hundreds of small files, in every
// worker. The first worker to load such a package keeps its whole require graph: the sources in one
// file, which request led where, and V8's compiled code. Each module is still its own script under
// its own name, so stack traces and `require.cache` look as they always do.
//
// Node cannot archive ES modules. Those inside a DOM environment, which nothing else shares, are
// bundled first when the project has a bundler.

import {closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import Module, {createRequire, isBuiltin} from 'node:module';
import {dirname, extname} from 'node:path';
import vm from 'node:vm';
import {digest} from './host.mjs';

// Fewer modules than this load about as fast from their own files.
const WORTHWHILE = 8;
const LOCK_EXPIRES = 60_000;
// Requests the loader hooks answer, and so must reach Node.
const HOOKED = /^(?:vitest|@jest\/globals)(?:\/|$)/;
// V8 refuses compiled code from another version of itself, or for other flags.
const flags = [...process.execArgv, ...(process.env.NODE_OPTIONS ?? '').split(' ')].filter((flag) => !/^--(?:inspect|cpu-prof|heap-prof)/.test(flag));
export const codeTag = digest([process.versions.v8, process.arch, ...flags].join());

export let shelf = {dir: '', ready: new Set(), since: Infinity};
const opened = new Map();
const stored = new Map();
const edges = new Map();
// What was entered, and how to bundle the ES modules inside, if at all.
const entries = new Map();
const scripts = new Map();
const esModules = new Set();
const kept = new Set();

const nameOf = (entry) => digest(entry).slice(0, 16);

export function useArchives({dir, ready, since}) {
  shelf = {dir, ready: new Set(ready), since};
}

// Ready when the host checked it, or when another worker wrote it during this run.
export function isReady(name) {
  if (shelf.ready.has(name)) return true;
  try {
    return statSync(`${shelf.dir}/${name}.files`).mtimeMs >= shelf.since;
  } catch {
    return false;
  }
}

class Archive {
  constructor(name) {
    this.path = `${shelf.dir}/${name}`;
    this.sources = readFileSync(`${this.path}.src`);
    this.modules = JSON.parse(readFileSync(`${this.path}.idx`, 'utf8'));
    try {
      const file = readFileSync(`${this.path}.${codeTag}.v8`);
      const size = this.modules.length * 8;
      this.places = new Uint32Array(file.buffer.slice(file.byteOffset, file.byteOffset + size));
      this.code = file.subarray(size);
    } catch {
      this.code = null;
    }
    this.modules.forEach(({file}, at) => {
      if (!stored.has(file)) stored.set(file, {archive: this, at});
    });
  }
  text(at) {
    const {start, size} = this.modules[at];
    return this.sources.toString('utf8', start, start + size);
  }
  compiled(at) {
    const size = this.code ? this.places[2 * at + 1] : 0;
    return size > 0 ? this.code.subarray(this.places[2 * at], this.places[2 * at] + size) : undefined;
  }
  target(at, request) {
    const to = this.modules[at].leads[request];
    return to === undefined ? undefined : this.modules[to].file;
  }
}

function openFor(entry) {
  const name = nameOf(entry);
  if (opened.has(name) || !isReady(name)) return;
  try {
    opened.set(name, new Archive(name));
  } catch {
    // Unreadable is the same as absent.
    shelf.ready.delete(name);
  }
}

const textOf = (file) => {
  const found = stored.get(file);
  return found ? found.archive.text(found.at) : readFileSync(file, 'utf8');
};

function scriptOf(file, dynamicImport) {
  let script = scripts.get(file);
  if (script) return script;
  const found = stored.get(file);
  const text = textOf(file);
  const isBundled = found?.archive.modules[found.at].bundled;
  script = new vm.Script(`(function (exports, require, module, __filename, __dirname) { ${text.startsWith('#!') ? `//${text}` : text}\n})`, {
    filename: isBundled ? `${file}?bundled` : file, cachedData: found?.archive.compiled(found.at), importModuleDynamically: dynamicImport
  });
  script.identifier = file;
  scripts.set(file, script);
  return script;
}

// Where a request leads. Answers from the archive cost nothing, others are remembered for one.
function follow(request, module) {
  const file = module.filename;
  const found = stored.get(file);
  const target = found?.archive.target(found.at, request) ?? edges.get(file)?.[request];
  if (target) return target;
  const resolved = Module._resolveFilename(request, module);
  if (!edges.has(file)) edges.set(file, {});
  edges.get(file)[request] = resolved;
  return resolved;
}

const isLoadable = (file) => ['.js', '.cjs', '.json'].includes(extname(file)) || !/\.\w+$/.test(file);

// A CommonJS loader over `cache`. `context` runs modules elsewhere than in this one; `other` loads
// what is not CommonJS: built-in modules, addons and ES modules.
export function commonJs({cache, context, newExports = () => ({}), parseJson = JSON.parse, dynamicImport, isEsm, other}) {
  function load(file, parent) {
    const known = cache[file];
    if (known) return known.exports;
    if (!stored.has(file) && (!isLoadable(file) || isEsm(file))) {
      esModules.add(file);
      return other(file, parent);
    }
    const module = new Module(file, parent);
    module.exports = newExports();
    module.filename = file;
    module.paths = Module._nodeModulePaths(dirname(file));
    cache[file] = module;
    try {
      if (file.endsWith('.json')) module.exports = parseJson(textOf(file).replace(/^\uFEFF/, ''));
      else {
        let script;
        try {
          script = scriptOf(file, dynamicImport);
        } catch (error) {
          // An ES module that nothing marks as one only shows when it does not parse.
          if (error?.name !== 'SyntaxError' || file.endsWith('.cjs')) throw error;
          delete cache[file];
          esModules.add(file);
          return other(file, parent);
        }
        const run = context ? script.runInContext(context) : script.runInThisContext();
        run.call(module.exports, module.exports, requireFrom(module), module, file, dirname(file));
      }
    } catch (error) {
      delete cache[file];
      throw error;
    }
    module.loaded = true;
    return module.exports;
  }

  function requireFrom(module) {
    const request = (id) => {
      if (HOOKED.test(id) || isBuiltin(id)) return other(id, module);
      return load(follow(id, module), module);
    };
    const native = () => createRequire(module.filename);
    request.resolve = Object.assign((id, options) => native().resolve(id, options), {paths: (id) => native().resolve.paths(id)});
    request.cache = cache;
    request.extensions = Module._extensions;
    request.main = undefined;
    module.require = request;
    return request;
  }

  return {
    load,
    // Loads a package on behalf of the project, from its archive when there is one.
    enter(file, findBundler) {
      openFor(file);
      if (!entries.has(file)) entries.set(file, findBundler);
      return load(file);
    }
  };
}

// ---- keeping what was loaded ----

// Where a module's requests led, by file.
function leadsOf(file) {
  const found = stored.get(file);
  const known = found ? Object.entries(found.archive.modules[found.at].leads).map(([id, to]) => [id, found.archive.modules[to].file]) : [];
  return {...Object.fromEntries(known), ...edges.get(file)};
}

const isKept = (file) => scripts.has(file) || file.endsWith('.json');

// The modules under an entry: those that are scripts here, and those that are not.
function reachable(entry) {
  const inside = new Set(isKept(entry) ? [entry] : []);
  const foreign = new Set(isKept(entry) ? [] : [entry]);
  for (const file of inside) for (const target of Object.values(leadsOf(file))) (isKept(target) ? inside : foreign).add(target);
  return {inside: [...inside], foreign: [...foreign].filter((file) => esModules.has(file) && !file.endsWith('.node'))};
}

// ES modules as CommonJS ones. Chunks they share become modules of their own.
async function bundle(files, {rolldown}) {
  const build = await rolldown({input: Object.fromEntries(files.map((file, i) => [`m${i}`, file])), platform: 'node', external: (id) => isBuiltin(id), logLevel: 'silent'});
  try {
    const {output} = await build.generate({format: 'cjs', exports: 'named', keepNames: true, entryFileNames: '[name].cjs', chunkFileNames: '[name]-[hash].cjs'});
    const fileOf = (name) => (/^m\d+\.cjs$/.test(name) ? files[Number.parseInt(name.slice(1), 10)] : `${files[0]}.${name}`);
    return output.map(({fileName, code, imports, dynamicImports, moduleIds}) => ({
      file: fileOf(fileName), code, sources: moduleIds.filter((id) => id.startsWith('/')),
      leads: Object.fromEntries([...imports, ...dynamicImports].filter((name) => !isBuiltin(name)).map((name) => [`./${name}`, fileOf(name)]))
    }));
  } finally {
    await build.close();
  }
}

function lock(path) {
  const lock = `${path}.lock`;
  try {
    if (Date.now() - statSync(lock).mtimeMs > LOCK_EXPIRES) rmSync(lock);
  } catch {
    // Not locked.
  }
  try {
    mkdirSync(dirname(path), {recursive: true});
    const handle = openSync(lock, 'wx');
    return () => {
      closeSync(handle);
      rmSync(lock, {force: true});
    };
  } catch {
    return undefined;
  }
}

const put = (name, data) => {
  writeFileSync(`${name}.${process.pid}`, data);
  renameSync(`${name}.${process.pid}`, name);
};

// One worker writes; the others find the lock and leave it to that one.
async function locked(path, write) {
  const unlock = lock(path);
  if (!unlock) return;
  try {
    await write(put);
  } catch {
    // A full or read-only disk, or a package that does not bundle, only costs the next run its start.
  } finally {
    unlock();
  }
}

// The same for a short write that every worker has a part in, so they take turns.
export function lockedNow(path, write) {
  let unlock;
  for (let tries = 0; !(unlock = lock(path)); tries++) {
    if (tries === 60) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4);
  }
  try {
    write(put);
  } catch {
    // As above.
  } finally {
    unlock();
  }
}

function writeCode(path, files, put) {
  const places = new Uint32Array(files.length * 2);
  const parts = [];
  let end = 0;
  files.forEach((file, i) => {
    const code = scripts.get(file)?.createCachedData();
    if (!code) return;
    places.set([end, code.length], 2 * i);
    parts.push(code);
    end += code.length;
  });
  put(`${path}.${codeTag}.v8`, Buffer.concat([Buffer.from(places.buffer), ...parts]));
}

function writeArchive(entry, findBundler, watched) {
  const path = `${shelf.dir}/${nameOf(entry)}`;
  return locked(path, async (put) => {
    const {inside, foreign} = reachable(entry);
    const bundler = foreign.length > 0 ? findBundler?.() : undefined;
    const bundled = bundler ? await bundle(foreign, bundler) : [];
    if (inside.length < WORTHWHILE && bundled.length === 0) return;
    const parts = [...inside.map((file) => ({file, text: readFileSync(file), leads: leadsOf(file)})), ...bundled.map(({file, code, leads}) => ({file, text: Buffer.from(code), leads, bundled: true}))];
    const at = new Map(parts.map(({file}, i) => [file, i]));
    let start = 0;
    const modules = parts.map(({file, text, leads, bundled: isBundled}) => {
      const place = {file, start, size: text.length, leads: Object.fromEntries(Object.entries(leads).filter(([, target]) => at.has(target)).map(([id, target]) => [id, at.get(target)])), bundled: isBundled};
      start += text.length;
      return place;
    });
    put(`${path}.src`, Buffer.concat(parts.map(({text}) => text)));
    put(`${path}.idx`, JSON.stringify(modules));
    // Bundled code has not run yet, so whoever loads the archive first adds its compiled code.
    if (bundled.length === 0) writeCode(path, inside, put);
    // Written last: this is what says that the rest is there, and what the host checks.
    const stamps = [...new Set([...inside, ...bundled.flatMap(({sources}) => sources), ...watched])].map((file) => {
      const {size, mtimeNs} = statSync(file, {bigint: true});
      return `${size} ${mtimeNs} ${file}`;
    });
    put(`${path}.files`, `${stamps.join('\n')}\n`);
  });
}

// Called when a test file is over. `watched` are files that change when packages are installed.
export async function keepArchives(watched) {
  if (!shelf.dir) return;
  for (const [entry, findBundler] of entries) {
    if (kept.has(entry)) continue;
    kept.add(entry);
    const archive = opened.get(nameOf(entry));
    if (!archive) await writeArchive(entry, findBundler, watched);
    else if (!archive.code) await locked(`${archive.path}.${codeTag}`, (put) => writeCode(archive.path, archive.modules.map(({file}) => file), put));
  }
  entries.clear();
}
