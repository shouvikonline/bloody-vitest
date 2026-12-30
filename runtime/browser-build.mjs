// Bundles a test file and everything it imports for a browser page, with the project's Rolldown.
//
// Two things are changed on the way. A module that a file mocks is replaced by a stand-in, which asks
// the page what to be. And a call whose result is returned at once is stored first: browsers that
// implement tail calls would drop the caller from the stack, and with it the line a test failed on.

import {readFileSync, statSync} from 'node:fs';
import {isBuiltin} from 'node:module';
import {basename, dirname, extname, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {findTool} from './files.mjs';


const RUNTIME = fileURLToPath(new URL('./', import.meta.url));
const CODE = /\.[cm]?[jt]sx?$/;
const STYLE = /\.(?:css|s[ac]ss|less|styl(?:us)?|p(?:ost)?css|sss)$/;
const ASSET = /\.(?:apng|bmp|png|jpe?g|jfif|pjpeg|pjp|gif|svg|ico|webp|avif|cur|jxl|mp[34]|webm|ogg|wav|flac|aac|opus|mov|m4a|vtt|woff2?|eot|ttf|otf|webmanifest|pdf|txt)$/;
const OWN = {vitest: 'vitest', '@jest/globals': 'vitest', 'vitest/browser': 'context', '@vitest/browser/context': 'context'};
const ENTRY = '\0bloody-vitest';
const MOCKED = '\0mocked:';
const ACTUAL = '?bvactual';
const MISSING = '\0missing:';
const TYPES = '(?:<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>\\s*)?';
const MOCKING = new RegExp(`\\b(?:vi|vitest)\\s*\\.\\s*(mock|doMock|unmock|doUnmock|importActual|importMock)\\s*${TYPES}\\(\\s*(['"\`])((?:(?!\\2)[^\\\\\\n$]|\\\\.)+)\\2`, 'g');
const EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json', '.cjs'];

function rolldown(root) {
  const [bundler, parser, tools] = ['rolldown', 'rolldown/parseAst', 'rolldown/experimental'].map((name) => findTool(name, root));
  if (bundler && parser) return {...bundler, ...parser, ...tools};
  throw Object.assign(new Error('browser tests are bundled with Rolldown, which comes with Vite 8. Update Vite, or add it to the project:\n\n    npm install -D rolldown'), {isSetup: true});
}

const RESOLVE = {conditionNames: ['browser', 'module', 'import', 'development'], extensions: EXTENSIONS, extensionAlias: {'.js': ['.js', '.ts', '.tsx'], '.jsx': ['.jsx', '.tsx'], '.mjs': ['.mjs', '.mts']}};
const transformFor = (config) => ({define: {'process.env.NODE_ENV': '"test"', 'import.meta.vitest': 'undefined'}, jsx: {runtime: 'automatic', development: false, ...(config.jsxImportSource && {importSource: config.jsxImportSource})}});

const isProject = (id) => id.startsWith('/') && !id.includes('/node_modules/');
const pathOf = (id) => id.replace(/\?.*$/s, '');

// ---- changing code in place ----

// Edits within lines, and the way back: `lines` has, for each changed line, where text was put in.
class Edits {
  list = [];
  add(start, end, text) {
    this.list.push({start, end, text});
  }
  apply(code) {
    if (this.list.length === 0) return {code};
    this.list.sort((a, b) => a.start - b.start || a.end - b.end);
    const lines = new Map();
    let [out, at, line, lineStart, shift] = ['', 0, 1, 0, 0];
    for (const {start, end, text} of this.list) {
      for (let next; (next = code.indexOf('\n', lineStart)) >= 0 && next < start; lineStart = next + 1) [line, shift] = [line + 1, 0];
      if (!lines.has(line)) lines.set(line, []);
      const column = start - lineStart;
      lines.get(line).push({at: column + shift, from: column, size: text.length, gone: end - start});
      shift += text.length - (end - start);
      out += code.slice(at, start) + text;
      at = end;
    }
    return {code: out + code.slice(at), lines};
  }
}

// The column in the original for one in the changed line.
function original(edits, column) {
  let answer = column;
  for (const {at, from, size, gone} of edits ?? []) {
    if (column < at) break;
    answer = column < at + size ? from : from + gone + (column - at - size);
  }
  return answer;
}

// Finds calls in tail position: what a function returns without doing anything more with it.
function storeTailCalls(ast, edits) {
  const mark = (node) => {
    switch (node?.type) {
      case 'CallExpression':
      case 'TaggedTemplateExpression':
      case 'ChainExpression':
        if (node.callee?.type === 'Super') return;
        edits.add(node.start, node.start, '(__bvresult = ');
        return edits.add(node.end, node.end, ')');
      case 'ConditionalExpression':
        return mark(node.consequent), mark(node.alternate);
      case 'LogicalExpression':
        return mark(node.right);
      case 'SequenceExpression':
        return mark(node.expressions.at(-1));
      case 'ParenthesizedExpression':
      case 'TSAsExpression':
      case 'TSNonNullExpression':
      case 'TSSatisfiesExpression':
        return mark(node.expression);
    }
  };
  // Only within synchronous functions: the others return a promise or an iterator.
  const walk = (node, isPlain) => {
    if (Array.isArray(node)) return node.forEach((one) => walk(one, isPlain));
    if (node === null || typeof node !== 'object') return;
    if (/Function/.test(node.type ?? '') && 'params' in node) {
      isPlain = !node.async && !node.generator;
      if (isPlain && node.type === 'ArrowFunctionExpression' && node.body.type !== 'BlockStatement') mark(node.body);
    } else if (node.type === 'ReturnStatement' && isPlain) mark(node.argument);
    for (const key in node) if (key !== 'type' && key !== 'start' && key !== 'end') walk(node[key], isPlain);
  };
  walk(ast.body, false);
}

// Where a module reads `import.meta.env` or `.url`, and its `import()` calls.
function findMeta(ast) {
  const [places, imports] = [[], []];
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.callee.name === '__bvimport__') {
      imports.push({start: node.start, source: node.arguments[1], isHoisted: true});
      return walk(node.arguments[1]);
    }
    if (node.type === 'ImportExpression') imports.push({start: node.start, source: node.source});
    if (node.type === 'MemberExpression' && node.object.type === 'MetaProperty' && /^(?:env|url)$/.test(node.property.name) && !node.computed) return void places.push({start: node.start, end: node.end, name: node.property.name});
    for (const key in node) if (key !== 'type' && key !== 'start' && key !== 'end') walk(node[key]);
  };
  walk(ast.body);
  return {places, imports};
}

