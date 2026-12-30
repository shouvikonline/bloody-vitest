import { expect, test, vi } from 'vitest'
import { greet, twice } from '../src/greet'
import { banner } from '../src/banner'

vi.mock('../src/greet')
vi.mock('../src/banner', { spy: true })

test('automocked', () => {
  expect(greet('x')).toBeUndefined()
  vi.mocked(twice).mockReturnValue(9)
  expect(twice(1)).toBe(9)
  expect(banner('q')).toBe('** undefined **')
  expect(banner).toHaveBeenCalledWith('q')
})
