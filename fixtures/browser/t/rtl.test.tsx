import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'
import { Counter } from '../src/Counter'

afterEach(cleanup)
test('testing library', async () => {
  render(<Counter />)
  await userEvent.click(screen.getByRole('button', { name: 'Add one' }))
  expect(screen.getByRole('heading').textContent).toBe('Count is 1')
  expect(screen.getByRole('button', { name: 'Never' })).toBeDisabled()
})
