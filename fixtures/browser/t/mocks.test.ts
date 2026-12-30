import { expect, test, vi } from 'vitest'
import { banner } from '../src/banner'
import Greeter, { greet, twice } from '../src/greet'

const { name } = vi.hoisted(() => ({ name: 'hoisted' }))
vi.mock('../src/greet', async (original) => ({ ...(await original<any>()), greet: vi.fn(() => name) }))

test('a mocked module, everywhere', () => {
  expect(greet('x')).toBe('hoisted')
  expect(banner('x')).toBe('** hoisted **')
  expect(vi.isMockFunction(greet)).toBe(true)
})
test('the rest of it is real', async () => {
  expect(twice(2)).toBe(4)
  expect(new Greeter().hi()).toBe('hello you')
  expect((await vi.importActual<any>('../src/greet')).greet('z')).toBe('hello z')
})
