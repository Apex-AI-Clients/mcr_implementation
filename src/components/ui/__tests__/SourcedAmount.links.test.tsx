import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SourcedAmount } from '../SourcedAmount'
import type { AmountSource } from '@/lib/sources'

/** "Open PDF at this page" is a real link (works with pop-up blockers). Synthetic data. */

// The ⓘ now opens the source viewer, which loads the PDF itself: never in jsdom.
vi.mock('@/lib/pdf/viewerPdf', () => ({ loadViewerPdf: () => new Promise(() => {}) }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const source = (page: number | null): AmountSource => ({
  from: ['Sample statements 2025, page 3'],
  link: { kind: 'pdf', documentId: 'doc-1', page },
})

function openPanel() {
  fireEvent.click(screen.getByRole('button', { name: /Where .* comes from/ }))
  return screen.getByRole('dialog')
}

describe('SourcedAmount: the PDF link in the ⓘ panel', () => {
  it('"Open PDF at this page" is a link that opens the PDF inline at that page in a new tab', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<SourcedAmount value={1200} source={source(3)} />)
    openPanel()
    const link = screen.getByText('Open PDF at this page')
    expect(link.tagName).toBe('A')
    expect(link.getAttribute('href')).toBe('/api/admin/documents/doc-1/download?mode=view&redirect=1&page=3')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    fireEvent.click(link)
    expect(open).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('"Open the PDF" without a page has no page parameter', () => {
    render(<SourcedAmount value={1200} source={source(null)} />)
    openPanel()
    const link = screen.getByText('Open the PDF')
    expect(link.tagName).toBe('A')
    expect(link.getAttribute('href')).toBe('/api/admin/documents/doc-1/download?mode=view&redirect=1')
  })

  it('pressing on the link does not close the viewer before the click lands; the backdrop closes it', async () => {
    render(<SourcedAmount value={1200} source={source(3)} />)
    openPanel()
    fireEvent.mouseDown(screen.getByText('Open PDF at this page'))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByTestId('source-viewer-backdrop'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
