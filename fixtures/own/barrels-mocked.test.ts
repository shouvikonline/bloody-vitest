// A mock is not stepped around.
import { expect, test, vi } from 'vitest'
import { shown } from './uses-two'

vi.mock('./pure/parts/two', () => ({ two: 'mocked' }))
test('a mocked module behind an index file', () => { expect(shown).toBe('mocked') })
