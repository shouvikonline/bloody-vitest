// Small questions about files on disk.

import {existsSync, readFileSync, statSync} from 'node:fs';
import {dirname} from 'node:path';
import {host} from './host.mjs';
import {current} from './state.mjs';

export const isFilePath = (path) => existsSync(path) && statSync(path).isFile();

export const isModule = (path, text) => /\.m[jt]s$/.test(path) || /^\s*(?:import\b(?!\s*\()|export\b)/m.test(text);

// The `type` in the package.json that governs a folder; undefined when it does not say.
const types = new Map();
export function packageType(dir) {
  if (types.has(dir)) return types.get(dir);
  const file = host.consult(`${dir}/package.json`);
  const atTop = dir.endsWith('/node_modules') || dirname(dir) === dir;
  const type = isFilePath(file) ? JSON.parse(readFileSync(file, 'utf8')).type : atTop ? undefined : packageType(dirname(dir));
  types.set(dir, type);
  return type;
}

// Files package managers rewrite on every install.
export function installMarkers(root) {
  const found = [];
  for (let dir = root; ; dir = dirname(dir)) {
    for (const name of ['.package-lock.json', '.modules.yaml', '.yarn-state.yml', '.yarn-integrity']) if (existsSync(`${dir}/node_modules/${name}`)) found.push(`${dir}/node_modules/${name}`);
    if (dirname(dir) === dir) return found;
  }
}

// A compiler or bundler the project is likely to have, found through Vite when it is not its own.
// Node loads it, because it is not part of what is tested.
export function findTool(name, root = current.config.root) {
  const from = [`${root}/`];
  for (const via of ['vite', 'vitest', 'vite']) {
    try {
      return host.nativeRequire(from.at(-1))(name);
    } catch {
      try {
        from.push(host.nativeRequire(from.at(-1)).resolve(`${via}/package.json`));
      } catch {
        // Not installed there.
      }
    }
  }
  return null;
}
