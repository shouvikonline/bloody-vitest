import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Counter } from '../src/Counter'

test('counts', async () => {
  const onChange = vi.fn()
  const screen = await render(<Counter start={2} onChange={onChange} />)
  await expect.element(screen.getByRole('heading')).toHaveTextContent('Count is 2')
  await screen.getByRole('button', { name: 'Add one' }).click()
  await expect.element(screen.getByRole('heading')).toHaveTextContent('Count is 3')
  expect(onChange).toHaveBeenLastCalledWith(3)
})
test('styles apply', async () => {
  const screen = await render(<Counter />)
  await expect.element(page.getByRole('region', { name: 'counter' })).toHaveStyle({ color: 'rgb(10, 20, 30)' })
  await expect.element(screen.getByRole('heading')).toHaveStyle({ fontWeight: '700' })
  await expect.element(screen.getByText('hidden')).not.toBeVisible()
  await screen.getByLabelText('Your name').fill('Ada')
  await expect.element(screen.getByTestId('greeting')).toHaveTextContent('Hello, Ada!')
})
