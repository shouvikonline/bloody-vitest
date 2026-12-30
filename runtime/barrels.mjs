// Imports from an index file, pointed at the files that define the names.
//
// `import {format} from 'date-fns'` would load every module the package re-exports. When its
// package.json says `sideEffects: false`, loading the rest does nothing the program could notice, so
// it is left out. Anything unclear is left as it was written.

import {readFileSync} from 'node:fs';
import {dirname, matchesGlob, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isFilePath} from './files.mjs';
import {host} from './host.mjs';

// By stamp, since a process can outlive a version of a file.
const surfaces = new Map();
const claims = new Map();

// The nearest package.json's word on side effects: `false`, a list of files that have some, or nothing.
function claimOf(dir) {
  if (claims.has(dir)) return claims.get(dir);
  const file = host.consult(`${dir}/package.json`);
  const manifest = isFilePath(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  // A package.json that only says `type` belongs to the package around it.
  const isOwn = manifest && ('name' in manifest || 'sideEffects' in manifest);
  const claim = isOwn ? {dir, sideEffects: manifest.sideEffects} : dirname(dir) === dir || dir.endsWith('/node_modules') ? {} : claimOf(dirname(dir));
  claims.set(dir, claim);
  return claim;
}

function isPure(url) {
  const path = fileURLToPath(url);
  const {dir, sideEffects} = claimOf(dirname(path));
  if (sideEffects === false) return true;
  if (!Array.isArray(sideEffects)) return false;
  const name = relative(dir, path);
  return !sideEffects.some((pattern) => matchesGlob(name, pattern.replace(/^\.\//, '').replace(/^([^/]+)$/, '**/$1')));
}

const COMMENTS = /\/\*[\s\S]*?\*\/|(?<=^|[\s;{},])\/\/[^\n]*/g;
const list = (text) => text.split(',').map((part) => part.trim()).filter((part) => part && !part.startsWith('type ')).map((part) => part.split(/\s+as\s+/)).map(([name, as = name]) => ({name, as}));

// What a module exports, as far as its text says so plainly.
function surfaceOf(url) {
  const stamp = host.stampOf(fileURLToPath(url));
  if (surfaces.get(url)?.stamp === stamp) return surfaces.get(url);
  const surface = {stamp, named: new Map(), stars: []};
  surfaces.set(url, surface);
  let text;
  try {
    text = readFileSync(fileURLToPath(url), 'utf8');
  } catch {
    return surface;
  }
  surface.text = text;
  if (!text.includes('export')) return surface;
  text = text.replace(COMMENTS, ' ');
  const imported = new Map();
  for (const [, names, , from] of text.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2/g)) for (const {name, as} of list(names)) imported.set(as, {from, name});
  for (const [, name] of text.matchAll(/\bexport\s+(?:async\s+)?(?:abstract\s+)?(?:const\s+enum|const|let|var|function\s*\*?|class|enum)\s+([\w$]+)/g)) surface.named.set(name, null);
  if (/\bexport\s+default\b/.test(text)) surface.named.set('default', null);
  for (const [, names, , from] of text.matchAll(/\bexport\s*\{([^}]*)\}(?:\s*from\s*(['"])([^'"]+)\2)?/g)) for (const {name, as} of list(names)) surface.named.set(as, from ? {from, name} : (imported.get(name) ?? null));
  for (const [, as, , from] of text.matchAll(/\bexport\s*\*\s*(?:as\s+([\w$]+)\s*)?from\s*(['"])([^'"]+)\2/g)) as ? surface.named.set(as, null) : surface.stars.push(from);
  return surface;
}

// The module that defines a name `url` exports, or null when that cannot be told. `via` are the
// files passed on the way there.
function originOf(url, name, find, seen = new Set()) {
  if (seen.has(url)) return null;
  seen.add(url);
  const {named, stars} = surfaceOf(url);
  if (named.has(name)) {
    const lead = named.get(name);
    const target = lead && isPure(url) && find(lead.from, url);
    if (!target) return {url, name, via: []};
    const origin = originOf(target, lead.name, find, seen) ?? {url: target, name: lead.name, via: []};
    return {...origin, via: [url, ...origin.via]};
  }
  if (name === 'default') return null;
  for (const star of stars) {
    const target = find(star, url);
    const inside = target && surfaceOf(target);
    if (!inside || (inside.stars.length === 0 && !inside.text?.includes(name))) continue;
    const origin = originOf(target, name, find, seen);
    if (origin) return isPure(url) ? {...origin, via: [url, ...origin.via]} : {url, name, via: []};
  }
  return null;
}

// For the names one import asks for: the modules to import them from instead and the files stepped
// over, or null to leave it. `find` resolves a specifier, giving nothing for what is not a file.
export function directImports(specifier, names, parentURL, find) {
  const barrel = find(specifier, parentURL);
  if (!barrel || !isPure(barrel)) return null;
  const {named, stars} = surfaceOf(barrel);
  if (stars.length === 0 && ![...named.values()].some(Boolean)) return null;
  const from = new Map();
  const via = new Set();
  for (const wanted of names) {
    const origin = originOf(barrel, wanted.name, find) ?? {url: barrel, name: wanted.name, via: []};
    for (const url of origin.via) via.add(url);
    if (!from.has(origin.url)) from.set(origin.url, []);
    from.get(origin.url).push({name: origin.name, local: wanted.local});
  }
  return from.has(barrel) ? null : {from, via};
}
