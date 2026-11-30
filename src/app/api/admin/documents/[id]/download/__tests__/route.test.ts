// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: vi.fn(), getSupabaseAuthClient: vi.fn() }))

import { getSupabaseServerClient, getSupabaseAuthClient } from '@/lib/supabase/server'
import { SIGNED_URL_EXPIRY_SECONDS } from '@/lib/constants'
import { GET } from '../route'

/** Opening or downloading a stored document through a signed link. Synthetic data only. */

const SIGNED = 'https://storage.example.test/object/sign/documents/cl_1/doc-1.pdf?token=t'
const PARAMS = { params: Promise.resolve({ id: 'doc-1' }) }
const req = (query = '') => new NextRequest(`http://localhost/api/admin/documents/doc-1/download${query}`)

function mockDb({
  user = { id: 'staff-1' } as { id: string } | null,
  doc = { file_path: 'documents/cl_1/doc-1.pdf', original_filename: 'statements-2025.pdf' } as Record<string, string> | null,
  signError = null as { message: string } | null,
} = {}) {
  vi.mocked(getSupabaseAuthClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user } }) } } as never)
  const createSignedUrl = vi.fn(async () => (signError ? { data: null, error: signError } : { data: { signedUrl: SIGNED }, error: null }))
  vi.mocked(getSupabaseServerClient).mockResolvedValue({
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: doc, error: doc ? null : { message: 'none' } }) }) }),
    }),
    storage: { from: () => ({ createSignedUrl }) },
  } as never)
  return { createSignedUrl }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('GET /api/admin/documents/[id]/download', () => {
  it('with no parameters still answers JSON { url, filename } and forces a download', async () => {
    const { createSignedUrl } = mockDb()
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: SIGNED, filename: 'statements-2025.pdf' })
    expect(createSignedUrl).toHaveBeenCalledWith('documents/cl_1/doc-1.pdf', SIGNED_URL_EXPIRY_SECONDS, { download: 'statements-2025.pdf' })
  })

  it('without a session, no parameters: JSON 401 as before', async () => {
    mockDb({ user: null })
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('redirect=1 redirects straight to the signed download link', async () => {
    const { createSignedUrl } = mockDb()
    const res = await GET(req('?redirect=1'), PARAMS)
    expect([302, 303]).toContain(res.status)
    expect(res.headers.get('location')).toBe(SIGNED)
    expect(createSignedUrl).toHaveBeenCalledWith('documents/cl_1/doc-1.pdf', SIGNED_URL_EXPIRY_SECONDS, { download: 'statements-2025.pdf' })
  })

  it('mode=view signs without the download option, so the PDF is shown inline', async () => {
    const { createSignedUrl } = mockDb()
    const res = await GET(req('?mode=view&redirect=1'), PARAMS)
    expect(res.headers.get('location')).toBe(SIGNED)
    expect(createSignedUrl).toHaveBeenCalledTimes(1)
    const options = (createSignedUrl.mock.calls[0] as unknown[])[2] as Record<string, unknown> | undefined
    expect(options?.download).toBeUndefined()
  })

  it('page=3 in view mode opens the PDF at page 3', async () => {
    mockDb()
    const res = await GET(req('?mode=view&redirect=1&page=3'), PARAMS)
    expect(res.headers.get('location')).toBe(`${SIGNED}#page=3`)
  })

  it.each(['0', '-2', '1.5', 'abc', '3x', ''])('ignores a bad page (%s)', async (page) => {
    mockDb()
    const res = await GET(req(`?mode=view&redirect=1&page=${page}`), PARAMS)
    expect(res.headers.get('location')).toBe(SIGNED)
  })

  it('page is ignored for a download', async () => {
    mockDb()
    const res = await GET(req('?redirect=1&page=3'), PARAMS)
    expect(res.headers.get('location')).toBe(SIGNED)
  })

  it('redirect mode without a session: a plain HTML page with 401', async () => {
    mockDb({ user: null })
    const res = await GET(req('?mode=view&redirect=1'), PARAMS)
    expect(res.status).toBe(401)
    expect(res.headers.get('content-type')).toMatch(/text\/html/)
    expect(await res.text()).toContain("You're signed out. Sign in and try again.")
  })

  it('redirect mode, document not found: a plain HTML page with 404', async () => {
    mockDb({ doc: null })
    const res = await GET(req('?redirect=1'), PARAMS)
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toMatch(/text\/html/)
    expect(await res.text()).toContain("This file couldn't be found.")
  })

  it('redirect mode, signing failed: a plain HTML page with 500', async () => {
    mockDb({ signError: { message: 'storage down' } })
    const res = await GET(req('?redirect=1'), PARAMS)
    expect(res.status).toBe(500)
    expect(res.headers.get('content-type')).toMatch(/text\/html/)
    expect(await res.text()).toContain("This file couldn't be opened. Try again.")
  })
})
