import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dropdown } from '../Dropdown'

/** The app's custom dropdown: never the browser's own. */

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const OPTIONS = [
  { value: 'a', label: 'annual-2025.pdf' },
  { value: 'b', label: 'bank-sep-2026.pdf' },
  { value: 'c', label: 'balance-2024.pdf' },
  { value: 'd', label: 'closed.pdf', disabled: true },
  { value: 'e', label: 'zeta.pdf' },
]

function Harness({ onChange = () => {} }: { onChange?: (v: string) => void }) {
  const [value, setValue] = useState('a')
  return (
    <div data-testid="host">
      <Dropdown
        label="Document"
        options={OPTIONS}
        value={value}
        onChange={(v) => {
          setValue(v)
          onChange(v)
        }}
      />
    </div>
  )
}

const trigger = () => screen.getByRole('combobox', { name: 'Document' })

describe('Dropdown', () => {
  it('is a custom listbox, not a native select', () => {
    const { container } = render(<Harness />)
    expect(container.querySelector('select')).toBeNull()
    expect(container.querySelector('datalist')).toBeNull()
    expect(trigger().getAttribute('aria-haspopup')).toBe('listbox')
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    expect(trigger().textContent).toContain('annual-2025.pdf')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('opens on click into a portal outside its host, with the chosen option marked; a click on an option chooses it and closes', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    const list = screen.getByRole('listbox', { name: 'Document' })
    expect(trigger().getAttribute('aria-expanded')).toBe('true')
    // Drawn in a portal, so a dialog around it cannot clip it.
    expect(screen.getByTestId('host').contains(list)).toBe(false)
    expect(list.parentElement).toBe(document.body)
    const options = within(list).getAllByRole('option')
    expect(options).toHaveLength(5)
    expect(options[0].getAttribute('aria-selected')).toBe('true')
    expect(options[3].getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(options[1])
    expect(onChange).toHaveBeenCalledWith('b')
    expect(trigger().textContent).toContain('bank-sep-2026.pdf')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(document.activeElement).toBe(trigger())
  })

  it('opens from the keyboard; arrows skip a disabled option; Home and End; Enter chooses', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    trigger().focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('listbox')).toBeTruthy()
    // The active option is announced through the button, focus stays on it.
    const active = () => document.getElementById(trigger().getAttribute('aria-activedescendant')!)?.textContent
    expect(active()).toBe('annual-2025.pdf')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(active()).toBe('balance-2024.pdf')
    await userEvent.keyboard('{ArrowDown}')
    expect(active()).toBe('zeta.pdf')
    await userEvent.keyboard('{ArrowDown}')
    expect(active()).toBe('zeta.pdf')
    await userEvent.keyboard('{Home}')
    expect(active()).toBe('annual-2025.pdf')
    await userEvent.keyboard('{End}')
    expect(active()).toBe('zeta.pdf')
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledWith('e')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(document.activeElement).toBe(trigger())
  })

  it('Space opens and chooses; type-ahead jumps to the option starting with the typed letters', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    trigger().focus()
    await userEvent.keyboard(' ')
    expect(screen.getByRole('listbox')).toBeTruthy()
    await userEvent.keyboard('z')
    expect(document.getElementById(trigger().getAttribute('aria-activedescendant')!)?.textContent).toBe('zeta.pdf')
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('e')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    // Closed: typing opens it on the first match; more letters keep it while it still fits, else move on ("ba" fits both, "bal" one).
    await userEvent.keyboard('ba')
    expect(document.getElementById(trigger().getAttribute('aria-activedescendant')!)?.textContent).toBe('bank-sep-2026.pdf')
    await userEvent.keyboard('l')
    expect(document.getElementById(trigger().getAttribute('aria-activedescendant')!)?.textContent).toBe('balance-2024.pdf')
    await userEvent.keyboard('{Escape}')
    await userEvent.keyboard(' ')
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('Escape closes only the list and is not seen by a dialog around it; focus stays on the button', async () => {
    const outer = vi.fn()
    render(
      <div onKeyDown={outer}>
        <Harness />
      </div>,
    )
    trigger().focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('listbox')).toBeTruthy()
    outer.mockClear()
    await userEvent.keyboard('{Escape}')
    expect(outer).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(document.activeElement).toBe(trigger())
  })

  it('a press outside closes it without choosing', async () => {
    const onChange = vi.fn()
    render(
      <div>
        <button type="button">Elsewhere</button>
        <Harness onChange={onChange} />
      </div>,
    )
    await userEvent.click(trigger())
    expect(screen.getByRole('listbox')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }))
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not choose a disabled option; Tab closes it', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(trigger())
    fireEvent.click(screen.getByRole('option', { name: 'closed.pdf' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeTruthy()
    trigger().focus()
    await userEvent.tab()
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  it('fades and slides in and out (no motion under prefers-reduced-motion)', async () => {
    render(<Harness />)
    await userEvent.click(trigger())
    const list = screen.getByRole('listbox')
    expect(list.className).toContain('duration-150')
    expect(list.className).toContain('motion-reduce:transition-none')
    await waitFor(() => expect(list.className).toContain('opacity-100'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())

    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })),
    )
    await userEvent.click(trigger())
    await userEvent.keyboard('{Escape}')
    // Reduced motion: gone at once, not after the fade.
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull(), { timeout: 100 })
    vi.unstubAllGlobals()
  })
})
