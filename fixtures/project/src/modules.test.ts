import _, { chunk, debounce } from 'lodash'
import { expect, test, vi } from 'vitest'
import * as api from './api'
import { Id, load, NOBODY, Role, User } from './index'
import { absent, part } from './parts/a'

vi.mock('./api', async (importOriginal) => ({ ...(await importOriginal<typeof import('./api')>()), load: vi.fn(async (id: Id) => ({ id, name: 'mocked' })) }))

test('names that are only types do not stop a module from loading', async () => {
  const user: User = NOBODY
  expect([user.name, Role[Role.Guest]]).toEqual(['nobody', 'Guest'])
})
test('a partial mock reaches importers through a barrel', async () => {
  expect(await load(1)).toEqual({ id: 1, name: 'mocked' })
  expect(api.other()).toBe('other')
  expect(api.load).toHaveBeenCalledExactlyOnceWith(1)
})
test('named imports from CommonJS', () => {
  expect(chunk([1, 2, 3], 2)).toEqual(_.chunk([1, 2, 3], 2))
  vi.useFakeTimers()
  const spy = vi.fn()
  debounce(spy, 50)()
  vi.advanceTimersByTime(50)
  vi.useRealTimers()
  expect(spy).toHaveBeenCalledOnce()
})
test('a name that is not exported is undefined', () => { expect([absent, part]).toEqual([undefined, 'a']) })
test('import.meta.glob', async () => {
  const lazy = import.meta.glob('./parts/*.ts')
  expect(Object.keys(lazy)).toEqual(['./parts/a.ts', './parts/b.ts'])
  expect(await lazy['./parts/a.ts']()).toHaveProperty('part', 'a')
  expect(import.meta.glob('./parts/*.ts', { eager: true, import: 'part' })).toEqual({ './parts/a.ts': 'a', './parts/b.ts': 'b' })
})
test('spying on a module', () => {
  vi.spyOn(api, 'other').mockReturnValue('spied')
  expect(api.other()).toBe('spied')
})