// ---- the bundler's plugin ----

const styleCode = (id, css, names) => `__bvstyle(${JSON.stringify(id)}, ${JSON.stringify(css)});\n${names ? `export default ${JSON.stringify(names)};\n${Object.keys(names).filter((name) => /^[a-z_$][\w$]*$/i.test(name) && name !== 'default').map((name, i) => `const c${i} = ${JSON.stringify(names[name])}; export {c${i} as ${name}};`).join('\n')}` : `export default ${JSON.stringify(css)};`}`;

const findPostcss = (root) => ['.js', '.cjs', '.mjs', '.ts'].map((end) => `${root}/postcss.config${end}`).concat(`${root}/.postcssrc`, `${root}/.postcssrc.json`).find((path) => statSync(path, {throwIfNoEntry: false}));
let viteConfig;

// Plain CSS needs lightningcss at most. Sass, Less and PostCSS go through the project's Vite.
async function loadStyle(path, {root, configPath}, isInline) {
  const css = readFileSync(path, 'utf8');
  const isModule = /\.module\.\w+$/.test(path);
  if (!path.endsWith('.css') || findPostcss(root)) {
    const vite = findTool('vite', root);
    if (!vite) throw new Error(`${path} needs Vite to be compiled, and it is not installed.`);
    viteConfig ??= await vite.resolveConfig({root, configFile: configPath || false, logLevel: 'silent'}, 'serve');
    const {code, modules} = await vite.preprocessCSS(css, path, viteConfig);
    return {code, modules};
  }
  const [lightning, imports] = [findTool('lightningcss', root), /@import\b/.test(css)];
  const absolute = (text) => text.replace(/url\(\s*(['"]?)(\.{1,2}\/[^'")]+)\1\s*\)/g, (_, quote, url) => `url(${quote}${dirname(path)}/${url}${quote})`);
  if (!lightning || (!isModule && !imports) || isInline) return {code: absolute(css)};
  const {code, exports} = lightning.bundle({filename: path, cssModules: isModule ? {pattern: '_[local]_[hash]'} : false, errorRecovery: true});
  return {code: absolute(code.toString()), modules: isModule ? Object.fromEntries(Object.entries(exports).map(([name, {name: made, composes}]) => [name, [made, ...composes.map((one) => one.name)].join(' ')])) : undefined};
}

export async function buildPage(message, {config, configPath}) {
  const {root} = config;
  const tools = rolldown(root);
  const files = [message.file, ...(message.setup ?? []).map(({path}) => path)];
  const sources = new Map([[message.file, message.source], ...(message.setup ?? []).map(({path, source}) => [path, source])].filter(([, source]) => source !== undefined));
  const mocked = new Set();
  const named = new Map();
  const changed = new Map();
  const missing = new Map();
  const manuals = new Map();

  // `__mocks__` at the root for a package, or beside the module for a file.
  const manualMock = (specifier, id) => {
    const isPackage = !/^[./#]/.test(specifier);
    const path = pathOf(id);
    const candidates = isPackage ? EXTENSIONS.flatMap((ext) => [`${root}/__mocks__/${specifier}${ext}`, `${root}/__mocks__/${specifier}/index${ext}`]) : [];
    if (isProject(id)) candidates.push(`${dirname(path)}/__mocks__/${basename(path)}`);
    return candidates.find((one) => statSync(one, {throwIfNoEntry: false})?.isFile());
  };

  const withAlias = (specifier) => {
    for (const {find, regex, replacement} of config.alias ?? []) {
      if (regex !== undefined) {
        const pattern = new RegExp(find, regex);
        if (pattern.test(specifier)) return specifier.replace(pattern, replacement);
      } else if (specifier === find || specifier.startsWith(find.endsWith('/') ? find : `${find}/`)) return replacement + specifier.slice(find.length);
    }
    return specifier;
  };
  // Where a specifier leads, as an address that also names a module that does not exist.
  const locate = async (context, specifier, importer) => {
    const id = (await context.resolve(specifier, pathOf(importer)))?.id;
    return id === undefined || id.startsWith(MISSING) ? specifier : id;
  };

  const plugin = {
    name: 'bloody-vitest',
    async resolveId(specifier, importer, options) {
      if (specifier === ENTRY || specifier.startsWith(MOCKED)) return specifier;
      const own = OWN[specifier];
      if (own) return {id: `/@bv/${own}.js`, external: true};
      if (specifier.startsWith('/@bv/')) return {id: specifier, external: true};
      if (specifier.endsWith(ACTUAL)) return specifier;
      const from = importer && pathOf(importer);
      const [, path, query] = /^([^?]*)(.*)$/s.exec(from?.includes('/node_modules/') ? specifier : withAlias(specifier));
      const find = async (target) => (target.startsWith('node:') ? null : this.resolve(target, from, {...options, skipSelf: true}));
      // `/src/x` may be a real path, or be meant from the project's folder.
      let found = await find(path);
      if ((!found || found.external) && path.startsWith('/')) found = await find(root + path);
      // An installed package can have the name of one of Node's modules.
      let id = found && !found.external ? found.id + query : isBuiltin(path) ? `\0node:${path}` : undefined;
      if (mocked.has(id ?? specifier)) return {id: MOCKED + (id ?? specifier), moduleSideEffects: true};
      if (id !== undefined || specifier.startsWith('\0') || /^(?:https?|data):/.test(specifier) || !from) return id ?? found;
      // Only what runs should fail, so a module that is not there fails when it does.
      return from.includes('/node_modules/') ? null : `${MISSING}${specifier}\0${from}`;
    },
    async load(address) {
      const id = address.endsWith(ACTUAL) ? address.slice(0, -ACTUAL.length) : address;
      if (id === ENTRY) return entry(this);
      if (id.startsWith(MOCKED)) return standIn(this, id.slice(MOCKED.length));
      if (id.startsWith(MISSING)) {
        const [specifier, from] = id.slice(MISSING.length).split('\0');
        return {code: `throw Object.assign(new Error(${JSON.stringify(`Cannot find ${/^[./]/.test(specifier) ? 'module' : 'package'} '${specifier}' imported from ${from}`)}), {code: 'ERR_MODULE_NOT_FOUND'});`, moduleType: 'js', moduleSideEffects: true};
      }
      if (id.startsWith('\0node:')) return {code: `module.exports = new Proxy({}, {get(_, key) { if (key === '__esModule' || key === 'default' || typeof key === 'symbol') return undefined; throw new Error('Module "${id.slice(6)}" is not available in a browser. Cannot access "${id.slice(6)}.' + key + '".'); }});`, moduleType: 'js'};
      const path = pathOf(id);
      const query = id.slice(path.length);
      const has = (name) => query.slice(1).split('&').includes(name);
      if (sources.has(path)) return {code: sources.get(path), moduleType: extname(path).slice(-3).replace(/^[cm]/, '').replace('.', '')};
      if (has('raw')) return {code: `export default ${JSON.stringify(readFileSync(path, 'utf8'))};`, moduleType: 'js'};
      if (STYLE.test(path)) {
        this.addWatchFile(path);
        const {code, modules} = await loadStyle(path, {root, configPath}, has('inline'));
        return {code: has('inline') ? `export default ${JSON.stringify(code)};` : styleCode(path, code, modules), moduleType: 'js', moduleSideEffects: true};
      }
      if (has('url') || ASSET.test(path)) return {code: `export default ${JSON.stringify(addressOf(path, root))};`, moduleType: 'js'};
      if (query || id !== address) return {code: readFileSync(path, 'utf8'), moduleType: extname(path).slice(1).replace(/^[cm](?=[jt]s)/, '')};
      return null;
    },
    async transform(code, id) {
      const path = pathOf(id);
      if (!isProject(path) || !CODE.test(path)) return null;
      const isTest = files.includes(path);
      if (!isTest && !/\bexpect\b|\bimport\.meta\.(?:env|url)\b|\bimport\s*\(\s*(?!\s*['"`])/.test(code)) return null;
      const kind = extname(path).slice(1).replace(/^[cm]/, '');
      const ast = tools.parseAst(code, {lang: kind === 'js' ? 'jsx' : kind, sourceType: 'module'});
      const edits = new Edits();
      const {places, imports} = findMeta(ast);
      for (const {start, end, name} of places) edits.add(start, end, name === 'env' ? '__bvenv' : `(location.origin + ${JSON.stringify(encodeURI(isTest ? path : addressOf(path, root)))})`);
      for (const {start, source, isHoisted} of imports) {
        // The hoister wrote `__bvimport__(import.meta.url, './x')` for every `import()` in a file that mocks.
        if (source.type === 'Literal' && isHoisted) edits.add(start, source.end, `__bvimport__(${JSON.stringify(await locate(this, source.value, path).then(pathOfMock))}, () => import(${JSON.stringify(source.value)})`);
        else if (source.type !== 'Literal' && (isHoisted || source.type !== 'TemplateLiteral')) {
          edits.add(start, source.start, '__bvimport__(');
          edits.add(source.end, source.end, `, undefined, ${JSON.stringify(path)}`);
        }
      }
      if (isTest) {
        for (const {index, 0: whole, 3: specifier} of code.matchAll(MOCKING)) {
          const end = index + whole.length;
          edits.add(end - specifier.length - 2, end, JSON.stringify(await locate(this, specifier, path).then(pathOfMock)));
        }
      }
      if (isTest || /\bexpect\b/.test(code)) storeTailCalls(ast, edits);
      const {code: text, lines} = edits.apply(code);
      if (!lines) return null;
      changed.set(path, lines);
      return {code: text, map: null};
    }
  };
  // A stand-in's own address leads back to what it stands for.
  const pathOfMock = (id) => (id.startsWith(MOCKED) ? id.slice(MOCKED.length) : id);

  // The bundle's entry: a loader for each file the page runs, and for each real module it may ask for.
  async function entry(context) {
    for (const file of files) {
      const code = sources.get(file) ?? readFileSync(file, 'utf8');
      for (const [, call, , specifier] of code.matchAll(MOCKING)) {
        const id = await locate(context, specifier, file);
        named.set(id, specifier);
        if (call === 'mock' || call === 'doMock') mocked.add(id);
        const manual = manualMock(specifier, id);
        if (manual) manuals.set(id, manual);
      }
    }
    const loaders = (list) => `{${list.map(([key, target]) => `${JSON.stringify(key)}: () => import(${JSON.stringify(target)})`).join(',\n')}}`;
    const real = [...named.keys()].filter((id) => id.startsWith('/') || id.startsWith('\0'));
    return {
      code: `export const modules = ${loaders(files.map((file) => [file, file]))};\nexport const actuals = ${loaders(real.map((id) => [id, mocked.has(id) ? id + ACTUAL : id]))};\nexport const manuals = ${loaders([...manuals])};\nexport const names = ${JSON.stringify(Object.fromEntries(named))};`,
      moduleType: 'js'
    };
  }

  // A module that is whatever the page has registered for it, or else the real one.
  async function standIn(context, id) {
    const isReal = id.startsWith('/');
    const names = new Set([...(isReal ? ((await context.load({id: id + ACTUAL})).exports ?? []) : ['default']), ...(missing.get(id) ?? [])]);
    names.delete('*');
    return {
      code: `const mock = __bvmock(${JSON.stringify(id)})${isReal ? ` ?? require(${JSON.stringify(id + ACTUAL)})` : ''};\n${[...names].map((name, i) => `const v${i} = mock[${JSON.stringify(name)}];\nexport {v${i} as ${/^[a-z_$][\w$]*$/i.test(name) ? name : JSON.stringify(name)}};`).join('\n')}`,
      moduleType: 'js', moduleSideEffects: true
    };
  }

  const build = async () => {
    const lacking = [];
    const bundle = await tools.rolldown({
      input: ENTRY, cwd: root, platform: 'browser', treeshake: true, shimMissingExports: true, logLevel: 'warn',
      resolve: RESOLVE,
      transform: transformFor(config),
      plugins: [plugin, tools.viteImportGlobPlugin?.({root}), tools.viteDynamicImportVarsPlugin?.()].filter(Boolean),
      onLog(level, log) {
        // A mock may provide names that the real module does not have.
        if (log.code === 'MISSING_EXPORT' && log.exporter?.startsWith(MOCKED)) lacking.push(log);
      }
    });
    try {
      const {output} = await bundle.generate({format: 'esm', sourcemap: 'hidden', codeSplitting: false, keepNames: true, entryFileNames: 'test.js'});
      return {output, lacking, watched: await bundle.watchFiles};
    } finally {
      await bundle.close();
    }
  };
  let {output, lacking, watched} = await build();
  if (lacking.length > 0) {
    for (const {exporter, binding} of lacking) {
      const id = exporter.slice(MOCKED.length);
      missing.set(id, [...(missing.get(id) ?? []), binding]);
    }
    ({output, watched} = await build());
  }
  const [{code, map, moduleIds}] = output;
  const used = [...new Set([...moduleIds, ...(watched ?? [])].map(pathOf).map((id) => id.replace(MOCKED, '')))].filter((id) => id.startsWith('/'));
  return {code, map: JSON.stringify(map), files: used, changed: Object.fromEntries([...changed].map(([path, lines]) => [path, Object.fromEntries(lines)]))};
}

// A script that a page asks for by its address, such as a worker's.
export const isScript = (path) => CODE.test(path);
export async function buildScript(path, config) {
  const bundle = await rolldown(config.root).rolldown({input: path, cwd: config.root, platform: 'browser', logLevel: 'silent', resolve: RESOLVE, transform: transformFor(config)});
  try {
    return (await bundle.generate({format: 'esm', codeSplitting: false, keepNames: true})).output[0].code;
  } finally {
    await bundle.close();
  }
}

// The file behind a path that may leave out its extension.
export const findFile = (path) => [path, ...EXTENSIONS.map((ext) => path + ext), ...EXTENSIONS.map((ext) => `${path}/index${ext}`)].find((one) => statSync(one, {throwIfNoEntry: false})?.isFile());

// How the page's server names a file.
export function addressOf(path, root) {
  const local = relative(root, path);
  return local.startsWith('..') ? `/@fs${path}` : `/${local}`;
}

export const columnBefore = (changed, path, line, column) => original(changed[path]?.[line], column);

// ---- the runtime itself ----

const REPLACED = {'./mocker.mjs': 'page-mocker', './env.mjs': 'page-env', './host.mjs': 'page-host', 'node:fs': 'page-node', 'node:path': 'page-node', 'node:url': 'page-node', 'node:module': 'page-node', 'node:stream': 'page-node'};

// The runtime for pages, as `{name: code}`.
export async function buildRuntime(root) {
  const bundle = await rolldown(root).rolldown({
    // A page has no `process`, and tests may check.
    transform: {define: {process: '__bvprocess'}},
    input: {vitest: `${RUNTIME}index.mjs`, context: `${RUNTIME}page-context.mjs`, page: `${RUNTIME}page.mjs`}, platform: 'browser', treeshake: {moduleSideEffects: true}, logLevel: 'silent',
    plugins: [{name: 'page', resolveId: (specifier) => (REPLACED[specifier] ? `${RUNTIME}${REPLACED[specifier]}.mjs` : null)}]
  });
  try {
    const {output} = await bundle.generate({format: 'esm', entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js', minify: false});
    return Object.fromEntries(output.map(({fileName, code}) => [fileName, code]));
  } finally {
    await bundle.close();
  }
}

