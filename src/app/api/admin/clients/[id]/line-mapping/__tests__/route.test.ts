// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const order: string[] = []
const scheduled: (() => unknown)[] = []

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => unknown) => {
    order.push('after scheduled')
    scheduled.push(fn)
  },
}))
vi.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: vi.fn(() => ({})) }))
vi.mock('@/lib/auth/staff', () => ({ requireStaffUser: vi.fn(), staffAuthorName: () => 'Staff Member' }))
vi.mock('@/lib/printed/store', () => ({ loadPrintedComparison: vi.fn() }))
vi.mock('@/lib/printed/mappingStore', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/printed/mappingStore')>()), saveMapping: vi.fn() }))
vi.mock('@/lib/keyFigures/store', () => ({ recomputeAfterChoice: vi.fn(), refreshKeyFigures: vi.fn() }))

import { requireStaffUser } from '@/lib/auth/staff'
import { loadPrintedComparison } from '@/lib/printed/store'
import { MappingError, saveMapping } from '@/lib/printed/mappingStore'
import { recomputeAfterChoice, refreshKeyFigures } from '@/lib/keyFigures/store'
import { PUT } from '../route'

/** Staff changing a key figure's lines: the figures are worked out and stored BEFORE the answer; the AI check is scheduled after it. Synthetic. */

const PARAMS = { params: Promise.resolve({ id: 'cl_1' }) }
const put = (body: unknown) => new NextRequest('http://localhost/api/admin/clients/cl_1/line-mapping', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const COMPARISON = { comparison: { tables: [], columns: [] }, unread: 0 }
const CHANGED = {
  periods: [{ key: 'FY2026', label: 'FY2026', kind: 'annual', periodEnd: '2026-06-30', proof: 'proven' }],
  figures: { loan_receivable: { meaning: 'loan_receivable', label: 'Director loan account (Debit)', origin: [], cells: { FY2026: { value: 4000, status: 'chosen', lines: [] } }, possible: [] } },
  choices: { loan_receivable: { rowKeys: ['a'], notPrinted: false, auto: false } },
}

beforeEach(() => {
  order.length = 0
  scheduled.length = 0
  vi.clearAllMocks()
  vi.mocked(requireStaffUser).mockResolvedValue({ id: 'u1' } as never)
  vi.mocked(loadPrintedComparison).mockImplementation(async () => {
    order.push('compared')
    return COMPARISON as never
  })
  vi.mocked(saveMapping).mockImplementation(async () => {
    order.push('saved')
    return [{}, {}] as never
  })
  vi.mocked(recomputeAfterChoice).mockImplementation(async () => {
    order.push('recomputed')
    return CHANGED as never
  })
  vi.mocked(refreshKeyFigures).mockImplementation(async () => {
    order.push('AI check')
  })
})

describe('PUT line-mapping', () => {
  it('stores the recomputed figures before replying, returns them, and schedules the AI check after the reply', async () => {
    const res = await PUT(put({ selection: { loan_receivable: { rowKeys: ['a'] } } }), PARAMS)
    order.push('replied')
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, saved: 2, ...CHANGED })
    // Recomputed (and stored) before the reply, from the same comparison; the AI check is only scheduled, never run, before it.
    expect(order).toEqual(['compared', 'saved', 'recomputed', 'after scheduled', 'replied'])
    expect(vi.mocked(recomputeAfterChoice).mock.calls[0].slice(2)).toEqual([['loan_receivable'], COMPARISON])
    expect(refreshKeyFigures).not.toHaveBeenCalled()
    await scheduled[0]()
    expect(refreshKeyFigures).toHaveBeenCalledWith(expect.anything(), 'cl_1', 'a key-figure line chosen')
    expect(order.at(-1)).toBe('AI check')
  })

  it('names every meaning in the selection for the recompute', async () => {
    await PUT(put({ selection: { net_profit: { rowKeys: ['n'] }, loan_payable: { none: true } } }), PARAMS)
    expect([...(vi.mocked(recomputeAfterChoice).mock.calls[0][2] as string[])].sort()).toEqual(['loan_payable', 'net_profit'])
  })

  it('still answers when the figures could not be worked out now (the page reload does it), and still schedules the AI check', async () => {
    vi.mocked(recomputeAfterChoice).mockResolvedValue(null)
    const res = await PUT(put({ selection: { net_profit: { rowKeys: ['n'] } } }), PARAMS)
    expect(await res.json()).toEqual({ ok: true, saved: 2 })
    expect(scheduled).toHaveLength(1)
  })

  it('a refused choice: 422, nothing recomputed, no AI check', async () => {
    vi.mocked(saveMapping).mockRejectedValue(new MappingError('Choose the line for "Net profit", or say it is not printed.'))
    const res = await PUT(put({ selection: { net_profit: { rowKeys: [] } } }), PARAMS)
    expect(res.status).toBe(422)
    expect(recomputeAfterChoice).not.toHaveBeenCalled()
    expect(scheduled).toHaveLength(0)
  })

  it('401 without a staff session; 400 for a bad body', async () => {
    vi.mocked(requireStaffUser).mockResolvedValue(null as never)
    expect((await PUT(put({ selection: {} }), PARAMS)).status).toBe(401)
    vi.mocked(requireStaffUser).mockResolvedValue({ id: 'u1' } as never)
    expect((await PUT(put({ nope: 1 }), PARAMS)).status).toBe(400)
    expect(saveMapping).not.toHaveBeenCalled()
  })
})
