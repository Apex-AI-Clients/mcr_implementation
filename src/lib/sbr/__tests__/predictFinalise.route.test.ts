// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

let authUser: Record<string, unknown> | null = null
vi.mock('@/lib/supabase/server', () => ({
  getSupabaseServerClient: vi.fn(),
  getSupabaseAuthClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: authUser }, error: null }) },
  })),
}))

import { getSupabaseServerClient } from '@/lib/supabase/server'
import { POST as FINALISE } from '@/app/api/admin/clients/[id]/predict-outcome/finalise/route'
import { finaliseState, isPredictionFinalised, readFinaliseRecord } from '@/lib/sbr/finalise'

/** Finalise / Unlock of the SBR prediction, kept in input_overrides.finalise (jsonb; no schema change). Synthetic data only. */

const PARAMS = { params: Promise.resolve({ id: 'client-1' }) }
const post = (body: unknown) => new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })

const STAFF = { id: 'staff-1', email: 'gabby@example.test', app_metadata: {}, user_metadata: { full_name: 'Gabby Example' } }

type Patch = { input_overrides: Record<string, unknown> & { finalise: Record<string, string | null> } }
const withFinalise = (finalise: unknown, others: Record<string, unknown> = {}) => ({ input_overrides: { ...others, finalise }, stale_reason: null })

let client: Record<string, unknown> | null
let row: Record<string, unknown> | null
let update: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  authUser = STAFF
  client = { id: 'client-1', workflow: 'sbr' }
  row = { input_overrides: null, stale_reason: null }
  update = vi.fn(() => ({ eq: async () => ({ error: null }) }))
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = () => chain
    chain.maybeSingle = async () => ({ data: table === 'clients' ? client : row })
    chain.update = update
    return chain
  })
  vi.mocked(getSupabaseServerClient).mockReturnValue({ from } as never)
})

describe('POST predict-outcome/finalise', () => {
  it('refuses without a session, and a portal client', async () => {
    authUser = null
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(401)
    authUser = { id: 'c-1', app_metadata: { role: 'client' } }
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(401)
    expect(update).not.toHaveBeenCalled()
  })

  it('refuses a bad body', async () => {
    expect((await FINALISE(post({ action: 'delete' }), PARAMS)).status).toBe(400)
    expect((await FINALISE(post({}), PARAMS)).status).toBe(400)
  })

  it('finalise records who and when, from the session, in input_overrides.finalise', async () => {
    const res = await FINALISE(post({ action: 'finalise' }), PARAMS)
    expect(res.status).toBe(200)
    const patch = update.mock.calls[0][0] as Patch
    expect(Object.keys(patch)).toEqual(['input_overrides'])
    expect(patch.input_overrides.finalise.finalisedBy).toBe('Gabby')
    expect(Number.isNaN(Date.parse(patch.input_overrides.finalise.finalisedAt!))).toBe(false)
    expect(await res.json()).toMatchObject({ ok: true, finalised: true, finalisedBy: 'Gabby', finalisedAt: patch.input_overrides.finalise.finalisedAt })
  })

  it('finalise keeps every other input_overrides key', async () => {
    const other = { directorLoanAtAppointment: { value: true }, note: { a: [1, 2] } }
    row = { input_overrides: other, stale_reason: null }
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(200)
    const patch = update.mock.calls[0][0] as Patch
    expect(patch.input_overrides).toMatchObject(other)
    expect(Object.keys(patch.input_overrides).sort()).toEqual(['directorLoanAtAppointment', 'finalise', 'note'])
  })

  it('finalise needs a saved prediction, and refuses one that must not be used', async () => {
    row = null
    const none = await FINALISE(post({ action: 'finalise' }), PARAMS)
    expect(none.status).toBe(409)
    expect((await none.json()).error).toMatch(/no saved prediction/i)
    row = { input_overrides: null, stale_reason: 'Calculated on unreadable ATO dates — re-run' }
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(409)
    expect(update).not.toHaveBeenCalled()
  })

  it('refuses to finalise twice, and to unlock what is not finalised', async () => {
    row = withFinalise({ finalisedAt: '2026-11-02T00:00:00Z', finalisedBy: 'Gabby', unlockedAt: null, unlockedBy: null })
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(409)
    row = { input_overrides: null, stale_reason: null }
    expect((await FINALISE(post({ action: 'unlock' }), PARAMS)).status).toBe(409)
    expect(update).not.toHaveBeenCalled()
  })

  it('unlock records who and when, keeps the finalise record and the other keys', async () => {
    row = withFinalise({ finalisedAt: '2026-11-02T00:00:00Z', finalisedBy: 'Nikita', unlockedAt: null, unlockedBy: null }, { note: 'kept' })
    const res = await FINALISE(post({ action: 'unlock' }), PARAMS)
    expect(res.status).toBe(200)
    const patch = update.mock.calls[0][0] as Patch
    expect(patch.input_overrides.note).toBe('kept')
    expect(patch.input_overrides.finalise).toMatchObject({ finalisedAt: '2026-11-02T00:00:00Z', finalisedBy: 'Nikita', unlockedBy: 'Gabby' })
    expect(Number.isNaN(Date.parse(patch.input_overrides.finalise.unlockedAt!))).toBe(false)
    expect(await res.json()).toMatchObject({ ok: true, finalised: false, finalisedBy: 'Nikita', unlockedBy: 'Gabby' })
  })

  it('can finalise again after an unlock', async () => {
    row = withFinalise({ finalisedAt: '2026-11-02T00:00:00Z', finalisedBy: 'Nikita', unlockedAt: '2026-11-03T00:00:00Z', unlockedBy: 'Gabby' })
    const res = await FINALISE(post({ action: 'finalise' }), PARAMS)
    expect(res.status).toBe(200)
    const record = (update.mock.calls[0][0] as Patch).input_overrides.finalise
    expect(record.unlockedBy).toBe('Gabby')
    expect(Date.parse(record.finalisedAt!)).toBeGreaterThan(Date.parse(record.unlockedAt!))
    expect(await res.json()).toMatchObject({ finalised: true })
  })

  it('treats a malformed finalise value as not finalised', async () => {
    row = { input_overrides: { finalise: 'garbage', note: 1 }, stale_reason: null }
    expect((await FINALISE(post({ action: 'unlock' }), PARAMS)).status).toBe(409)
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(200)
    expect((update.mock.calls[0][0] as Patch).input_overrides).toMatchObject({ note: 1, finalise: { finalisedBy: 'Gabby' } })
  })

  it('is read-only for a file that moved to CVL, and 404 for an unknown client', async () => {
    client = { id: 'client-1', workflow: 'cvl' }
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(409)
    client = null
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(404)
  })

  it('reports a failed save', async () => {
    update = vi.fn(() => ({ eq: async () => ({ error: { message: 'boom' } }) }))
    expect((await FINALISE(post({ action: 'finalise' }), PARAMS)).status).toBe(500)
  })
})

