// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Profile } from './Profile'

afterEach(cleanup)
describe('Profile', () => {
  it('renders', async () => {
    const { container } = render(<Profile id={7} />)
    expect(screen.getByText('loading')).toBeInTheDocument()
    expect(await screen.findByRole('heading')).toHaveTextContent('user 7')
    expect(container.firstChild).toMatchSnapshot()
  })
  it('explains what it found', () => {
    render(<Profile id={7} />)
    expect(screen.getByText('loading')).toHaveTextContent('ready')
  })
  it('listens with a signal', () => {
    const { signal } = new AbortController()
    const click = vi.fn()
    document.body.addEventListener('click', click, { signal })
    fireEvent.click(document.body)
    expect(click).toHaveBeenCalledOnce()
    expect(new FormData(document.createElement('form'))).toBeInstanceOf(FormData)
  })
})
