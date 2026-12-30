// The few things the shared runtime takes from Node's modules, for a page.

const unavailable = (name) => () => {
  throw new Error(`${name}() is not available in a browser. Use the commands from "vitest/browser" to reach files.`);
};
export const [existsSync, mkdirSync, writeFileSync] = ['existsSync', 'mkdirSync', 'writeFileSync'].map(unavailable);
export const readFileSync = () => '';
export const syncBuiltinESMExports = () => {};

const settle = (path) => {
  const out = [];
  for (const part of path.split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return `/${out.join('/')}`;
};
export const isAbsolute = (path) => path.startsWith('/');
export const resolve = (...parts) => settle(parts.reduce((base, part) => (isAbsolute(part) ? part : `${base}/${part}`), '/'));
export const dirname = (path) => path.replace(/\/[^/]*$/, '') || '/';
export const relative = (from, to) => {
  const [a, b] = [from, to].map((path) => settle(path).split('/').filter(Boolean));
  let same = 0;
  while (same < a.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/');
};
export const pathToFileURL = (path) => new URL(`file://${encodeURI(path)}`);

export class Writable {
  constructor({write}) {
    this.write = (data) => write(data, null, () => {});
  }
}