describe('isPredictionFinalised', () => {
  const rec = (finalisedAt: string | null, unlockedAt: string | null) => ({
    input_overrides: { finalise: { finalisedAt, finalisedBy: null, unlockedAt, unlockedBy: null } },
  })

  it('is finalised while finalisedAt is set and later than unlockedAt', () => {
    expect(isPredictionFinalised(null)).toBe(false)
    expect(isPredictionFinalised({ input_overrides: null })).toBe(false)
    expect(isPredictionFinalised(rec(null, null))).toBe(false)
    expect(isPredictionFinalised(rec('2026-11-02T00:00:00Z', null))).toBe(true)
    expect(isPredictionFinalised(rec('2026-11-02T00:00:00Z', '2026-11-03T00:00:00Z'))).toBe(false)
    expect(isPredictionFinalised(rec('2026-11-04T00:00:00Z', '2026-11-03T00:00:00Z'))).toBe(true)
    expect(finaliseState({ input_overrides: { finalise: { finalisedAt: '2026-11-02T00:00:00Z', finalisedBy: 'Gabby' } } })).toMatchObject({
      finalised: true,
      finalisedBy: 'Gabby',
      unlockedAt: null,
    })
  })

  it('a missing or malformed value is "not finalised"', () => {
    const bads = [undefined, null, 'x', 5, [], {}, { finalise: null }, { finalise: 'yes' }, { finalise: [] }, { finalise: { finalisedAt: 'not a date' } }, { finalise: { finalisedAt: 123 } }]
    for (const bad of bads) {
      expect(isPredictionFinalised({ input_overrides: bad })).toBe(false)
      expect(finaliseState({ input_overrides: bad })).toEqual({ finalised: false, finalisedAt: null, finalisedBy: null, unlockedAt: null, unlockedBy: null })
    }
    expect(readFinaliseRecord({ finalise: { finalisedAt: '2026-11-02T00:00:00Z', unlockedAt: 'junk' } })).toMatchObject({ finalisedAt: '2026-11-02T00:00:00Z', unlockedAt: null })
  })
})
