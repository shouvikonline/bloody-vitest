// Finds a browser, starts it, and speaks the DevTools protocol with it.
//
// The browser is blood-browser unless BLOODY_VITEST_BROWSER names another program: any that takes
// Chrome's `--remote-debugging-port` works.

import {spawn} from 'node:child_process';
import {accessSync, constants, mkdtempSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';

const PACKAGE = '@context-dot-dev/blood-browser';

const canRun = (path) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

// The program itself rather than npm's launcher, which would start Node first.
function installed(root) {
  try {
    const launcher = createRequire(`${root}/`).resolve(`${PACKAGE}/package.json`);
    const program = createRequire(launcher).resolve(`${PACKAGE}-${process.platform}-${process.arch}/package.json`);
    return join(dirname(program), 'bin/blood-browser');
  } catch {
    return undefined;
  }
}

export function findBrowser(root) {
  const given = process.env.BLOODY_VITEST_BROWSER;
  if (given) {
    if (!canRun(given)) throw Object.assign(new Error(`BLOODY_VITEST_BROWSER is "${given}", which is not a program that can be run.`), {isSetup: true});
    return given;
  }
  const own = installed(root);
  if (own && canRun(own)) return own;
  const onPath = (process.env.PATH ?? '').split(':').map((dir) => join(dir, 'blood-browser')).find(canRun);
  if (onPath) return onPath;
  throw Object.assign(new Error(`browser tests run in Blood Browser, which is not installed. Add it to the project:\n\n    npm install -D ${PACKAGE}\n\nor set BLOODY_VITEST_BROWSER to the path of a Chromium-based browser.`), {isSetup: true});
}

const isBlood = (path) => basename(path).startsWith('blood-browser');

// Starts the browser and resolves with its address, which it prints.
function start(path) {
  const profile = isBlood(path) ? undefined : mkdtempSync(join(tmpdir(), 'bloody-vitest-'));
  const args = isBlood(path)
    ? ['serve', '--cdp', '--port', '0']
    : ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'];
  // Its output is not the tests'.
  const child = spawn(path, args, {stdio: ['ignore', 'pipe', 'pipe']});
  const stop = () => {
    child.kill('SIGKILL');
    if (profile) rmSync(profile, {recursive: true, force: true, maxRetries: 3});
  };
  process.on('exit', stop);
  // A signal ends the process without that.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      stop();
      process.kill(process.pid, signal);
    });
  }
  return new Promise((resolve, reject) => {
    let said = '';
    const listen = (data) => {
      said += data;
      const [, address] = /listening on (ws:\/\/\S+)/i.exec(said) ?? [];
      if (address) resolve({address, stop});
    };
    child.stdout.on('data', listen);
    child.stderr.on('data', listen);
    child.on('error', reject);
    child.on('exit', (code, signal) => reject(new Error(`The browser stopped (${signal ?? `exit code ${code}`}).\n${said.trim()}`)));
  });
}

export async function openBrowser(root) {
  const path = findBrowser(root);
  const {address, stop} = await start(path);
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`Could not connect to the browser at ${address}.`));
  });
  const waiting = new Map();
  const sessions = new Map();
  let nextId = 1;
  let gone;
  socket.onmessage = ({data}) => {
    const message = JSON.parse(data);
    if (message.id === undefined) return void sessions.get(message.sessionId)?.(message);
    const {resolve, reject, method} = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) reject(new Error(`${method}: ${message.error.message}`));
    else resolve(message.result);
  };
  socket.onclose = () => {
    gone = new Error('The browser stopped while a test was running.');
    for (const {reject} of waiting.values()) reject(gone);
    for (const hear of sessions.values()) hear({method: 'gone', params: {error: gone}});
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (gone) return reject(gone);
      const id = nextId++;
      waiting.set(id, {resolve, reject, method});
      socket.send(JSON.stringify({id, method, params, sessionId}));
    });
  const {product, userAgent} = await send('Browser.getVersion');

  return {
    name: isBlood(path) ? 'blood-browser' : 'chromium', version: product.split('/')[1], userAgent, stop,
    // A page of its own, with nothing left from another: no cookies, no storage.
    async openPage(hear) {
      const {browserContextId} = await send('Target.createBrowserContext');
      const {targetId} = await send('Target.createTarget', {url: 'about:blank', browserContextId});
      const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
      sessions.set(sessionId, hear);
      return {
        send: (method, params) => send(method, params, sessionId),
        async close() {
          sessions.delete(sessionId);
          await send('Target.disposeBrowserContext', {browserContextId}).catch(() => {});
        }
      };
    }
  };
}
