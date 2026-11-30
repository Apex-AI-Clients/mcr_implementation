import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SourcedAmount } from '../SourcedAmount'
import type { AmountSource } from '@/lib/sources'
import type { ViewerPdf } from '@/lib/pdf/viewerPdf'

/** The source viewer opened from an amount's ⓘ. The PDF loader is mocked (no pdf.js in jsdom). Synthetic data. */

const load = vi.fn<(id: string) => Promise<ViewerPdf>>()
vi.mock('@/lib/pdf/viewerPdf', () => ({ loadViewerPdf: (id: string) => load(id) }))

const H = 10
const item = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 5, height: H })

/** Page 1 prints the header and two lines; page 2 the total. */
function fakePdf(): ViewerPdf {
  const pages = [
    [item('30 JUNE 2022', 300, 80), item('Cheque Account', 40, 120), item('1,000.00', 320, 120), item('Savings Account', 40, 140), item('500.00', 330, 140)],
    [item('30 JUNE 2022', 300, 80), item('Total Bank', 40, 120), item('1,500.00', 320, 120)],
  ]
  return {
    numPages: 2,
    page: async (n) => ({ number: n, width: 600, height: 800, items: pages[n - 1], render: vi.fn(async () => {}) }),
    destroy: vi.fn(),
  }
}

const cell = (label: string, amount: string, page: number) => ({ documentId: 'doc-1', filename: 'bank-statements.pdf', page, text: `${label} ${amount}`, header: '30 JUNE 2022' })

const withPdf: AmountSource = {
  from: ['Total bank', 'Balance sheet, FY2022', '“Total Bank” printed 1,500.00 — page 2 of bank-statements.pdf, column “30 JUNE 2022”'],
  context: 'Balance sheet, FY2022',
  link: { kind: 'pdf', documentId: 'doc-1', page: 2 },
  copy: 'Total Bank 1,500.00',
  printed: [{ label: 'Total Bank', amount: 1500, source: cell('Total Bank', '1,500.00', 2), kind: 'Printed total' }],
  parts: [
    { label: 'Cheque Account', amount: 1000, source: cell('Cheque Account', '1,000.00', 1), kind: 'Printed line' },
    { label: 'Savings Account', amount: 500, source: cell('Savings Account', '500.00', 1), kind: 'Printed line' },
    { label: 'Term Deposit', amount: null, source: cell('Term Deposit', '-', 1), kind: 'Printed line' },
  ],
  check: { sum: '1,000.00 + 500.00 = 1,500.00', ok: true, note: 'The lines add up to the printed total.' },
}

const withoutPdf: AmountSource = {
  from: ['ATO related debt', 'Activity statement: 3 rows of the ATO account, as printed in its CSV.'],
  link: { kind: 'href', href: '/clients/c1/lodgement-compliance-analysis', label: 'Show the ATO rows' },
}

