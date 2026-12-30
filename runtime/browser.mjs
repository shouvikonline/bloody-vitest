// Runs test files in a browser: serves the page, sends its input through the browser, and passes its
// reports on with every place in them led back to the source.

import {existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {SourceMap} from 'node:module';
import {basename, dirname, extname, join, relative, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {addressOf, buildPage, buildRuntime, buildScript, columnBefore, findFile, isScript} from './browser-build.mjs';
import {openBrowser} from './browser-cdp.mjs';
import {COMMAND, keyboardFor} from './browser-keys.mjs';

const RUNTIME = fileURLToPath(new URL('./', import.meta.url));
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.txt': 'text/plain', '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.xml': 'application/xml', '.csv': 'text/csv'
};
const typeOf = (path) => TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
const BUTTONS = {left: 1, right: 2, middle: 4};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let browser;
let server;
let origin;
let runtime;
// The file being run.
let now;

// ---- serving ----

// Bundling the runtime takes a moment, so it is kept beside it.
async function loadRuntime(root) {
  const kept = `${RUNTIME}page.json`;
  try {
    return JSON.parse(readFileSync(kept, 'utf8'));
  } catch {
    const files = await buildRuntime(root);
    try {
      writeFileSync(`${kept}.${process.pid}`, JSON.stringify(files));
      renameSync(`${kept}.${process.pid}`, kept);
    } catch {
      // Nowhere to keep it.
    }
    return files;
  }
}

async function answer(request, response) {
  const {pathname} = new URL(request.url, origin);
  const path = decodeURIComponent(pathname);
  const reply = (status, type, body) => {
    response.writeHead(status, {'content-type': `${type}${/^text|javascript|json/.test(type) ? '; charset=utf-8' : ''}`, 'cache-control': 'no-store', 'access-control-allow-origin': '*'});
    response.end(body);
  };
  if (path === '/') return reply(200, 'text/html', now?.html ?? '');
  if (path === '/@bvtest/test.js') return reply(200, 'text/javascript', now?.built.code ?? '');
  if (path.startsWith('/@bv/')) return runtime[path.slice(5)] ? reply(200, 'text/javascript', runtime[path.slice(5)]) : reply(404, 'text/plain', '');
  const {root} = now.config;
  // A whole path only within the project, so that a page cannot read the rest of the disk by accident.
  const file = (path.startsWith('/@fs/') ? [path.slice(4)] : [root + path, `${root}/public${path}`, ...(path.startsWith(`${root}/`) ? [path] : [])]).map(findFile).find(Boolean);
  if (!file) return reply(404, 'text/plain', `${path} was not found.`);
  // Scripts asked for by address, as for a worker, have not been through the bundler.
  if (isScript(file)) return buildScript(file, now.config).then((code) => reply(200, 'text/javascript', code), (error) => reply(500, 'text/plain', error.message));
  reply(200, typeOf(file), readFileSync(file));
}

async function prepare(root) {
  if (browser) return;
  [browser, runtime] = await Promise.all([openBrowser(root), loadRuntime(root)]);
  server = createServer(answer);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  server.unref();
  origin = `http://localhost:${server.address().port}`;
}

export const about = () => browser && `${browser.name} ${browser.version}`;

// ---- places ----

// Finds a bundle's positions in a report and puts the source's there.
function placesOf({code, map, changed}, root) {
  let parsed;
  const find = (line, column) => {
    parsed ??= new SourceMap(JSON.parse(map));
    const entry = parsed.findEntry(line - 1, column - 1);
    if (entry?.originalSource === undefined) return undefined;
    // Sources are named from the folder the bundle would be written to.
    const found = resolve(root, 'dist', entry.originalSource).replace(/\?.*$/, '');
    return `${pathToFileURL(found).href}:${entry.originalLine + 1}:${columnBefore(changed, found, entry.originalLine + 1, entry.originalColumn) + 1}`;
  };
  const lineOf = (line, column) => Number(/:(\d+):\d+$/.exec(find(line, column))?.[1]);
  const place = (text) => text
    .replaceAll(`${origin}/@bv/`, pathToFileURL(RUNTIME).href)
    .replace(/http:\/\/localhost:\d+\/@bvtest\/test\.js:(\d+):(\d+)/g, (whole, line, column) => find(Number(line), Number(column)) ?? whole);
  return {place, lines: () => ['', ...code.split('\n')].map((text, line) => (line > 0 ? lineOf(line, text.search(/\S/) + 1) : 0))};
}

// ---- what a page can ask for ----

const inProject = (path) => {
  const full = resolve(now.config.root, path);
  if (relative(now.config.root, full).startsWith('..')) throw new Error(`Access denied to "${full}". Files outside of the project's folder cannot be reached from a browser test.`);
  return full;
};
const encodingOf = (options) => (typeof options === 'string' ? options : (options?.encoding ?? 'utf-8'));
const COMMANDS = {
  readFile: (path, options) => readFileSync(inProject(path), encodingOf(options)),
  writeFile(path, data, options) {
    mkdirSync(dirname(inProject(path)), {recursive: true});
    writeFileSync(inProject(path), data, options);
  },
  removeFile: (path) => rmSync(inProject(path))
};

// Commands a project defines for its tests are functions, so its config is read again to get them.
let ownCommands;
async function commandOf(name) {
  if (COMMANDS[name]) return COMMANDS[name];
  if (!ownCommands) {
    const {configPath} = now;
    let config = configPath ? ((await import(pathToFileURL(configPath).href)).default ?? {}) : {};
    if (typeof config === 'function') config = await config({mode: 'test', command: 'serve', isSsrBuild: false, isPreview: false});
    ownCommands = (await config).test?.browser?.commands ?? {};
  }
  const own = ownCommands[name];
  if (!own) throw new Error(`Provider "${browser.name}" does not support command "${name}".`);
  const context = {testPath: now.message.file, project: {config: now.config}, provider: {name: browser.name}, triggerCommand: async (other, ...args) => (await commandOf(other))(...args)};
  for (const missing of ['page', 'frame', 'iframe', 'context']) {
    Object.defineProperty(context, missing, {get() {
      throw new Error(`The command "${name}" uses Playwright's "${missing}", which is not available with ${browser.name}. Use cdp() from "vitest/browser" instead.`);
    }});
  }
  return (...args) => own(context, ...args);
}

const mouse = (type, more) => now.page.send('Input.dispatchMouseEvent', {type, modifiers: now.keyboard.modifiers, button: 'none', ...more});
const holding = async (keys, body) => {
  for (const key of keys) await now.keyboard.down(key === 'ControlOrMeta' ? COMMAND : key);
  await body();
  for (const key of keys.toReversed()) await now.keyboard.up(key === 'ControlOrMeta' ? COMMAND : key);
};

const ASKS = {
  move: ({x, y, modifiers}) => holding(modifiers, () => mouse('mouseMoved', {x, y})),
  click: ({x, y, count, button, delay, modifiers}) =>
    holding(modifiers, async () => {
      await mouse('mouseMoved', {x, y});
      for (let clickCount = 1; clickCount <= count; clickCount++) {
        await mouse('mousePressed', {x, y, button, buttons: BUTTONS[button], clickCount});
        if (delay > 0) await sleep(delay);
        await mouse('mouseReleased', {x, y, button, clickCount});
      }
    }),
  wheel: ({x, y, dx, dy}) => mouse('mouseWheel', {x, y, deltaX: dx, deltaY: dy}),
  async press({x, y, button = 'left', count = 1, andRelease = false}) {
    await mouse('mouseMoved', {x, y});
    await mouse('mousePressed', {x, y, button, buttons: BUTTONS[button], clickCount: count});
    if (andRelease) await mouse('mouseReleased', {x, y, button, clickCount: count});
  },
  // With `from`, the button was held from there: the first move starts the drag, the next go over the target.
  async release({from, x, y, button = 'left', steps = 1}) {
    const moves = Math.max(2, steps);
    if (from) for (let i = 1; i <= moves; i++) await mouse('mouseMoved', {x: from.x + ((x - from.x) * i) / moves, y: from.y + ((y - from.y) * i) / moves, button, buttons: BUTTONS[button]});
    if (from) await mouse('mouseMoved', {x, y, button, buttons: BUTTONS[button]});
    await mouse('mouseReleased', {x, y, button, clickCount: 1});
  },
  keys: (events) => now.keyboard.play(events),
  viewport: ({width, height}) => now.page.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false}),
  async screenshot({name, isPath, clip, save}) {
    const {file} = now.message;
    const {data} = await now.page.send('Page.captureScreenshot', {format: /\.jpe?g$/.test(name) ? 'jpeg' : 'png', clip: {...clip, scale: 1}, captureBeyondViewport: true});
    const path = isPath ? resolve(dirname(file), name) : join(dirname(file), now.config.browser?.screenshotDirectory ?? '__screenshots__', basename(file), name);
    if (save) {
      mkdirSync(dirname(path), {recursive: true});
      writeFileSync(path, Buffer.from(data, 'base64'));
    }
    return {path, data};
  },
  readUpload: (path) => ({base64: readFileSync(inProject(path)).toString('base64'), name: basename(path), type: typeOf(path)}),
  locate(specifier, importer) {
    const path = /^[./]/.test(specifier) ? findFile(resolve(dirname(importer), specifier)) : undefined;
    if (!path) throw new Error(`Cannot find module '${specifier}' imported from ${importer}`);
    return {id: path, address: addressOf(path, now.config.root)};
  },
  command: async (name, args) => (await commandOf(name))(...args),
  cdp: (method, params) => now.page.send(method, params),
  listen: (method) => void now.heard.add(method),
  fileSnapshot({file, text, update}) {
    const path = inProject(resolve(dirname(now.message.file), file));
    const saved = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const wrote = saved !== text && (update === 'all' || (update === 'new' && saved === undefined));
    if (wrote) {
      mkdirSync(dirname(path), {recursive: true});
      writeFileSync(path, text);
    }
    return {saved, wrote};
  },
  done: () => void now.finish()
};

