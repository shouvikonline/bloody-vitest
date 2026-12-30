import { expect, inject, test } from 'vitest'
import { dep } from '@/dep'

const log = (globalThis as any).log
test('hooks from the setup file run', () => { expect(log).toEqual(['beforeAll', 'beforeEach']) })
test('and run again, with its mocks, matchers and serializers', () => {
  expect(log).toHaveLength(4)
  expect(dep).toBe('from setup')
  ;(expect(4) as any).toBeEven()
  ;(expect(3) as any).not.toBeEven()
  expect({ at: new Date() }).toMatchInlineSnapshot(`
    {
      "at": A DATE,
    }
  `)
})
test('config values arrive', () => {
  expect([inject('key' as never), process.env.MINE, import.meta.env.MINE, import.meta.env.MODE]).toEqual(['value', 'yes', 'yes', 'test'])
})
