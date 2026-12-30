import { describe, expect, it, test, vi } from 'vitest'
import data from '../src/data.json'
import Greeter, { greet } from '../src/greet'

test('runs in a browser', () => {
  expect(typeof window).toBe('object')
  expect(document.createElement('div')).toBeInstanceOf(HTMLElement)
  expect((globalThis as any).fromSetup).toBe('yes')
  expect(typeof (globalThis as any).process?.versions?.node).toBe('undefined')
})
test('modules', async () => {
  expect(new Greeter().hi()).toBe('hello you')
  expect(data).toEqual({ name: 'data', n: 3 })
  expect((await import('../src/greet')).twice(4)).toBe(8)
  expect(import.meta.url).toMatch(/^http:\/\/localhost:\d+\/.*t\/basic\.test\.ts/)
  expect(import.meta.env.MODE).toBe('test')
  expect(import.meta.env.DEV).toBe(true)
  expect(Object.keys(import.meta.glob('../src/*.json'))).toEqual(['../src/data.json'])
})
describe('layout is real', () => {
  it('measures', () => {
    document.body.innerHTML = '<div id="a" style="width:120px;height:30px;margin-left:5px"></div>'
    const box = document.querySelector('#a')!.getBoundingClientRect()
    expect([box.width, box.height]).toEqual([120, 30])
    expect([innerWidth, innerHeight]).toEqual([414, 896])
  })
})
test('fake timers and spies', () => {
  vi.useFakeTimers()
  const f = vi.fn()
  setTimeout(f, 500)
  vi.advanceTimersByTime(500)
  expect(f).toHaveBeenCalledOnce()
  vi.useRealTimers()
  const spy = vi.spyOn(Math, 'random').mockReturnValue(0.5)
  expect(Math.random()).toBe(0.5)
  spy.mockRestore()
})
test('storage and cookies start empty', () => {
  expect(localStorage.length).toBe(0)
  localStorage.setItem('left', 'over')
  expect(document.cookie).toBe('')
  document.cookie = 'left=over'
})
test('snapshots', () => {
  document.body.innerHTML = '<p class="x">text <b>bold</b></p>'
  expect(document.body.firstChild).toMatchInlineSnapshot(`
    <p
      class="x"
    >
      text 
      <b>
        bold
      </b>
    </p>
  `)
  expect({ greeting: greet('snap') }).toMatchSnapshot()
})
it('logs', () => { console.log('from the page', { a: [1, 2] }, document.createElement('i')); console.error('careful %s', 'now') })
