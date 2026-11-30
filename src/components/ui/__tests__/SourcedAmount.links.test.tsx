import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SourceBody, SourcedAmount } from '../SourcedAmount'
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

/*
 * Updated with the editable source viewer: a source with a PDF no longer has the "Details" section (the
 * PDF is beside it, and "Download PDF" is in the header), so the plain "Open PDF at this page" link is
 * checked where it still is (the inline panel, SourceBody) and the viewer's own links are checked below.
 */
describe('SourceBody: the PDF link', () => {
  it('"Open PDF at this page" is a link that opens the PDF inline at that page in a new tab', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<SourceBody source={source(3)} />)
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
    render(<SourceBody source={source(null)} />)
    const link = screen.getByText('Open the PDF')
    expect(link.tagName).toBe('A')
    expect(link.getAttribute('href')).toBe('/api/admin/documents/doc-1/download?mode=view&redirect=1')
  })
})

describe('SourcedAmount: the viewer opened from the ⓘ', () => {
  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: /Where .* comes from/ }))
    return screen.getByRole('dialog')
  }

  it('a source with a PDF has no Details section and no second PDF link; "Download PDF" is a plain link in the header', () => {
    render(<SourcedAmount value={1200} source={source(3)} />)
    const dialog = open()
    expect(dialog.textContent).not.toContain('Details')
    expect(screen.queryByText('Open PDF at this page')).toBeNull()
    const link = screen.getByRole('link', { name: 'Download PDF' })
    expect(link.getAttribute('href')).toBe('/api/admin/documents/doc-1/download?redirect=1')
  })

  it('pressing on the link does not close the viewer before the click lands; the backdrop closes it', async () => {
    render(<SourcedAmount value={1200} source={source(3)} />)
    open()
    fireEvent.mouseDown(screen.getByRole('link', { name: 'Download PDF' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByTestId('source-viewer-backdrop'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
