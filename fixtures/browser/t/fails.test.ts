import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { greet } from '../src/greet'

test('expression body', () => expect(greet('a')).toBe('b'))
test('block body', async () => {
  await Promise.resolve()
  expect({ a: 1, b: [1, 2] }).toEqual({ a: 1, b: [1, 3] })
})
test('element assertion', async () => {
  document.body.innerHTML = '<button>Save</button><p hidden>secret</p>'
  await expect.element(page.getByRole('button'), { timeout: 200 }).toHaveTextContent('Saved')
})
test('no such element', async () => {
  await expect.element(page.getByRole('link', { name: 'nowhere' }), { timeout: 200 }).toBeVisible()
})
test('strict', async () => {
  document.body.innerHTML = '<button>One</button><button>Two</button>'
  await page.getByRole('button').click({ timeout: 200 })
})
test('throws in a listener', async () => {
  const b = document.createElement('button'); document.body.append(b)
  b.addEventListener('click', () => { throw new TypeError('in listener') })
  b.click()
})
test('rejects', () => { void Promise.reject(new RangeError('nobody waits')) })
