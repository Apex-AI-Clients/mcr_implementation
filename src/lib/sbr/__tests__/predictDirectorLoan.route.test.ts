// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  getSupabaseServerClient: vi.fn(),
  getSupabaseAuthClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'staff-1', app_metadata: {} } }, error: null }) },
  })),
}))
vi.mock('@/lib/sbr/loadReadiness', () => ({ loadReadiness: vi.fn() }))
// No statements on file: the figures come only from the confirmed line mapping (printed/mapping.ts).
vi.mock('@/lib/printed/store', () => ({
  loadPrintedComparison: vi.fn(async () => ({ comparison: { columns: [], tables: [], failures: [], documents: [], annualYears: 0 }, builtAt: null, unread: 0 })),
}))
vi.mock('@/lib/printed/mappingStore', () => ({ loadMapping: vi.fn(async () => []), loadDirectorNames: vi.fn(async () => []), applyAutoMapping: vi.fn(async (_s: unknown, _c: unknown, _l: unknown, saved: unknown) => ({ mapping: saved, possible: {} })), withAutoMapping: vi.fn(async (_s: unknown, _c: unknown, _l: unknown, saved: unknown) => ({ mapping: saved, possible: {}, names: { directors: [], parties: [] } })), loadRelatedNames: vi.fn(async () => ({ directors: [], parties: [] })), loadDismissedLines: vi.fn(async () => new Set()) }))
// The confirmed loan lines: $120,000 owed to the company on the balance sheet at 30 Jun 2026.
const line = (label: string, value: number) => ({ label, value, printed: -value, source: null, rule: null })
const FINANCIALS = {
  confirmed: true,
  balanceSheet: null,
  loanReceivable: { amount: 120_000, source: 'FY2026 balance sheet', asOf: '2026-06-30', lines: [line('Loan - Director', 120_000)] },
  loanPayable: { amount: 40_000, source: 'FY2026 balance sheet', asOf: '2026-06-30', lines: [line('Owner Funds Introduced', 40_000)] },
  notIdentified: {} as Record<string, unknown>,
  atoDebt: null,
  creditCards: null,
  cashLoans: null,
  bankOverdraft: null,
  tradeSuppliers: null,
}
vi.mock('@/lib/printed/mapping', () => ({
  predictionFinancials: vi.fn(() => FINANCIALS),
}))
// The route reads the stored key-figures result (keyFigures/store.ts): here, the financials above run
// through the real directorLoanInput, as the engine does.
vi.mock('@/lib/keyFigures/store', async () => {
  const { predictionFinancials } = await import('@/lib/printed/mapping')
  const { directorLoanInput } = await import('@/lib/sbr/directorLoan')
  const { loanLinePerson } = await import('@/lib/keyFigures/rulebook')
  // One director (and owner) on record: "Loan - Director" and "Owner Funds Introduced" are both theirs (net per person).
  const personOf = (l: { label: string }) => loanLinePerson(l, { directors: ['Pat Example'], owners: ['Pat Example'] })
  return {
    loadKeyFigureInputs: vi.fn(async () => ({})),
    keyFiguresFor: vi.fn(async () => {
      const f = (predictionFinancials as unknown as () => Parameters<typeof directorLoanInput>[0])()
      return { result: { detail: { financials: f, directorLoan: directorLoanInput(f, 'net', personOf), loanYears: [] } } }
    }),
  }
})
vi.mock('@/lib/sbr/icaRows', () => ({ loadIcaRows: vi.fn() }))
vi.mock('@/lib/sbr/accuracy', () => ({ cachedLeaveOneOut: vi.fn(() => null) }))
vi.mock('@/lib/sbr/historicalCases', () => ({
  TRAINING_COLUMNS: '*',
  trainingSet: vi.fn(() => [{ id: 'case-1' }]),
  clientNames: vi.fn(() => []),
  withoutOwnRecord: vi.fn((cases: unknown[]) => cases),
}))
vi.mock('@/lib/sbr/predictOutcome', () => ({
  predictSbrOutcome: vi.fn((_input: unknown, _cases: unknown, options: { creditorAmount?: number; sbrPractitionerFeeRate: number }) => ({
    predictedOutcomePercent: 20,
    predictedLowPercent: 10,
    predictedHighPercent: 30,
    comparableCases: [],
    trainingSetSize: 1,
    suggestedOfferAmount: options.creditorAmount ? (0.2 * options.creditorAmount) / (1 - options.sbrPractitionerFeeRate) : null,
  })),
}))

