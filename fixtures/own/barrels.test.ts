// Only what is asked for is loaded from an index file whose package has no side effects.
import { expect, test } from 'vitest'
import { two, renamed, Third } from './pure/index'
import { four } from './pure'

test('names come from the files that define them, and the rest stays unloaded', () => {
  expect([two, renamed, Third, four]).toEqual(['two', 'three', 'third', 'four'])
  expect((globalThis as any).loaded.toSorted()).toEqual(['four', 'three', 'two'])
})
test('a name of the index file itself loads all of it', async () => {
  expect((await import('./uses-local')).local).toBe('local')
  expect((globalThis as any).loaded).toContain('one')
})
