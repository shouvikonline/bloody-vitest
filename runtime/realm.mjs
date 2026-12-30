// The module loader tests run on. It takes modules from the project's bundle when it can, and makes
// them ready and adds them when it cannot.
//
// With `vmForks` each test file gets a loader of its own over a fresh `vm` context, in a process that
// runs many. Compiled code, resolved paths and the DOM library are shared; module state is not.
//
// It offers what Node's loader offers to `registerHooks`, and a little more to keep mocks and bundled
// modules apart. mocker.mjs answers.

import {readFileSync} from 'node:fs';
import Module, {createRequire, isBuiltin, stripTypeScriptTypes, syncBuiltinESMExports} from 'node:module';
import {dirname, extname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {forget, recall, remember, rememberLead, stampOf} from './bundle.mjs';
import {isModule, packageType} from './files.mjs';
import {HOST, host} from './host.mjs';
import {commonJs} from './packages.mjs';

const RUNTIME = new URL('./', import.meta.url).href;
const HOOKED = /^(?:vitest|@jest\/globals)(?:\/|$)/;
const MOCKS = Symbol.for('bvitest.mocks');

const paths = new Map();
const wasm = new Map();
const worlds = new WeakMap();
let active;

const outside = (url) => url.includes('/node_modules/');
const pathOf = (url) => fileURLToPath(url.split('?')[0]);

function resolveNative(specifier, parentURL, required) {
  if (isBuiltin(specifier)) return {url: specifier.startsWith('node:') ? specifier : `node:${specifier}`, format: 'builtin'};
  if (/^(?:file|data):/.test(specifier)) return {url: specifier};
  if (!required && /^\.{1,2}\/[\w\-./@]+$/.test(specifier) && parentURL.startsWith('file:')) return {url: new URL(specifier, parentURL).href};
  const key = `${required ? 'require' : 'import'}\0${parentURL}\0${specifier}`;
  if (!paths.has(key)) paths.set(key, required ? pathToFileURL(createRequire(parentURL).resolve(specifier)).href : import.meta.resolve(specifier, parentURL));
  return {url: paths.get(key)};
}

// WebAssembly as an ES module, the way Node's own loader joins the two.
function readWasm(url, bytes) {
  const module = new WebAssembly.Module(bytes);
  wasm.set(url, module);
  const from = [...new Set(WebAssembly.Module.imports(module).map((entry) => entry.module))];
  return `${from.map((name, i) => `import * as m${i} from ${JSON.stringify(name)};`).join('\n')}
const {exports} = new WebAssembly.Instance(globalThis[Symbol.for('bvitest.host')].wasm.get(${JSON.stringify(url)}), {${from.map((name, i) => `${JSON.stringify(name)}: m${i}`).join(', ')}});
${WebAssembly.Module.exports(module).map(({name}, i) => `const v${i} = exports[${JSON.stringify(name)}];\nexport {v${i} as ${JSON.stringify(name)}};`).join('\n')}`;
}

function readData(url) {
  const [, type, encoding, body] = /^data:([^;,]*)(?:;([^,]*))?,(.*)$/s.exec(url) ?? [];
  if (type === 'application/wasm') {
    if (!encoding) throw new Error('Missing data URI encoding');
    if (encoding !== 'base64') throw new Error(`Invalid data URI encoding: ${encoding}`);
    return {format: 'module', source: readWasm(url, Buffer.from(body, 'base64'))};
  }
  const source = encoding === 'base64' ? Buffer.from(body, 'base64').toString() : decodeURIComponent(body);
  if (type === 'application/json') return {format: 'json', source};
  if (type !== 'text/javascript') throw Object.assign(new TypeError(`Unknown module format: ${type} for URL ${url}`), {code: 'ERR_UNKNOWN_MODULE_FORMAT'});
  return {format: 'module', source};
}

function readNative(url) {
  if (url.startsWith('data:')) return readData(url);
  const path = pathOf(url);
  const kind = extname(path);
  if (kind === '.json') return {format: 'json', source: readFileSync(path, 'utf8')};
  if (kind === '.cjs' || kind === '.node') return {format: 'commonjs'};
  if (/^\.[cm]?ts$/.test(kind)) {
    const text = readFileSync(path, 'utf8');
    return {format: kind === '.mts' || (kind === '.ts' && (packageType(dirname(path)) === 'module' || isModule(path, text))) ? 'module' : 'commonjs', source: stripTypeScriptTypes(text)};
  }
  // Its source names something that only this process has.
  if (kind === '.wasm') return {format: 'module', source: readWasm(url, readFileSync(path)), isLive: true};
  const source = readFileSync(path, 'utf8');
  const type = kind === '.mjs' ? 'module' : packageType(dirname(path));
  return type === 'module' || (type === undefined && isModule(path, source)) ? {format: 'module', source} : {format: 'commonjs'};
}

// Shared by every context, so they must not hold on to one: whose turn it is decides.
const importFromScript = (specifier, script) => active.importFrom(specifier, pathToFileURL(script.identifier).href);
const importFromModule = (specifier, module) => (worlds.get(module.context) ?? active).importFrom(specifier, module.identifier);

export class Realm {
  modules = new Map();
  // What each module was made from.
  records = new WeakMap();
  builtins = new Map();
  cache = Object.create(null);
  maps = new Map();
  hooks = null;

  // Without a context, modules run in this one.
  constructor(context, extra) {
    this.context = context;
    this.global = context ? vm.runInContext('globalThis', context) : globalThis;
    if (context) worlds.set(context, this);
    this.given = new Set(Reflect.ownKeys(this.global));
    active = this;
    const inner = context ? vm.runInContext('({Object, JSON})', context) : {Object, JSON};
    this.packages = commonJs({
      cache: this.cache, context, dynamicImport: importFromScript,
      newExports: () => new inner.Object(),
      parseJson: (text) => inner.JSON.parse(text),
      isEsm: (file) => file.endsWith('.mjs') || (file.endsWith('.js') && packageType(dirname(file)) === 'module'),
      other: (id, parent) => this.require(id, parent ? pathToFileURL(parent.filename).href : `${RUNTIME}realm.mjs`)
    });
    const own = {...extra, hasRealm: true, wasm, createRequire: (from) => this.createRequire(from), loadPackage: this.packages.enter};
    if (context) Object.defineProperty(this.global, HOST, {value: {...host, ...own}, configurable: true});
    else Object.assign(host, own);
  }

  // ---- finding and reading ----

  resolve(specifier, parentURL, required = false) {
    // What a package asks for only depends on the package, unless it asks for something mocked.
    const key = outside(parentURL) && !HOOKED.test(specifier) && `${required}\0${parentURL}\0${specifier}`;
    const known = key && paths.get(key);
    if (known && !(!required && this.global[MOCKS]?.has(known))) return known;
    const next = (id, context) => resolveNative(id, context.parentURL, required);
    const context = {parentURL, conditions: required ? ['require', 'node'] : ['node', 'import'], importAttributes: {}};
    const {url} = this.hooks ? this.hooks.resolve(specifier, context, next) : next(specifier, context);
    if (key && /^(?:file|node):/.test(url)) paths.set(key, url);
    return url;
  }

  read(url, required) {
    if (outside(url) || !this.hooks) return url.startsWith('bv') ? this.hooks.load(url, {}, readNative) : readNative(url);
    return this.hooks.load(url, {conditions: required ? ['require', 'node'] : ['node', 'import']}, readNative);
  }

  // ---- ES modules ----

  moduleFor(url) {
    const known = this.modules.get(url);
    if (known) return known;
    const module = this.make(url);
    // Reading a mock can run its factory, which may have loaded this very module.
    if (!this.modules.has(url)) this.modules.set(url, module);
    return this.modules.get(url);
  }

  make(url) {
    if (url.startsWith('node:')) return this.wrap(url, this.builtin(url));
    const kept = this.recall(url);
    if (kept) return this.compile(url, kept);
    // The stamp comes first: a file that changes while it is read must not pass for the old one.
    const path = url.startsWith('file:') ? pathOf(url) : undefined;
    const stamp = path && stampOf(path);
    const made = this.read(url, false);
    const {format, source} = made;
    if (format === 'module') return this.compile(url, path && !made.isLive ? remember(this.keysOf(url)[made.isWhole ? 'next' : 'key'], {...made, source: String(source), path, stamp}) : {source: String(source)});
    if (format === 'json') return new vm.SyntheticModule(['default'], this.setter({default: this.global.JSON.parse(String(source))}), {context: this.context, identifier: url});
    return this.wrap(url, this.requireURL(url));
  }

  keysOf = (url) => (this.hooks && !outside(url) && !url.startsWith(RUNTIME) ? this.hooks.keysOf(url) : {key: ` ${url}`});

  recall(url) {
    if (!url.startsWith('file:')) return undefined;
    const {key, next} = this.keysOf(url);
    const record = recall(key);
    if (!record || !next) return record;
    const fit = this.hooks.suits(record);
    if (fit === 'fine') return record;
    const whole = fit === 'mocked' ? recall(next) : undefined;
    return whole && this.hooks.suits(whole) === 'fine' ? whole : undefined;
  }

  setter = (values) =>
    function () {
      for (const [name, value] of Object.entries(values)) this.setExport(name, value);
    };

  // Something that is not an ES module, seen as one.
  wrap(url, exports) {
    const isKeyed = exports !== null && ['object', 'function'].includes(typeof exports);
    const names = isKeyed ? Object.keys(exports).filter((name) => name !== 'default' && name !== 'module.exports') : [];
    return new vm.SyntheticModule([...names, 'default', ...(url.startsWith('node:') ? [] : ['module.exports'])], function () {
      for (const name of names) this.setExport(name, exports[name]);
      this.setExport('default', exports);
      if (!url.startsWith('node:')) this.setExport('module.exports', exports);
    }, {context: this.context, identifier: url});
  }

  compile(url, record) {
    if (record.map) this.addMap(url, record.map);
    const options = {identifier: url, context: this.context, importModuleDynamically: importFromModule, initializeImportMeta: this.fillMeta};
    let module;
    try {
      if (record.code) module = new vm.SourceTextModule(record.source, {...options, cachedData: record.code});
    } catch (error) {
      if (error.code !== 'ERR_VM_MODULE_CACHED_DATA_REJECTED') throw locate(error, url, record.source);
    }
    try {
      module ??= new vm.SourceTextModule(record.source, options);
    } catch (error) {
      if (record.key) forget(record);
      throw locate(error, url, record.source);
    }
    if (record.key) record.code ??= module.createCachedData();
    this.records.set(module, record);
    return module;
  }

  fillMeta = (meta, {identifier}) => {
    meta.url = identifier;
    if (identifier.startsWith('file:')) Object.assign(meta, {filename: pathOf(identifier), dirname: dirname(pathOf(identifier))});
    meta.resolve = (specifier, parent = identifier) => this.resolve(specifier, String(parent));
  };

  // The address behind one of a module's imports, looked up only when the bundle does not have it.
  follow(module, specifier) {
    const record = this.records.get(module);
    const parentURL = module.identifier;
    if (specifier === 'bv:self') return parentURL;
    if (!record?.key || specifier.startsWith('bv:')) return this.resolve(specifier, parentURL);
    const lead = record.leads[specifier];
    const known = lead && (this.hooks ? this.hooks.follow(lead, parentURL) : lead);
    if (known) return known;
    const url = this.resolve(specifier, parentURL);
    const plain = this.hooks ? this.hooks.leadOf(url) : url;
    if (!lead && plain) rememberLead(record, specifier, plain, plain.startsWith('file:') ? pathOf(plain) : '');
    return url;
  }

  // Loads and links everything a module needs. All of it is synchronous, so no other import can
  // find a graph half done.
  link(root) {
    const targets = new Map();
    const waiting = [root];
    try {
      while (waiting.length > 0) {
        const module = waiting.pop();
        if (module.status !== 'unlinked' || targets.has(module)) continue;
        const found = module.moduleRequests.map(({specifier}) => this.moduleFor(this.follow(module, specifier)));
        targets.set(module, found);
        waiting.push(...found);
      }
      for (const [module, found] of targets) if (module.status === 'unlinked') module.linkRequests(found);
      if (root.status !== 'evaluated') root.instantiate();
      for (const [module, found] of targets) this.checkAbsent(module, found);
    } catch (error) {
      for (const module of targets.keys()) if (module.status === 'unlinked' || error.isOutdated) this.modules.delete(module.identifier);
      throw this.blame(error, targets);
    }
  }

  // A name left out of a kept module because nothing exported it may be exported by now.
  checkAbsent(module, found) {
    const record = this.records.get(module);
    if (!record?.without?.length) return;
    const hasNow = module.moduleRequests.some(({specifier}, i) => record.without.some((entry) => entry.startsWith(`${specifier}\0`) && entry.slice(specifier.length + 1) in found[i].namespace));
    if (!hasNow) return;
    forget(record);
    throw Object.assign(new Error('outdated'), {isOutdated: true});
  }

  // Says which import asked for a name that does not exist, as Node's own loader does.
  blame(error, targets) {
    const [, specifier, name] = /^The requested module '(.+)' does not provide an export named '(.+)'$/.exec(error?.message ?? '') ?? [];
    if (!specifier) return error;
    for (const module of targets.keys()) {
      if (!module.moduleRequests.some((request) => request.specifier === specifier)) continue;
      const lines = (this.records.get(module)?.source ?? '').split('\n');
      const at = lines.findIndex((line) => line.includes(specifier));
      if (!lines.some((line) => new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`).test(line))) continue;
      error.stack = `${module.identifier}:${at + 1}\n${lines[at]}\n^\n${error.stack}`;
      return error;
    }
    return error;
  }

  async evaluate(module) {
    if (module.status === 'errored') throw module.error;
    if (module.status === 'unlinked') this.link(module);
    if (module.status !== 'evaluating') await module.evaluate();
    return module;
  }

  importFrom = async (specifier, parentURL) => this.evaluate(this.moduleFor(this.resolve(specifier, parentURL)));

  // ---- require ----

  createRequire(from) {
    const parentURL = String(from).startsWith('file:') ? String(from) : pathToFileURL(String(from)).href;
    const native = createRequire(parentURL);
    const require = (id) => this.require(id, parentURL);
    return Object.assign(require, {resolve: Object.assign((id, options) => (options ? native.resolve(id, options) : ((url) => (url.startsWith('file:') ? pathOf(url) : url))(this.resolve(id, parentURL, true))), {paths: native.resolve.paths}), cache: this.cache, extensions: Module._extensions, main: undefined});
  }

  require(id, parentURL) {
    if (isBuiltin(id)) return this.builtin(id);
    return this.requireURL(id.startsWith('/') && outside(id) ? pathToFileURL(id).href : this.resolve(id, parentURL, true));
  }

  requireURL(url) {
    if (url.startsWith('node:')) return this.builtin(url);
    const path = pathOf(url);
    if (path.endsWith('.node')) return createRequire(url)(path);
    const {format, source} = this.read(url, true);
    if (format === 'module') return this.requireModule(url);
    if (format === 'json') return (this.cache[path] ??= {exports: this.global.JSON.parse(String(source))}).exports;
    return outside(url) ? this.packages.load(path) : this.run(path, String(source ?? readFileSync(path, 'utf8')));
  }

  // The project's own CommonJS files, whose requires go through the hooks.
  run(path, source) {
    if (this.cache[path]) return this.cache[path].exports;
    const module = new Module(path);
    Object.assign(module, {exports: new this.global.Object(), filename: path, require: this.createRequire(path)});
    this.cache[path] = module;
    try {
      const script = new vm.Script(`(function (exports, require, module, __filename, __dirname) { ${source}\n})`, {filename: path, importModuleDynamically: importFromScript});
      script.identifier = path;
      (this.context ? script.runInContext(this.context) : script.runInThisContext()).call(module.exports, module.exports, module.require, module, path, dirname(path));
    } catch (error) {
      delete this.cache[path];
      throw error;
    }
    return module.exports;
  }

  requireModule(url) {
    const module = this.moduleFor(url);
    if (module.status === 'errored') throw module.error;
    if (module.status === 'unlinked') this.link(module);
    if (module.hasAsyncGraph?.()) throw Object.assign(new Error(`require() cannot be used on an ESM graph with top-level await. Use import() instead: ${url}`), {code: 'ERR_REQUIRE_ASYNC_MODULE'});
    if (module.status === 'linked') module.evaluate().catch(() => {});
    if (module.status === 'errored') throw module.error;
    return 'module.exports' in module.namespace ? module.namespace['module.exports'] : module.namespace;
  }

  // ---- built-in modules ----

  builtin(id) {
    const name = id.startsWith('node:') ? id : `node:${id}`;
    if (!this.builtins.has(name)) this.builtins.set(name, name === 'node:module' ? this.moduleModule() : createRequire(RUNTIME)(id));
    return this.builtins.get(name);
  }

  // `node:module` for this context: its `require` stays inside, and hooks come here.
  moduleModule() {
    const own = function (...args) {
      return Reflect.construct(Module, args, new.target ?? own);
    };
    for (const key of Object.keys(Module)) own[key] = Module[key];
    own.prototype = Module.prototype;
    return Object.assign(own, {
      Module: own, _cache: this.cache,
      createRequire: (from) => this.createRequire(from),
      registerHooks: (hooks) => {
        this.hooks = hooks;
        return {deregister() {}};
      },
      syncBuiltinESMExports: () => {
        syncBuiltinESMExports();
        for (const [name, exports] of this.builtins) {
          const module = this.modules.get(name);
          if (module?.status === 'evaluated') for (const key of Object.keys(module.namespace)) if (key !== 'default') module.setExport(key, exports[key]);
        }
      }
    });
  }

  // ---- source maps ----

  // Node applies maps only to modules it loaded, so stacks are put together here once there is one.
  addMap(url, text) {
    if (this.maps.size === 0) for (const type of new Set([this.global.Error, Error])) if ((type.prepareStackTrace?.name ?? NODE_OWN) === NODE_OWN) type.prepareStackTrace = describeStack;
    this.maps.set(url, text);
  }

  // Where a place in a module was before it was compiled.
  original(url, line, column) {
    let map = this.maps.get(url);
    if (typeof map === 'string') this.maps.set(url, (map = new Module.SourceMap(JSON.parse(Buffer.from(map, 'base64').toString()))));
    const entry = map?.findEntry(line - 1, column - 1);
    return entry?.originalLine === undefined ? undefined : `${entry.originalLine + 1}:${entry.originalColumn + 1}`;
  }

  // Node keeps a context alive as long as anything in it is, so what the file added is let go. The rest
  // stays: a DOM library may still have an event to deliver.
  close() {
    for (const key of Reflect.ownKeys(this.global)) {
      try {
        if (!this.given.has(key) && Object.getOwnPropertyDescriptor(this.global, key)?.configurable) delete this.global[key];
      } catch {
        // Some of a window's properties refuse.
      }
    }
    this.modules.clear();
    this.maps.clear();
    this.builtins.clear();
    for (const file of Object.keys(this.cache)) delete this.cache[file];
  }
}

// What Node does by default, with places mapped back. Someone else's way of doing it stays.
const NODE_OWN = 'ErrorPrepareStackTrace';
function describeStack(error, frames) {
  let title;
  try {
    title = Error.prototype.toString.call(error);
  } catch {
    title = '<error>';
  }
  const places = frames.map((frame) => String(frame).replace(/(file:\/\/[^\s()]+?):(\d+):(\d+)/, (whole, url, line, column) => {
    const place = active.original(url, Number(line), Number(column));
    return place ? `${url}:${place}` : whole;
  }));
  return [title, ...places].join('\n    at ');
}

// `vm` does not say where a syntax error is; the TypeScript parser does.
function locate(error, url, source) {
  if (error?.name !== 'SyntaxError') return error;
  try {
    stripTypeScriptTypes(source);
  } catch (other) {
    const [, line, caret] = /^:(\d+)\n(?:.*\n)*?( *)\^/.exec(other.stack) ?? [];
    if (line) error.stack = `SyntaxError: ${error.message}\n    at ${url}:${line}:${caret.length + 1}`;
  }
  return error;
}