import { getSupabaseServerClient } from '@/lib/supabase/server'
import { loadReadiness } from '@/lib/sbr/loadReadiness'
import { loadIcaRows } from '@/lib/sbr/icaRows'
import { predictSbrOutcome } from '@/lib/sbr/predictOutcome'
import { POST as PREDICT } from '@/app/api/admin/clients/[id]/predict-outcome/route'

/**
 * The predict API's director loan inputs: the receivable amount, and director
 * loan at appointment worked out from it (> 0 is Yes), whatever the request or
 * a stored staff override says. Synthetic data only.
 */

const PARAMS = { params: Promise.resolve({ id: 'client-1' }) }
const post = (body: unknown) => new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })
const BASE = { paymentPlanType: 'upfront', directorLoanAtAppointment: false, practitionerFeeRate: 0.125 }

let upsert: ReturnType<typeof vi.fn>
/** The saved prediction row the route reads before saving (null: none). */
let storedPrediction: Record<string, unknown> | null = null

beforeEach(() => {
  storedPrediction = null
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  upsert = vi.fn(async () => ({ error: null }))
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {}
    chain.select = () => (table === 'sbr_historical_cases' ? Promise.resolve({ data: [{}], error: null }) : chain)
    chain.eq = () => chain
    chain.order = () => chain
    chain.limit = () => chain
    chain.maybeSingle = async () => ({
      data:
        table === 'clients'
          ? { id: 'client-1', name: 'Example Client', company_details: null }
          : table === 'lodgement_analyses'
            ? { id: 'la-1', document_id: 'doc-1', number_of_late_lodgements: 2, cumulative_days_late: 40, rows: [], analysed_at: '2026-10-01', ica_status: 'verified' }
            : table === 'sbr_outcome_predictions'
              ? storedPrediction
              : null,
    })
    chain.upsert = upsert
    return chain
  })
  vi.mocked(getSupabaseServerClient).mockReturnValue({ from } as never)
  vi.mocked(loadReadiness).mockResolvedValue({ items: [], canPredict: true, waitingFor: [], dpn: false } as never)
  // The ATO account says $100,000 is owed.
  vi.mocked(loadIcaRows).mockResolvedValue({
    rows: [{ rowIndex: 0, processedDate: '2026-09-30', balance: 100_000, lodgementType: 'Original' }],
    from: 'stored',
  } as never)
})

