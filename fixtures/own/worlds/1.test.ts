// Three of these run in one process with --pool=vmForks --maxWorkers=1; none may see another.
import _ from 'lodash'
import { expect, test, vi } from 'vitest'
import { count } from './state'

const g = globalThis as any
test('nothing is left from another file', () => {
  expect([count.n++, g.leaked, process.env.LEAKED, (_ as any).leaked, (Array.prototype as any).leaked, process.listenerCount('SIGUSR2'), process.cwd() === '/']).toEqual([0, undefined, undefined, undefined, undefined, 0, false])
  g.leaked = process.env.LEAKED = (_ as any).leaked = '1'
  Object.defineProperty(Array.prototype, 'leaked', { value: 1 })
  process.on('SIGUSR2', () => {})
  process.chdir('/')
  vi.useFakeTimers()
})
test('values belong to this file', () => {
  expect([[], {}, new Error('x'), JSON.parse('[1]')].map((value) => value instanceof Object)).toEqual([true, true, true, true])
  expect(() => { throw new TypeError('x') }).toThrow(TypeError)
})
