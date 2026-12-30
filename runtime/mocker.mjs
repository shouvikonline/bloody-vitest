// Module resolution, loading and mocking, on Node's synchronous loader hooks.

import {globSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync} from 'node:fs';
import {createRequire, isBuiltin, registerHooks, stripTypeScriptTypes} from 'node:module';
import {basename, dirname, relative, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {directImports} from './barrels.mjs';
import {metaEnv} from './env.mjs';
import {findTool, isFilePath, isModule, packageType} from './files.mjs';
import {builtin, digest, host} from './host.mjs';
import {automock, exportSetters, forgetImports, plainModules, watchImports} from './spy.mjs';
import {current} from './state.mjs';

const RUNTIME = new URL('./', import.meta.url).href;
const EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json', '.cjs'];
const STYLE = /\.(?:css|s[ac]ss|less|styl(?:us)?|p(?:ost)?css|sss)$/;
const ASSET = /\.(?:apng|bmp|png|jpe?g|jfif|pjpeg|pjp|gif|svg|ico|webp|avif|cur|jxl|mp[34]|webm|ogg|wav|flac|aac|opus|mov|m4a|vtt|woff2?|eot|ttf|otf|webmanifest|pdf|txt)$/;

const mocks = new Map();
const sources = new Map();
const dependencies = new Set();
let generation = 0;
let nextId = 1;

export const bare = (url) => url.replace(/[?&]bv(?:gen|actual)=?\d*/g, '');
const outside = (url) => url.includes('/node_modules/') || url.startsWith(RUNTIME);
const isFile = (url) => url.startsWith('file:');

globalThis[Symbol.for('bvitest.mocks')] = mocks;
globalThis[Symbol.for('bvitest.exports')] = exportSetters;
globalThis[Symbol.for('bvitest.plain')] = plainModules;
globalThis.__bvlive__ = watchImports;

export const setSource = (path, source) => sources.set(pathToFileURL(path).href, source);
export const loadedFiles = () => [...dependencies];

function withAlias(specifier) {
  for (const {find, regex, replacement} of current.config.alias ?? []) {
    if (regex !== undefined) {
      const pattern = new RegExp(find, regex);
      if (pattern.test(specifier)) return specifier.replace(pattern, replacement);
    } else if (specifier === find || specifier.startsWith(find.endsWith('/') ? find : `${find}/`)) {
      return replacement + specifier.slice(find.length);
    }
  }
  return specifier;
}

function guessFile(specifier, parentURL) {
  if (!/^(?:\.{0,2}\/|file:)/.test(specifier)) return null;
  const [, path, query] = /^([^?#]*)(.*)$/s.exec(specifier);
  const base = fileURLToPath(specifier.startsWith('/') ? pathToFileURL(path) : new URL(path, parentURL));
  const swapped = base.replace(/\.([cm]?)jsx?$/, '.$1ts');
  const options = [base, ...EXTENSIONS.map((ext) => base + ext), ...(swapped === base ? [] : [swapped, `${swapped}x`]), ...EXTENSIONS.map((ext) => `${base}/index${ext}`)];
  const found = options.find(isFilePath) ?? packageMain(base);
  return found ? pathToFileURL(realPath(found)).href + query : null;
}

// A file reached through a link is still one module.
const folders = new Map();
function realPath(path) {
  if (lstatSync(path).isSymbolicLink()) return realpathSync(path);
  const dir = dirname(path);
  if (!folders.has(dir)) folders.set(dir, realpathSync(dir));
  return `${folders.get(dir)}/${basename(path)}`;
}

// A directory with a package.json stands for the file its `main` names.
function packageMain(dir) {
  const manifest = host.consult(`${dir}/package.json`);
  if (!isFilePath(manifest)) return undefined;
  const {module, main = 'index.js'} = JSON.parse(readFileSync(manifest, 'utf8'));
  return [module, main].filter(Boolean).map((name) => `${dir}/${name}`).find(isFilePath);
}

function locate(specifier, context, next) {
  const from = context.parentURL && bare(context.parentURL);
  const target = from?.includes('/node_modules/') ? specifier : withAlias(specifier);
  const direct = target.startsWith('/') ? pathToFileURL(target).href : target;
  const isOwn = from && !outside(from) && !context.conditions?.includes('require');
  if (isOwn && /^(?:\.{0,2}\/|file:)/.test(target)) {
    const url = guessFile(target, from);
    if (url) return {url, shortCircuit: true};
  }
  if (isOwn && target.startsWith('#')) packageType(dirname(fileURLToPath(from)));
  try {
    const found = next(direct, {...context, parentURL: from});
    if (isFile(found.url) && !isFilePath(fileURLToPath(bare(found.url)))) throw Object.assign(new Error('missing'), {code: 'ERR_MODULE_NOT_FOUND'});
    // A package linked into node_modules can change without an install.
    if (isOwn && isFile(found.url) && !outside(found.url)) packageType(dirname(fileURLToPath(bare(found.url))));
    return found;
  } catch (error) {
    if (!['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT', 'MODULE_NOT_FOUND'].includes(error.code)) throw error;
    const url = guessFile(target, from);
    if (url) return {url, shortCircuit: true};
    if (!isOwn) throw error;
    throw missing(specifier, from);
  }
}

function missing(specifier, from) {
  const importer = fileURLToPath(from);
  const kind = /^[./]/.test(specifier) ? 'module' : 'package';
  const error = Object.assign(new Error(`Cannot find ${kind} '${specifier}' imported from ${importer}`), {code: 'ERR_MODULE_NOT_FOUND'});
  const lines = readFileSync(importer, 'utf8').split('\n');
  const at = lines.findIndex((line) => line.includes(`'${specifier}'`) || line.includes(`"${specifier}"`));
  error.stack = `Error: ${error.message}\n    at ${importer}:${at + 1}:1`;
  return error;
}

registerHooks({
  resolve(specifier, context, next) {
    const done = (url, extra) => ({...extra, url, shortCircuit: true});
    if (specifier === 'vitest' || specifier === '@jest/globals') return done(`${RUNTIME}index.mjs`);
    if (specifier === 'vitest/environments') return done(`${RUNTIME}env.mjs`);
    if (specifier === 'vitest/config') return done(`${RUNTIME}config.mjs`);
    if (context.parentURL?.startsWith(RUNTIME) && !specifier.startsWith('bv:')) return next(specifier, context);

    let actual = false;
    if (specifier === 'bv:self') return done(context.parentURL);
    if (specifier.startsWith('bv:self:')) return done(specifier.slice(8));
    if (specifier.startsWith('bv:')) {
      const request = JSON.parse(specifier.slice(3));
      actual = request.actual;
      specifier = request.specifier;
      if (specifier.startsWith('bv:self:')) return done(specifier.slice(8));
      context = {...context, parentURL: request.parentURL};
      if (request.probe) return done(bare(locate(specifier, context, next).url));
    }
    const mocked = !actual && !context.conditions?.includes('require');
    let found;
    try {
      found = locate(specifier, context, next);
    } catch (error) {
      if (mocked && mocks.has(specifier)) return done(`bvmock:${mocks.get(specifier).id}?${encodeURIComponent(context.parentURL)}`, {format: 'module'});
      throw error;
    }
    const url = bare(found.url);
    if (mocked && mocks.has(url) && !isOwnFactory(mocks.get(url), bare(context.parentURL ?? ''))) return done(`bvmock:${mocks.get(url).id}?${encodeURIComponent(context.parentURL)}`, {format: 'module'});
    if (!actual && context.parentURL && !outside(context.parentURL) && !context.conditions?.includes('require') && isCommonJs(url)) return done(`bvcjs:${url}`, {format: 'module'});
    if (!isFile(url) || outside(url)) return found;
    return {...found, url: marked(url, actual ? 'bvactual' : ageMark())};
  },

  load(url, context, next) {
    if (url.startsWith('bvcjs:')) return {format: 'module', source: commonJsSource(url.slice(6)), shortCircuit: true};
    if (url.startsWith('bvmock:')) return {format: 'module', source: mockSource(url), shortCircuit: true};
    if (!isFile(url) || outside(url)) return next(url, context);
    const plain = bare(url);
    const path = fileURLToPath(plain.split('?')[0]);
    dependencies.add(path);
    const required = context.conditions?.includes('require');
    const value = assetValue(path, plain.split('?')[1] ?? '', required);
    if (value) return {format: required ? 'commonjs' : 'module', source: `${required ? 'module.exports =' : 'export default'} ${value};`, shortCircuit: true};
    if (path.endsWith('.json') && !required) return {format: 'module', source: jsonSource(path), shortCircuit: true};
    const given = sources.get(plain);
    const isTyped = /\.[cm]?tsx?$/.test(path);
    if (required && given === undefined && !isTyped) return next(url, context);
    const text = given ?? readFileSync(path, 'utf8');
    if (/\.[jt]sx$/.test(path) || (isTyped && DECORATED.test(text))) return adapted(plain, compiled(path, text));
    if (given === undefined && !isModule(path, text)) return next(url, context);
    return adapted(plain, isTyped ? typed(path, text, url) : text);
  },

  // ---- modules from the bundle ----

  // What the module at `url` is kept as, best first. `next` is only for when the first is mocked.
  keysOf(url) {
    const plain = bare(url);
    const given = sources.get(plain);
    const key = `${current.spies ? 's' : ''}${given === undefined ? '' : digest(given).slice(0, 16)} ${plain}`;
    return {key, next: `w${key}`};
  },

  // Whether a kept module is right for this file, given its mocks: 'mocked' when an index file that
  // was stepped over is one of them.
  suits(record) {
    if (Object.keys(record.also).some((path) => mocks.has(pathToFileURL(path).href))) return 'mocked';
    const wanted = absent.get(record.key.slice(record.key.indexOf(' ') + 1));
    if (wanted && [...wanted].some((name) => !record.without.includes(name))) return 'outdated';
    for (const path of [record.path, ...Object.keys(record.also)]) dependencies.add(path);
    return 'fine';
  },

  // Where an import that used to lead to `lead` goes now, or nothing to have it resolved.
  follow(lead, parentURL) {
    if (parentURL.startsWith(RUNTIME)) return lead;
    if (mocks.size > 0 && mocks.has(lead.replace(/^bvcjs:/, ''))) return undefined;
    return isFile(lead) && !outside(lead) ? marked(lead, ageMark()) : lead;
  },

  // The part of a resolved address that holds for every test file, if any.
  leadOf: (url) => (url.startsWith('bvmock:') ? undefined : bare(url))
});

const ageMark = () => (generation > 0 ? `bvgen=${generation}` : '');
const marked = (url, mark) => (mark ? `${url}${url.includes('?') ? '&' : '?'}${mark}` : url);

// Vite inlines small SVGs even in development, encoded like this.
const INLINE_BELOW = 4096;
function svgURL(svg) {
  const text = svg.toString();
  if (/<text|<foreignObject|"[^"']*'[^"]*"|'[^'"]*"[^']*'/.test(text)) return `data:image/svg+xml;base64,${svg.toString('base64')}`;
  const codes = {'"': "'", '%': '%25', '#': '%23', '<': '%3c', '>': '%3e'};
  return `data:image/svg+xml,${text.trim().replace(/>\s+</g, '><').replace(/["%#<>]/g, (char) => codes[char]).replace(/\s+/g, '%20')}`;
}

// What importing something other than code gives, as an expression. A stylesheet is empty, a CSS
// module answers every class with a name of its own, and other files give their address.
function assetValue(path, query, required) {
  const has = (name) => query.split('&').includes(name);
  if (has('raw')) return JSON.stringify(readFileSync(path, 'utf8'));
  if (STYLE.test(path)) {
    if (!/\.module\.\w+$/.test(path) || has('inline')) return "''";
    const hash = builtin('crypto').createHash('sha1').update(relative(current.config.root, path)).digest('hex').slice(0, 6);
    return `new Proxy(Object.create(null), {get: (_, name) => ${current.config.css?.modules?.classNameStrategy === 'non-scoped' ? 'name' : `'_' + String(name) + '_${hash}'`}})`;
  }
  if (!ASSET.test(path) && !has('url')) return undefined;
  if (!required && path.endsWith('.svg') && !has('no-inline')) {
    const svg = readFileSync(path);
    if (svg.length < INLINE_BELOW) return JSON.stringify(svgURL(svg));
  }
  const local = relative(current.config.root, path);
  return JSON.stringify(required ? path : local.startsWith('..') ? `/@fs${path}` : `/${local}`);
}

// Everything that is added to or changed in a module's own code. `also` are the files this depends on.
function adapted(url, text) {
  const [, code, map] = /^([\s\S]*)\n\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([\w+/=]+)\s*$/.exec(text) ?? [null, text];
  const wanted = absent.get(url);
  const plain = withoutAbsent(code, wanted);
  let {text: source, via} = withDirectImports(plain, url, wanted);
  const isWhole = [...via].some((one) => mocks.has(one));
  if (isWhole) source = plain;
  source = withSetters(withNames(source));
  return {
    format: 'module', shortCircuit: true, map, isWhole, without: [...(wanted ?? [])], also: isWhole ? [] : [...via].map((one) => fileURLToPath(one)),
    // Only a config file is loaded by Node itself, which finds the map here.
    source: map && !host.hasRealm ? `${source}\n//# sourceMappingURL=data:application/json;base64,${map}` : source
  };
}

// ---- CommonJS packages ----

const kinds = new Map();
function isCommonJs(url) {
  if (!isFile(url) || !url.includes('/node_modules/') || !/\.c?js$/.test(url)) return false;
  if (url.endsWith('.cjs')) return true;
  if (!kinds.has(url)) {
    const path = fileURLToPath(url);
    kinds.set(url, packageType(dirname(path)) !== 'module' && !isModule(path, readFileSync(path, 'utf8')));
  }
  return kinds.get(url);
}

// Every property counts as a named export, and a transpiled module's `default` is its default.
// Node alone finds only the names it can guess from the source.
function commonJsSource(url) {
  const path = fileURLToPath(url);
  const exports = host.loadPackage(path);
  const isTranspiled = exports !== null && typeof exports === 'object' && exports.__esModule && 'default' in exports;
  const isKeyed = exports !== null && ['object', 'function'].includes(typeof exports);
  const names = isKeyed ? Object.keys(exports).filter((name) => name !== 'default' && name !== '__esModule') : [];
  return `const exports = globalThis[Symbol.for('bvitest.host')].loadPackage(${JSON.stringify(path)});
export default exports${isTranspiled ? '.default' : ''};
${names.map((name, i) => `const v${i} = exports[${JSON.stringify(name)}];\nexport {v${i} as ${JSON.stringify(name)}};`).join('\n')}`;
}

// ---- imports that are not there ----

const CLAUSE = /^([ \t]*)(import|export)\s+(?!type\b)((?:[\w$]+\s*,\s*)?\{[^}]*\}|[\w$]+)\s*from\s*(['"])([^'"\n]+)\4[^\n;]*;?/gm;
const spread = (clause) => {
  const [, first, list] = /^(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?$/.exec(clause) ?? [];
  const parts = (list ?? '').split(',').map((part) => part.trim()).filter(Boolean).map((part) => part.split(/\s+as\s+/)).map(([name, local = name]) => ({name, local}));
  return first ? [{name: 'default', local: first}, ...parts] : parts;
};
// Keeps line breaks, so later lines stay where they were.
const rewrite = (whole, lead, keyword, names, from) => {
  const list = names.map(({name, local}) => (name === local ? name : `${name} as ${local}`)).join(', ');
  return `${lead}${keyword} {${list}} from ${from};${'\n'.repeat(whole.split('\n').length - 1)}`;
};

// TypeScript drops imports that are only used as types. Stripping leaves them, and they name
// exports that do not exist when the program runs.
function withoutTypes(text, dir) {
  let code;
  return text.replace(CLAUSE, (whole, lead, keyword, clause, quote, specifier) => {
    if (keyword === 'export') return whole;
    code ??= text.replace(CLAUSE, (one, _, kind) => (kind === 'export' ? one : '')).replace(/\/\*[\s\S]*?\*\/|(?<=^|[\s;{}(),])\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, ' ');
    const names = spread(clause);
    const used = names.filter(({local}) => new RegExp(`(?<![\\w$]|(?<!\\.\\.)\\.)${local.replaceAll('$', '\\$')}(?![\\w$])`).test(code));
    if (used.length === names.length) return whole;
    const from = quote + specifier + quote;
    if (used.length > 0) return rewrite(whole, lead, keyword, used, from);
    const breaks = '\n'.repeat(whole.split('\n').length - 1);
    return names.length === 0 || tsOption(dir, 'verbatimModuleSyntax') ? `${lead}import ${from};${breaks}` : breaks;
  });
}

// Where an import leads, for barrels.mjs: nothing when it is built in or not found.
const found = new Map();
function findModule(specifier, from) {
  const key = `${specifier}\0${/^\./.test(specifier) ? dirname(from) : from}`;
  if (!found.has(key)) found.set(key, /^\.{1,2}\//.test(specifier) ? guessFile(specifier, from) : probe(specifier, from));
  const url = found.get(key);
  // A file that is read to be stepped over still decides what the test gets, so watch mode follows it.
  if (url && isFile(url) && !outside(url)) dependencies.add(fileURLToPath(bare(url).split('?')[0]));
  return url && isFile(url) && /\.[cm]?[jt]sx?$/.test(url) ? url : null;
}

function withDirectImports(text, url, wanted) {
  const via = new Set();
  if (!text.includes(' from ') && !text.includes('}from')) return {text, via};
  const gone = [];
  const changed = text.replace(CLAUSE, (whole, lead, keyword, clause, quote, specifier) => {
    if (specifier === 'vitest' || isBuiltin(specifier) || !clause.includes('{')) return whole;
    const found = directImports(specifier, spread(clause), url, findModule);
    if (!found || found.from.size === 0) return whole;
    for (const one of found.via) via.add(one);
    const lines = [...found.from].map(([target, names]) => {
      const there = names.filter(({name}) => !wanted?.has(`${target}\0${name}`));
      if (keyword === 'import') gone.push(...names.filter((name) => !there.includes(name)).map(({local}) => local));
      return `${keyword} {${there.map(({name, local}) => (name === local ? name : `${name} as ${local}`)).join(', ')}} from ${JSON.stringify(target)};`;
    });
    return lead + lines.join(' ') + '\n'.repeat(whole.split('\n').length - 1);
  });
  return {text: gone.length > 0 ? `let ${gone.join(', ')};${changed}` : changed, via};
}

// Names a module asks for that turned out not to exist. Vite gives `undefined` for them, where an
// ES module refuses to load.
const absent = new Map();
function withoutAbsent(text, wanted) {
  if (!wanted) return text;
  const gone = [];
  const kept = text.replace(CLAUSE, (whole, lead, keyword, clause, quote, specifier) => {
    const names = spread(clause);
    const there = names.filter(({name}) => !wanted.has(`${specifier}\0${name}`));
    if (there.length === names.length) return whole;
    if (keyword === 'import') gone.push(...names.filter((name) => !there.includes(name)).map(({local}) => local));
    return rewrite(whole, lead, keyword, there, quote + specifier + quote);
  });
  return gone.length > 0 ? `let ${gone.join(', ')};${kept}` : kept;
}

// Notes a missing export named by a link error. True when loading again can get further.
function tolerate(error) {
  const [, specifier, name] = /^The requested module '(.+)' does not provide an export named '(.+)'$/.exec(error?.message ?? '') ?? [];
  const importer = /^(file:.+):\d+\n/.exec(error?.stack ?? '')?.[1];
  if (!specifier || !importer) return false;
  const url = bare(importer);
  if (!absent.has(url)) absent.set(url, new Set());
  const known = absent.get(url);
  const key = `${specifier}\0${name}`;
  return !known.has(key) && Boolean(known.add(key));
}

// Nothing has run when linking fails, so the graph can be linked again.
async function loadTolerantly(load) {
  for (;;) {
    try {
      return await load();
    } catch (error) {
      if (!error?.isOutdated && !tolerate(error)) throw error;
    }
  }
}

// A syntax error's place, as a stack frame.
function placed(error, path) {
  const [, line, caret] = /^:(\d+)\n(?:.*\n)*?( *)\^/.exec(error.stack) ?? [];
  const out = new SyntaxError(error.message);
  if (line) out.stack = `SyntaxError: ${error.message}\n    at ${path}:${line}:${caret.length + 1}`;
  return out;
}

// What Vite adds to a module: `import.meta.env`, `import.meta.glob` and the CommonJS names. They go
// on the first line, so other lines keep their numbers.
function withNames(text) {
  const values = {require: "globalThis[Symbol.for('bvitest.host')].createRequire(import.meta.url)", __filename: 'import.meta.filename', __dirname: 'import.meta.dirname'};
  const names = Object.keys(values).filter((name) => new RegExp(`(?<![.\\w$'"\`])${name}(?![\\w$'"\`])`).test(text) && !new RegExp(`\\b(?:const|let|var|function|import)\\b[^;=\\n]*\\b${name}\\b`).test(text));
  const line = names.map((name) => `const ${name} = ${values[name]};`).join('') + (/\bimport\.meta\.(?:env|glob|resolve)\b/.test(text) ? '__bvmeta__(import.meta);' : '');
  if (line === '') return text;
  return text.startsWith('#!') ? text.replace('\n', `\n${line}`) : line + text;
}

const withoutScheme = (locate) => (specifier) => bare(locate(specifier).replace(/^bvcjs:/, ''));
globalThis.__bvmeta__ = (meta) => Object.assign(meta, {env: metaEnv, resolve: withoutScheme(meta.resolve), glob: (patterns, options) => globModules(bare(meta.url), patterns, options)});

// `import.meta.glob`: the files matching a pattern, as loaders or, with `eager`, as modules.
function globModules(from, patterns, {eager = false, import: name, query = ''} = {}) {
  const {root} = current.config;
  const dir = dirname(fileURLToPath(from));
  const suffix = typeof query === 'object' ? `?${new URLSearchParams(query)}` : query && `?${query.replace(/^\?/, '')}`;
  const pick = (module) => (name ? module[name] : module);
  const find = (pattern) => {
    const base = pattern.startsWith('/') ? root : dir;
    return globSync(pattern.replace(/^\//, ''), {cwd: base, exclude: (path) => String(path.name ?? path).includes('node_modules')}).map((path) => [pattern.startsWith('/') ? `/${path}` : path.startsWith('.') ? path : `./${path}`, `${base}/${path}`]);
  };
  const [skipped, wanted] = [true, false].map((negated) => [patterns].flat().filter((pattern) => pattern.startsWith('!') === negated).map((pattern) => pattern.replace(/^!/, '')));
  const excluded = new Set(skipped.flatMap(find).map(([, path]) => resolve(path)));
  const found = wanted.flatMap(find).filter(([, path]) => isFilePath(path) && !excluded.has(resolve(path)) && resolve(path) !== fileURLToPath(from)).sort(([a], [b]) => (a < b ? -1 : 1));
  return Object.fromEntries(found.map(([key, path]) => {
    const url = pathToFileURL(resolve(path)).href + suffix;
    const load = () => (suffix === '?raw' ? {default: readFileSync(path, 'utf8')} : createRequire(from)(resolve(path)));
    return [key, eager ? pick(load()) : () => request(url, from, false).then(pick)];
  }));
}

// ES module exports cannot be replaced from outside, but the module itself can assign them. When
// the tests spy, each module gets a table of assigners, and importers see the change.
function withSetters(text) {
  if (!current.spies) return text;
  const exported = new Map();
  const locals = new Set();
  text = text.replace(/^export (?:default )?(?:async )?(?:function\*?|class|abstract class) ([\w$]+)/gm, (whole, name) => (exported.set(whole.includes('default ') ? 'default' : name, name), whole));
  text = text.replace(/^export const (?!enum\b)([\w$]+)/gm, (_, name) => (exported.set(name, name), `export let   ${name}`));
  for (const [, name] of text.matchAll(/^export (?:let|var) ([\w$]+)/gm)) exported.set(name, name);
  for (const [, list] of text.matchAll(/^export \{([^}]*)\}(?!\s*from)/gm)) {
    for (const part of list.split(',')) {
      const [local, name = local] = part.trim().split(/\s+as\s+/);
      if (!/^[\w$]+$/.test(local)) continue;
      exported.set(name, local);
      locals.add(local);
    }
  }
  if (exported.size === 0) return text;
  text = text.replace(/^const ([\w$]+)/gm, (whole, name) => (locals.has(name) ? `let   ${name}` : whole));
  const table = [...exported].map(([name, local]) => `${JSON.stringify(name)}: (v) => { ${local} = v; }`).join(', ');
  return `${text}\n;import * as __bvself__ from 'bv:self'; globalThis[Symbol.for('bvitest.exports')].set(__bvself__, {${table}});`;
}

function jsonSource(path) {
  const value = JSON.parse(readFileSync(path, 'utf8'));
  const names = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
  return `const json = ${JSON.stringify(value)};\nexport default json;\n${names.filter((name) => name !== 'default').map((name, i) => `const v${i} = json[${JSON.stringify(name)}];\nexport {v${i} as ${JSON.stringify(name)}};`).join('\n')}`;
}

// A compiler option from the nearest tsconfig.json, or from what it extends.
const options = new Map();
function tsOption(dir, name) {
  const key = `${name}\0${dir}`;
  if (!options.has(key)) {
    const file = host.consult(`${dir}/tsconfig.json`);
    options.set(key, isFilePath(file) ? readOption(file, name) : dirname(dir) === dir ? undefined : tsOption(dirname(dir), name));
  }
  return options.get(key);
}
function readOption(file, name) {
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const own = new RegExp(`"${name}"\\s*:\\s*("[^"]*"|\\w+)`).exec(text)?.[1];
  if (own) return JSON.parse(own);
  const base = /"extends"\s*:\s*"(\.[^"]+)"/.exec(text)?.[1];
  const parent = base && [base, `${base}.json`].map((path) => `${dirname(file)}/${path}`).find(isFilePath);
  return parent ? readOption(host.consult(parent), name) : undefined;
}

const DECORATED = /^[ \t]*(?:export\s+)?(?:default\s+)?@[\w$]+/m;

// Stripping keeps every position, so nothing has to be mapped back.
function typed(path, text, url) {
  return withoutTypes(kept([path, 'types', text], () => stripTypes(path, text, url)), dirname(path));
}

function stripTypes(path, text, url) {
  try {
    return stripTypeScriptTypes(text);
  } catch (error) {
    if (error.code !== 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX') throw placed(error, path);
  }
  // Enums, namespaces and parameter properties become code, so positions move.
  try {
    return stripTypeScriptTypes(text, {mode: 'transform', sourceMap: true, sourceUrl: url});
  } catch {
    return compileWithAny(path, text, settingsFor(path));
  }
}

const COMPILERS = {
  'rolldown/utils': (oxc) => (path, text, {legacy, jsxImportSource}) => {
    const {code, map, errors} = oxc.transformSync(path, text, {sourcemap: true, jsx: {runtime: 'automatic', importSource: jsxImportSource}, decorator: {legacy}});
    if (errors.length > 0) throw new SyntaxError(errors[0].message);
    return `${code}\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}`;
  },
  esbuild: (esbuild) => (path, text, {legacy, jsxImportSource}) =>
    esbuild.transformSync(text, {loader: path.endsWith('x') ? path.slice(-3) : 'ts', format: 'esm', target: 'node20', sourcemap: 'inline', sourcefile: path, jsx: 'automatic', jsxImportSource, tsconfigRaw: {compilerOptions: legacy ? {experimentalDecorators: true, useDefineForClassFields: false} : {}}}).code,
  typescript: (typescript) => (path, text, {legacy, jsxImportSource}) =>
    typescript.transpileModule(text, {fileName: path, compilerOptions: {target: 'ES2022', module: 'ESNext', jsx: 'react-jsx', jsxImportSource, inlineSourceMap: true, ...(legacy ? {experimentalDecorators: true, useDefineForClassFields: false} : {})}}).outputText
};
const ready = new Map();

function compiled(path, text) {
  const settings = settingsFor(path);
  return kept([path, settings, text], () => compileWithAny(path, text, settings));
}

function settingsFor(path) {
  const dir = dirname(path);
  return {legacy: tsOption(dir, 'experimentalDecorators') === true, jsxImportSource: current.config.jsxImportSource ?? tsOption(dir, 'jsxImportSource')};
}

// Compiled code, from an earlier file or run when nothing it depends on changed. Reading it back
// also spares the worker from loading a compiler.
function kept(inputs, make) {
  const key = digest(JSON.stringify([RUNTIME, host.install, ...inputs]));
  if (host.compiled.has(key)) return host.compiled.get(key);
  if (!host.cache) return make();
  const file = `${host.cache}compiled/${key.slice(0, 2)}/${key.slice(2)}.js`;
  let code;
  try {
    code = readFileSync(file, 'utf8');
  } catch {
    code = make();
    try {
      mkdirSync(dirname(file), {recursive: true});
      writeFileSync(`${file}.${process.pid}`, code);
      renameSync(`${file}.${process.pid}`, file);
    } catch {
      // Nowhere to keep it.
    }
  }
  host.compiled.set(key, code);
  return code;
}

function compileWithAny(path, text, settings) {
  // oxc leaves standard decorators in place, and Node does not know them.
  const names = Object.keys(COMPILERS).filter((name) => settings.legacy || name !== 'rolldown/utils' || !DECORATED.test(text));
  for (const name of names) {
    if (!ready.has(name)) {
      const found = findTool(name);
      ready.set(name, found && COMPILERS[name](found));
    }
    if (ready.get(name)) return ready.get(name)(path, text, settings);
  }
  throw new Error(`${path} uses JSX or decorators, which Node cannot run directly. Install vite, esbuild or typescript in the project so Bloody Vitest can compile it.`);
}

// ---- mocks ----

// A factory, or the `__mocks__` file standing in for one, that imports what it mocks gets the original.
const isOwnFactory = (mock, from) => from === mock.manual || (mock.busy && mock.factory !== null && mock.manual === undefined && from === mock.parentURL);

// Names one importer asks a module for. A partial mock must still link when it leaves some out.
function wantedNames(parentURL, matches) {
  const names = new Set();
  if (!parentURL || !isFile(parentURL)) return names;
  const text = sources.get(bare(parentURL)) ?? readFileSync(fileURLToPath(bare(parentURL)), 'utf8');
  for (const [, clause, specifier] of text.matchAll(/\b(?:import|export)\s+(?!type\b)([^'"`;()]*?)\s*from\s*['"]([^'"]+)['"]/g)) {
    if (!matches(specifier)) continue;
    const inner = clause.match(/\{([^}]*)\}/)?.[1] ?? '';
    for (const part of inner.split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0];
      if (name && !name.startsWith('type ')) names.add(name);
    }
    if (/^[\w$]+/.test(clause) && !clause.startsWith('*')) names.add('default');
  }
  return names;
}

function mockSource(url) {
  const [, id, from] = url.match(/^bvmock:(\d+)\?(.*)$/);
  const mock = [...mocks.values()].find((entry) => entry.id === Number(id));
  // Started but unfinished means its own factory is asking, through an import cycle.
  const isCycle = mock.busy;
  if (!mock.ready && !isCycle) begin(mock);
  if (mock.ready) checkExports(mock);
  const parentURL = decodeURIComponent(from);
  const wanted = wantedNames(parentURL, (specifier) => specifier === mock.specifier || probe(specifier, parentURL) === mock.key);
  for (const name of wanted) if (mock.ready && !(name in mock.exports)) current.missing.push({name, specifier: mock.specifier});
  const names = [...new Set([...Object.keys(mock.exports ?? {}), ...wanted])];
  const assign = names.map((name, i) => `v${i} = mock[${JSON.stringify(name)}];`).join(' ');
  // In a cycle the bindings are filled in later, which works because they are live.
  return `const entry = globalThis[Symbol.for('bvitest.mocks')].get(${JSON.stringify(mock.key)});
let ${['mock', ...names.map((_, i) => `v${i}`)].join(', ')};
const fill = () => { mock = entry.exports; ${assign} };
${isCycle ? '' : 'if (!entry.ready) await entry.pending;\n'}if (entry.ready) fill(); else entry.waiting.push(fill);
${names.map((name, i) => `export {v${i} as ${JSON.stringify(name)}};`).join('\n')}
import * as self from 'bv:self';
globalThis[Symbol.for('bvitest.plain')].add(self);
globalThis[Symbol.for('bvitest.exports')].set(self, {${names.map((name, i) => `${JSON.stringify(name)}: (v) => { v${i} = v; }`).join(', ')}});`;
}

function checkExports(mock) {
  if (mock.exports === null || typeof mock.exports !== 'object') {
    throw new TypeError(`[vitest] vi.mock("${mock.specifier}", factory?: () => unknown) is not returning an object. Did you mean to return an object with a "default" key?`);
  }
}

const mockFailure = (cause) => {
  if (cause?.isMockFailure) return cause;
  return Object.assign(new Error('[vitest] There was an error when mocking a module. If you are using "vi.mock" factory, make sure there are no top level variables inside, since this call is hoisted to top of the file. Read more: https://vitest.dev/api/vi.html#vi-mock', {cause}), {isMockFailure: true});
};

// Runs a mock's factory, or automocks the original. `pending` settles when it has exports.
function begin(mock) {
  mock.busy = true;
  const failed = (error) => {
    mock.busy = false;
    throw mockFailure(error);
  };
  if (!mock.factory) {
    mock.pending = mock.original().then((exports) => finish(mock, automock(exports, mock.keep)), failed);
    return;
  }
  let exports;
  try {
    exports = mock.factory(mock.original);
  } catch (error) {
    failed(error);
  }
  if (typeof exports?.then === 'function') mock.pending = exports.then((value) => finish(mock, value), failed);
  else finish(mock, exports);
}

function finish(mock, exports) {
  Object.assign(mock, {exports, ready: true, busy: false});
  for (const fill of mock.waiting.splice(0)) fill();
}

function probe(specifier, parentURL) {
  try {
    return import.meta.resolve(`bv:${JSON.stringify({specifier, parentURL, probe: true})}`);
  } catch {
    return specifier;
  }
}

// The first caller outside the runtime.
export function callerURL() {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 20;
  const lines = new Error('caller').stack.split('\n').slice(1);
  Error.stackTraceLimit = limit;
  for (const line of lines) {
    const place = line.match(/(?:\(|at (?:async )?)((?:file:\/\/|\/)[^()]*?):\d+:\d+\)?$/)?.[1];
    if (!place) continue;
    const url = place.startsWith('/') ? pathToFileURL(place).href : place;
    if (!url.startsWith(RUNTIME)) return bare(url);
  }
  return pathToFileURL(`${current.config.root}/`).href;
}

const request = (specifier, parentURL, actual) => import(`bv:${JSON.stringify({specifier, parentURL, actual})}`);

export const importActual = (specifier, parentURL = callerURL()) => request(specifier, parentURL, true);

export async function importMock(specifier, parentURL = callerURL()) {
  const key = probe(specifier, parentURL);
  if (!mocks.has(key)) return automock(await request(specifier, parentURL, true));
  await prime();
  return request(specifier, parentURL, false);
}

export function mock(specifier, factoryOrOptions, parentURL = callerURL()) {
  if (typeof specifier !== 'string') throw new TypeError('vi.mock() expects a string path or an `import()` call as its first argument.');
  const key = probe(specifier, parentURL);
  const manual = typeof factoryOrOptions === 'function' || factoryOrOptions?.spy ? undefined : manualMock(specifier, key);
  const factory = manual ? () => loadManual(manual) : typeof factoryOrOptions === 'function' ? factoryOrOptions : null;
  mocks.set(key, {
    id: nextId++, key, specifier, parentURL, factory, manual,
    keep: factoryOrOptions?.spy === true,
    ready: false,
    waiting: [],
    original: () => request(specifier, parentURL, true)
  });
}

// `__mocks__` at the root for a package, or beside the module for a file.
function manualMock(specifier, key) {
  const isPackage = !/^(?:[./#]|file:)/.test(specifier);
  const inPackage = isFile(key) ? fileURLToPath(key).split('/node_modules/').at(-1) : key;
  const names = isPackage ? [specifier.replace(/^node:/, '')] : inPackage.startsWith('/') ? [] : [inPackage.split('/').slice(0, inPackage.startsWith('@') ? 2 : 1).join('/')];
  const candidates = names.flatMap((name) => EXTENSIONS.flatMap((ext) => [`${name}${ext}`, `${name}/index${ext}`])).map((name) => `${current.config.root}/__mocks__/${name}`);
  if (isFile(key) && !key.includes('/node_modules/')) {
    const path = fileURLToPath(key.split('?')[0]);
    candidates.push(`${dirname(path)}/__mocks__/${path.slice(dirname(path).length + 1)}`);
  }
  const found = candidates.find(isFilePath);
  return found && pathToFileURL(found).href;
}

async function loadManual(url) {
  const {'module.exports': whole, ...exports} = await import(url);
  // A CommonJS mock's names are not all visible to the import.
  return whole && typeof whole === 'object' ? {...whole, ...exports} : exports;
}

export function unmock(specifier, parentURL = callerURL()) {
  mocks.delete(probe(specifier, parentURL));
}

// Finishes automocks and async factories before the file's imports, so that their export names are
// known. A factory that fails now may only be too early; it runs again when something imports it.
export async function prime() {
  for (const mock of [...mocks.values()]) {
    if (mock.ready || mock.busy) continue;
    if (mock.factory && !mock.manual && mock.factory.constructor.name !== 'AsyncFunction' && mock.factory.length === 0) continue;
    try {
      begin(mock);
      await mock.pending;
    } catch {
      mock.busy = false;
    }
  }
}

export async function importFrom(parentURL, specifier) {
  await prime();
  return loadTolerantly(() => request(String(specifier), parentURL, false));
}

export function resetModules() {
  generation++;
}

export function clearMocks() {
  // Without isolation the next file would find modules that were linked to these mocks.
  if (mocks.size > 0) generation++;
  mocks.clear();
  forgetImports();
}

globalThis.__bvimport__ = importFrom;
