// @vitest-environment jsdom
// Ends while a frame is still loading. Its `load` event must find a window with --pool=vmForks too.
import { expect, test } from 'vitest'

test('a file that ends early', () => {
  document.body.append(document.createElement('iframe'))
  document.open(); document.write('<p>late</p>'); document.close()
  expect(document.querySelector('p')?.textContent).toBe('late')
})
