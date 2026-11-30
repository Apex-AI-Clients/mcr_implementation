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
vi.mock('@/lib/printed/mappingStore', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/printed/mappingStore')>()), dismissLine: vi.fn() }))
vi.mock('@/lib/keyFigures/store', () => ({ recomputeAfterChoice: vi.fn(), refreshKeyFigures: vi.fn() }))

import { requireStaffUser } from '@/lib/auth/staff'
import { loadPrintedComparison } from '@/lib/printed/store'
import { dismissLine } from '@/lib/printed/mappingStore'
import { recomputeAfterChoice, refreshKeyFigures } from '@/lib/keyFigures/store'
import { POST } from '../route'

/** "Not a loan account": answered with the recomputed figures, the AI check after the reply. Synthetic. */

const PARAMS = { params: Promise.resolve({ id: 'cl_1' }) }
const post = (body: unknown) => new NextRequest('http://localhost/api/admin/clients/cl_1/line-dismissals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const LOADED = { comparison: { tables: [{ rows: [{ key: 'bs|drawings', label: 'Drawings - Keith' }] }] }, unread: 0 }
const CHANGED = { periods: [], figures: {}, choices: { loan_receivable: { rowKeys: [], notPrinted: false, auto: false } } }

beforeEach(() => {
  order.length = 0
  scheduled.length = 0
  vi.clearAllMocks()
  vi.mocked(requireStaffUser).mockResolvedValue({ id: 'u1' } as never)
  vi.mocked(loadPrintedComparison).mockResolvedValue(LOADED as never)
  vi.mocked(dismissLine).mockImplementation(async () => void order.push('dismissed'))
  vi.mocked(recomputeAfterChoice).mockImplementation(async () => {
    order.push('recomputed')
    return CHANGED as never
  })
})

describe('POST line-dismissals', () => {
  it('records the answer, recomputes before replying, and schedules the AI check after', async () => {
    const res = await POST(post({ meaning: 'loan_receivable', rowKey: 'bs|drawings' }), PARAMS)
    order.push('replied')
    expect(await res.json()).toMatchObject({ ok: true, ...CHANGED })
    expect(order).toEqual(['dismissed', 'recomputed', 'after scheduled', 'replied'])
    expect(dismissLine).toHaveBeenCalledWith(expect.anything(), 'cl_1', 'Staff Member', { meaning: 'loan_receivable', rowKey: 'bs|drawings', label: 'Drawings - Keith' })
    expect(refreshKeyFigures).not.toHaveBeenCalled()
    await scheduled[0]()
    expect(refreshKeyFigures).toHaveBeenCalledWith(expect.anything(), 'cl_1', 'a possible line dismissed')
  })

  it('also takes the credit side (the viewer offers it for both loan figures), and no other figure', async () => {
    expect((await POST(post({ meaning: 'loan_payable', rowKey: 'bs|drawings' }), PARAMS)).status).toBe(200)
    expect((await POST(post({ meaning: 'net_profit', rowKey: 'bs|drawings' }), PARAMS)).status).toBe(400)
  })

  it('a line that is not on the statements: 422, nothing recorded', async () => {
    const res = await POST(post({ meaning: 'loan_receivable', rowKey: 'bs|gone' }), PARAMS)
    expect(res.status).toBe(422)
    expect(dismissLine).not.toHaveBeenCalled()
    expect(scheduled).toHaveLength(0)
  })
})