// ---- running ----

function pageFor(start, config) {
  const own = config.browser?.testerHtmlPath;
  const html = own ? readFileSync(resolve(config.root, own), 'utf8') : '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>Vitest Browser Tester</title>\n    <style>\n      html { padding: 0; margin: 0; }\n      body { padding: 0; margin: 0; min-height: 100vh; }\n    </style>\n  </head>\n  <body>\n  </body>\n</html>\n';
  const script = `<script>globalThis.__bvstart = ${JSON.stringify(start).replaceAll('<', '\\u003c')};</script><script type="module" src="/@bv/page.js"></script>`;
  // At the end of the body, where a tester's own markup is already there.
  return html.includes('</body>') ? html.replace('</body>', () => `${script}</body>`) : html + script;
}

const environment = (config) => ({MODE: 'test', DEV: '1', PROD: '', SSR: '', BASE_URL: '/', VITEST: 'true', NODE_ENV: 'test', ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('VITE_'))), ...Object.fromEntries((config.env ?? []).map(({key, value}) => [key, value]))});

export async function runInBrowser(message, {config, configPath, send, isFull}) {
  await prepare(config.root);
  const built = await buildPage(message, {config, configPath});
  const info = {browser: config.browser?.instances?.[0]?.browser ?? config.browser?.name ?? 'chromium', platform: process.platform, version: process.version, provider: 'playwright'};
  const {place, lines} = placesOf(built, config.root);
  const heard = new Set();
  const report = (own) => {
    if (own.t === 'file') Object.assign(own, {files: built.files, retire: isFull()});
    send(own);
  };
  let finish;
  const finished = new Promise((done) => (finish = done));
  let isReported = false;
  const lost = (text) => {
    if (!isReported) report({t: 'file', root: {kind: 'suite', name: '', state: 'fail', errors: [{name: 'Error', message: text, stack: ''}], tasks: []}, timing: {}, snapshot: null});
    isReported = true;
    finish();
  };

  const hear = async ({method, params}) => {
    if (method === 'gone') return lost(params.error.message);
    if (heard.has(method)) void page.send('Runtime.evaluate', {expression: `__bvevent(${JSON.stringify({cdp: method, params})})`}).catch(() => {});
    if (method === 'Page.frameNavigated' && !params.frame.parentId && now.isAlive) return lost(`The page went to ${params.frame.url} while the test was running, which ends it. Did you change the location or submit a form?`);
    if (method === 'Runtime.exceptionThrown' && !isReported && !now.isAlive) return lost(place(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text));
    if (method !== 'Runtime.bindingCalled' || params.name !== '__bvpost') return;
    now.isAlive = true;
    const {send: own, ask, id, args} = JSON.parse(params.payload);
    if (own) {
      if (own.t === 'file') isReported = true;
      return report(JSON.parse(place(JSON.stringify(own))));
    }
    const reply = (...values) => page.send('Runtime.evaluate', {expression: `__bvanswer(${id}, ${values.map((value) => JSON.stringify(value) ?? 'undefined').join(', ')})`}).catch(() => {});
    try {
      await reply(await ASKS[ask](...args));
    } catch (error) {
      await reply(undefined, {name: error.name, message: error.message});
    }
  };
  const page = await browser.openPage(hear);
  const {width = 414, height = 896} = config.browser?.viewport ?? {};
  now = {message, config, configPath, built, info, page, heard, finish, keyboard: keyboardFor(page.send)};
  now.html = pageFor({config, message: {...message, source: undefined}, env: environment(config), info, bundle: '/@bvtest/test.js', lines: message.lines?.length > 0 ? lines() : undefined}, config);
  try {
    await Promise.all([page.send('Page.enable'), page.send('Runtime.enable'), page.send('Runtime.addBinding', {name: '__bvpost'}), ASKS.viewport({width, height})]);
    await page.send('Page.navigate', {url: `${origin}/`});
    await finished;
    if (!isReported) lost('The page ended without a result.');
  } finally {
    await page.close();
  }
}