beforeEach(() => {
  load.mockReset()
  load.mockImplementation(async () => fakePdf())
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const openViewer = async (label = '$1,500') => {
  await userEvent.click(screen.getByRole('button', { name: `Where ${label} comes from` }))
  return screen.getByRole('dialog', { name: `Where ${label} comes from` })
}

describe('SourceViewer', () => {
  it('hovering the ⓘ shows nothing; clicking opens the viewer with the title and amount', async () => {
    render(<SourcedAmount value={1500} source={withPdf} />)
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Where $1,500 comes from' }))
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()

    const dialog = await openViewer()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(within(dialog).getByRole('heading', { name: 'Total bank' })).toBeTruthy()
    expect(dialog.textContent).toContain('$1,500')
    expect(dialog.textContent).toContain('Balance sheet · FY2022')
    expect(within(dialog).getByRole('button', { name: 'Copy this line' })).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: 'Download PDF' }).getAttribute('href')).toBe('/api/admin/documents/doc-1/download?redirect=1')
    expect(load).toHaveBeenCalledWith('doc-1')
  })

  it('opens on the figure itself, marked on its page; the lines, the check, and nil as a grey dash', async () => {
    render(<SourcedAmount value={1500} source={withPdf} />)
    const dialog = await openViewer()
    const figure = within(dialog).getByRole('button', { name: /^Total Bank/ })
    expect(figure.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(figure)
    expect(within(dialog).getByText('1,000.00 + 500.00 = 1,500.00')).toBeTruthy()
    expect(within(dialog).getByText('The lines add up to the printed total.')).toBeTruthy()
    expect(within(dialog).getByText('Term Deposit').closest('button')!.textContent).toContain('–')
    await waitFor(() => expect(within(dialog).getByText('Page 2 of 2')).toBeTruthy())
    expect(dialog.querySelector('[data-page="2"] [data-testid="source-viewer-mark"]')).not.toBeNull()
  })

  it('selecting a line on the left marks it selected and moves the mark to its page', async () => {
    render(<SourcedAmount value={1500} source={withPdf} />)
    const dialog = await openViewer()
    await waitFor(() => expect(dialog.querySelector('[data-page="2"] [data-testid="source-viewer-mark"]')).not.toBeNull())
    const line = within(dialog).getByRole('button', { name: /^Cheque Account/ })
    await userEvent.click(line)
    expect(line.getAttribute('aria-pressed')).toBe('true')
    expect(within(dialog).getByRole('button', { name: /^Total Bank/ }).getAttribute('aria-pressed')).toBe('false')
    await waitFor(() => expect(dialog.querySelector('[data-page="1"] [data-testid="source-viewer-mark"]')).not.toBeNull())
    expect(dialog.querySelector('[data-page="2"] [data-testid="source-viewer-mark"]')).toBeNull()
  })

  it('a line it cannot find on the page: the amber note, saying where to look', async () => {
    render(<SourcedAmount value={1500} source={withPdf} />)
    const dialog = await openViewer()
    await userEvent.click(within(dialog).getByRole('button', { name: /^Term Deposit/ }))
    const note = await within(dialog).findByRole('status')
    expect(note.textContent).toContain("This line couldn't be marked on the page.")
    expect(note.textContent).toContain('It\'s printed on page 1, column “30 JUNE 2022”. Look for “Term Deposit -”.')
  })

  it('the PDF cannot be loaded: the note and a link to open the PDF at the page', async () => {
    load.mockImplementation(async () => {
      throw new Error('blocked')
    })
    render(<SourcedAmount value={1500} source={withPdf} />)
    const dialog = await openViewer()
    const note = await within(dialog).findByRole('status')
    expect(note.textContent).toContain("This line couldn't be marked on the page.")
    expect(within(note).getByRole('link', { name: 'Open the PDF' }).getAttribute('href')).toBe('/api/admin/documents/doc-1/download?mode=view&redirect=1&page=2')
  })

  it('Escape closes it and returns focus to the ⓘ', async () => {
    render(<SourcedAmount value={1500} source={withPdf} />)
    await openViewer()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Where $1,500 comes from' }))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('Close and the backdrop close it', async () => {
    render(<SourcedAmount value={1500} source={withPdf} />)
    let dialog = await openViewer()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    dialog = await openViewer()
    fireEvent.click(screen.getByTestId('source-viewer-backdrop'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('a source without a PDF: no PDF pane, no PDF loaded, the existing link kept', async () => {
    render(<SourcedAmount value={1200} source={withoutPdf} />)
    const dialog = await openViewer('$1,200')
    expect(within(dialog).queryByTestId('source-viewer-pdf')).toBeNull()
    expect(within(dialog).queryByRole('link', { name: 'Download PDF' })).toBeNull()
    expect(within(dialog).getByRole('link', { name: 'Show the ATO rows' }).getAttribute('href')).toBe('/clients/c1/lodgement-compliance-analysis')
    expect(dialog.textContent).toContain('3 rows of the ATO account')
    expect(load).not.toHaveBeenCalled()
  })

  it('inside a clickable row: neither the ⓘ nor a click in the viewer reaches the row', async () => {
    const onRow = vi.fn()
    render(
      <div onClick={onRow}>
        <SourcedAmount value={1500} source={withPdf} />
      </div>,
    )
    const dialog = await openViewer()
    await userEvent.click(within(dialog).getByRole('button', { name: /^Cheque Account/ }))
    expect(onRow).not.toHaveBeenCalled()
  })

  it('under React Strict Mode (dev) the PDF still loads: a remount never reuses a destroyed document', async () => {
    load.mockImplementation(async () => {
      const pdf = fakePdf()
      let destroyed = false
      const page = pdf.page
      return {
        ...pdf,
        page: (n) => (destroyed ? Promise.reject(new Error('Transport destroyed')) : page(n)),
        destroy: () => {
          destroyed = true
        },
      }
    })
    render(
      <StrictMode>
        <SourcedAmount value={1500} source={withPdf} />
      </StrictMode>,
    )
    const dialog = await openViewer()
    await waitFor(() => expect(dialog.textContent).toContain('of 2'))
    expect(within(dialog).queryByRole('link', { name: 'Open the PDF' })).toBeNull()
  })

  it('Tab stays inside the viewer', async () => {
    render(<SourcedAmount value={1200} source={withoutPdf} />)
    const dialog = await openViewer('$1,200')
    for (let i = 0; i < 6; i++) {
      await userEvent.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
  })
})
