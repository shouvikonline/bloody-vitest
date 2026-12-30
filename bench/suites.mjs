// Writes the benchmark's suites into `suites/`. Each exists twice, because rstest and vitest name
// their imports and settings differently: `-vt` runs under vitest and Bloody Vitest, `-rs` under rstest.

import {mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

const here = join(import.meta.dirname, 'suites');
const range = (count, make) => Array.from({length: count}, (_, i) => make(i));
const unique = (list) => [...new Set(list)];

const CONFIGS = {
  vt: (environment) => ({'vitest.config.mts': `import {defineConfig} from 'vitest/config'\nexport default defineConfig({test: {environment: '${environment}', include: ['t/*.test.{ts,tsx}']}})\n`}),
  rs: (environment) => ({'rstest.config.mts': `import {defineConfig} from '@rstest/core'\nexport default defineConfig({testEnvironment: '${environment}', include: ['t/*.test.{ts,tsx}'], tools: {swc: {jsc: {transform: {react: {runtime: 'automatic'}}}}}})\n`})
};

// Many files with next to nothing in them: what is left is what starting one costs.
const small = (from) => ({
  'src/sum.ts': 'export const sum = (a: number, b: number) => a + b\n',
  ...Object.fromEntries(range(200, (i) => [`t/${i}.test.ts`, `import {expect, test} from '${from}'\nimport {sum} from '../src/sum'\ntest('a', () => { expect(sum(${i}, 1)).toBe(${i + 1}) })\ntest('b', () => { expect({x: [1, 2]}).toEqual({x: [1, 2]}) })\n`]))
});

// Components in jsdom.
const react = (from) => ({
  'src/Counter.tsx': `import {useState} from 'react'\nexport const Counter = ({start}: {start: number}) => { const [n, set] = useState(start); return <button onClick={() => set(n + 1)}>count {n}</button> }\n`,
  ...Object.fromEntries(range(100, (i) => [`t/${i}.test.tsx`, `import {cleanup, fireEvent, render, screen} from '@testing-library/react'\nimport {afterEach, expect, test} from '${from}'\nimport {Counter} from '../src/Counter'\nafterEach(cleanup)\nfor (let k = 0; k < 5; k++) test('clicks ' + k, () => { render(<Counter start={${i}} />); fireEvent.click(screen.getByRole('button')); expect(screen.getByRole('button').textContent).toBe('count ${i + 1}') })\n`]))
});

// One name out of an index file with 2,000 modules behind it.
const index = (from) => ({
  'src/package.json': '{"type": "module", "sideEffects": false}',
  'src/index.ts': range(2000, (i) => `export * from './m/${i}'\n`).join(''),
  ...Object.fromEntries(range(2000, (i) => [`src/m/${i}.ts`, `export const v${i} = (x: number) => x + ${i}\nexport const u${i} = '${'z'.repeat(200)}'\n`])),
  ...Object.fromEntries(range(20, (i) => [`t/${i}.test.ts`, `import {expect, test} from '${from}'\nimport {v${i}} from '../src'\ntest('v', () => { expect(v${i}(1)).toBe(${i + 1}) })\n`]))
});

// A large project: 5,000 modules, and 300 test files that reach about 200 of them each.
const large = (from) => ({
  ...Object.fromEntries(range(5000, (i) => {
    const needs = i < 200 ? [] : unique([i % 200, (i * 7) % 200, ...(i >= 2000 ? [200 + (i % 1800), 200 + ((i * 13) % 1800)] : [])]);
    const helpers = range(6, (k) => `export function g${i}_${k}(p: P${i}): number { return p.n * ${k} + ${i} }\n`).join('');
    return [`src/m${i}.ts`, `${needs.map((n) => `import {f${n}} from './m${n}'\n`).join('')}export interface P${i} { n: number }\n${helpers}export const f${i} = (): number => ${needs.map((n) => `f${n}()`).join(' + ') || 1}\n`];
  })),
  ...Object.fromEntries(range(300, (i) => {
    const needs = range(30, (k) => 2000 + ((i * 10 + k * 97) % 3000));
    return [`t/${i}.test.ts`, `import {expect, test} from '${from}'\n${needs.map((n) => `import {f${n}} from '../src/m${n}'\n`).join('')}test('sums', () => { expect(${needs.map((n) => `f${n}()`).join(' + ')}).toBeGreaterThan(0) })\n`];
  }))
});

// Components in a real page, used with the mouse and the keyboard. vitest and Bloody Vitest only.
const browser = () => ({
  'vitest.config.mts': `import {playwright} from '@vitest/browser-playwright'\nimport {defineConfig} from 'vitest/config'\nexport default defineConfig({test: {include: ['t/*.test.tsx'], browser: {enabled: true, headless: true, screenshotFailures: false, provider: playwright(), instances: [{browser: 'chromium'}]}}})\n`,
  'src/form.css': '.form { display: grid; gap: 8px; padding: 12px } .error { color: rgb(200, 0, 0) } .list li { padding: 4px }\n',
  'src/Todo.tsx': `import {useState} from 'react'
import './form.css'
export function Todo({initial = [] as string[]}) {
  const [items, setItems] = useState(initial)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const add = () => { if (!text.trim()) return setError('Write something first'); setItems([...items, text]); setText(''); setError('') }
  return <div className="form">
    <h1>{items.length} things to do</h1>
    <label>New item <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} /></label>
    <button onClick={add}>Add</button>
    {error && <p role="alert" className="error">{error}</p>}
    <ul className="list">{items.map((item, i) => <li key={i}>{item} <button aria-label={'Remove ' + item} onClick={() => setItems(items.filter((_, k) => k !== i))}>x</button></li>)}</ul>
  </div>
}
`,
  ...Object.fromEntries(range(60, (i) => [`t/${i}.test.tsx`, `import {expect, test} from 'vitest'
import {userEvent} from 'vitest/browser'
import {render} from 'vitest-browser-react'
import {Todo} from '../src/Todo'
test('adds', async () => {
  const screen = await render(<Todo />)
  await screen.getByLabelText('New item').fill('thing ${i}')
  await screen.getByRole('button', {name: 'Add'}).click()
  await expect.element(screen.getByRole('heading')).toHaveTextContent('1 things to do')
  await expect.element(screen.getByRole('listitem')).toBeVisible()
})
test('complains', async () => {
  const screen = await render(<Todo />)
  await screen.getByRole('button', {name: 'Add'}).click()
  await expect.element(screen.getByRole('alert')).toHaveStyle({color: 'rgb(200, 0, 0)'})
})
test('removes, with the keyboard', async () => {
  const screen = await render(<Todo initial={['a', 'b']} />)
  await screen.getByRole('button', {name: 'Remove a'}).click()
  await userEvent.type(screen.getByLabelText('New item'), 'c{Enter}')
  await expect.element(screen.getByRole('heading')).toHaveTextContent('2 things to do')
})
`]))
});

export function writeSuites() {
  rmSync(here, {recursive: true, force: true});
  const write = (name, files) => {
    for (const [file, text] of Object.entries({'package.json': '{"type": "module"}', ...files})) {
      mkdirSync(dirname(join(here, name, file)), {recursive: true});
      writeFileSync(join(here, name, file), text);
    }
  };
  for (const [kind, from] of [['vt', 'vitest'], ['rs', '@rstest/core']]) {
    for (const [name, make, environment] of [['small', small, 'node'], ['react', react, 'jsdom'], ['index', index, 'node'], ['large', large, 'node']]) write(`${name}-${kind}`, {...CONFIGS[kind](environment), ...make(from)});
  }
  write('browser-vt', browser());
  return here;
}
