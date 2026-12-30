import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { add } from '../src/sums'

vi.mock('../src/sums')

test('a __mocks__ file', () => { expect(add(1, 2)).toBe(42) })
test('a module worker', async () => {
  const worker = new Worker(new URL('../src/worker', import.meta.url), { type: 'module' })
  const said = await new Promise((resolve) => { worker.onmessage = (e) => resolve(e.data); worker.postMessage('go') })
  expect(said).toBe('from a worker')
})
test('a path that is only known when it runs', async () => {
  const name = '../src/greet'
  expect((await import(/* @vite-ignore */ name)).greet('you')).toBe('hello you')
})
test('what assistive technology sees', async () => {
  document.body.innerHTML = '<h1>Hello</h1><nav aria-label="Actions"><button>Save</button></nav>'
  await expect.element(page.getByRole('navigation')).toMatchAriaInlineSnapshot(`
    - navigation "Actions":
      - button "Save"
  `)
})
test('dragging', async () => {
  document.body.innerHTML = Array.from({ length: 12 }, (_, i) => `<div draggable="true" style="height:40px" id="d${i}">[${i}]</div>`).join('')
  const seen: string[] = []
  for (const type of ['dragstart', 'dragover', 'drop']) document.body.addEventListener(type, (e) => { e.preventDefault === undefined || (type !== 'dragstart' && e.preventDefault()); seen.push(`${type} ${(e.target as Element).id}`) })
  await userEvent.dragAndDrop(page.getByText('[0]'), page.getByText('[11]'))
  expect(seen.at(0)).toBe('dragstart d0')
  expect(seen.at(-1)).toBe('drop d11')
})
test('the pointer, step by step', async () => {
  document.body.innerHTML = '<button style="position:absolute;left:10px;top:10px;width:100px;height:40px">b</button>'
  const seen: string[] = []
  for (const type of ['mouseenter', 'mousedown', 'mouseup', 'dblclick', 'mouseleave']) document.querySelector('button')!.addEventListener(type, () => seen.push(type))
  await userEvent.pointer([{ target: page.getByRole('button'), keys: '[MouseLeft][MouseLeft]' }, { coords: { x: 300, y: 300 } }])
  expect(seen).toEqual(['mouseenter', 'mousedown', 'mouseup', 'mousedown', 'mouseup', 'dblclick', 'mouseleave'])
})