describe('POST predict-outcome — the director loan input', () => {
  beforeEach(() => {
    FINANCIALS.notIdentified = {}
  })

  it('uses the Debit less the same person’s Credit (net per person), and returns both beside it', async () => {
    const res = await PREDICT(post({ ...BASE, directorLoanAtAppointment: true }), PARAMS)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(vi.mocked(predictSbrOutcome).mock.calls[0][0]).toMatchObject({ directorLoanReceivableAmount: 80_000, directorLoanAtAppointment: true })
    expect(body.directorLoan).toMatchObject({ basis: 'net', amount: 80_000, receivable: 120_000, payable: 40_000, net: 80_000 })
    expect(body.directorLoan.info).toBe('Per person (each person’s Debit less their own Credit): Pat Example $120,000.00 less $40,000.00 = $80,000.00.')
    expect(body).not.toHaveProperty('directorLoanOverride')
    expect((upsert.mock.calls[0][0] as { input_overrides: unknown }).input_overrides).toBeNull()
  })

  it('uses the value from the amount even when the request sends the opposite, and saves no override', async () => {
    const res = await PREDICT(post({ ...BASE, directorLoanAtAppointment: false, directorLoanOverrideReason: 'old page' }), PARAMS)
    expect(res.status).toBe(200)
    expect(vi.mocked(predictSbrOutcome).mock.calls[0][0]).toMatchObject({ directorLoanReceivableAmount: 80_000, directorLoanAtAppointment: true })
    const saved = upsert.mock.calls[0][0] as { input_features: Record<string, unknown>; input_overrides: unknown }
    expect(saved.input_features.directorLoanAtAppointment).toBe(true)
    expect(saved.input_overrides).toBeNull()
  })

  it('works it out from the amount when the request sends no flag', async () => {
    const res = await PREDICT(post({ paymentPlanType: 'upfront', practitionerFeeRate: 0.125 }), PARAMS)
    expect(res.status).toBe(200)
    expect(vi.mocked(predictSbrOutcome).mock.calls[0][0]).toMatchObject({ directorLoanAtAppointment: true })
  })

  it('ignores a stored staff override, drops it from the saved row and keeps any other key', async () => {
    storedPrediction = {
      creditors: null,
      computed_at: '2026-10-20T00:00:00Z',
      input_overrides: {
        directorLoanAtAppointment: { value: false, setBy: 'Staff Member', setAt: '2026-10-21T10:00:00Z', amount: 120_000 },
        otherKey: { kept: true },
      },
    }
    const res = await PREDICT(post({ ...BASE, directorLoanAtAppointment: false }), PARAMS)
    expect(res.status).toBe(200)
    expect(vi.mocked(predictSbrOutcome).mock.calls[0][0]).toMatchObject({ directorLoanAtAppointment: true })
    const saved = upsert.mock.calls[0][0] as { input_overrides: Record<string, unknown> | null }
    expect(saved.input_overrides).toEqual({ otherKey: { kept: true } })
  })

  it('is No with nothing owed to the company, even when the request and a stored override say Yes', async () => {
    const loanReceivable = FINANCIALS.loanReceivable
    FINANCIALS.loanReceivable = { ...loanReceivable, amount: 0, lines: [] }
    storedPrediction = {
      creditors: null,
      computed_at: '2026-10-20T00:00:00Z',
      input_overrides: { directorLoanAtAppointment: { value: true, setBy: 'Staff Member', setAt: '2026-10-21T10:00:00Z', amount: 0 } },
    }
    try {
      const res = await PREDICT(post({ ...BASE, directorLoanAtAppointment: true }), PARAMS)
      expect(res.status).toBe(200)
      expect(vi.mocked(predictSbrOutcome).mock.calls[0][0]).toMatchObject({ directorLoanReceivableAmount: 0, directorLoanAtAppointment: false })
      expect((upsert.mock.calls[0][0] as { input_overrides: unknown }).input_overrides).toBeNull()
    } finally {
      FINANCIALS.loanReceivable = loanReceivable
    }
  })

  it('saves no input_overrides when the stored row held only the director loan override', async () => {
    storedPrediction = {
      creditors: null,
      computed_at: '2026-10-20T00:00:00Z',
      input_overrides: { directorLoanAtAppointment: { value: false, setBy: null, setAt: '2026-10-21T10:00:00Z', amount: 120_000 } },
    }
    const res = await PREDICT(post(BASE), PARAMS)
    expect(res.status).toBe(200)
    expect(vi.mocked(predictSbrOutcome).mock.calls[0][0]).toMatchObject({ directorLoanAtAppointment: true })
    expect((upsert.mock.calls[0][0] as { input_overrides: unknown }).input_overrides).toBeNull()
  })

  it('asks for the line when a loan line is not identified, never predicting on $0', async () => {
    FINANCIALS.notIdentified = { loanReceivable: { message: 'No line is confirmed for money owed to the company. The prediction uses the latest balance sheet (FY2024 balance sheet): choose the line, or confirm none is printed.', candidates: [] } }
    const res = await PREDICT(post({ ...BASE, directorLoanAtAppointment: false }), PARAMS)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toBe('PREREQUISITES_MISSING')
    expect(body.missing).toEqual([
      {
        field: 'directorLoanReceivableAmount',
        blocker: 'line_mapping',
        actionUrl: '/clients/client-1/financials-comparison/mapping',
        message: 'No line is confirmed for money owed to the company. The prediction uses the latest balance sheet (FY2024 balance sheet): choose the line, or confirm none is printed.',
      },
    ])
    expect(predictSbrOutcome).not.toHaveBeenCalled()
  })
})
