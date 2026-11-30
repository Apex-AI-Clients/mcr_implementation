import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

import { DocumentStatusGrid } from '../DocumentStatusGrid'
import type { DocumentRecord } from '@/types/app'

/** The Download icon is a real link (works with pop-up blockers). Synthetic data. */

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const doc: DocumentRecord = {
  id: 'doc-1',
  clientId: 'cl_1',
  filePath: 'documents/cl_1/doc-1.pdf',
  originalFilename: 'statements-2025.pdf',
  fileType: 'application/pdf',
  fileSizeBytes: 2048,
  docCategory: 'current_financials',
  status: 'uploaded',
  uploadedAt: '2026-11-01T00:00:00Z',
}

describe('DocumentStatusGrid: the Download icon', () => {
  it.each([false, true])('is a link to the redirecting download route (readOnly %s)', (readOnly) => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<DocumentStatusGrid documents={[doc]} clientId="cl_1" readOnly={readOnly} />)
    const link = screen.getByLabelText('Download')
    expect(link.tagName).toBe('A')
    expect(link.getAttribute('href')).toBe('/api/admin/documents/doc-1/download?redirect=1')
    link.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(link)
    expect(open).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
