import { describe, it, expect, vi } from 'vitest'
import { buildPrintedComparison, type ComparisonDocument } from '@/lib/printed/compare'
import { autoMapping } from '@/lib/printed/autoMapping'
import type { PrintedColumn, PrintedRow } from '@/lib/printed/types'
import { resolveKeyFigures } from '../engine'
import { BEING_CHECKED, checkInvariants, holdFailures } from '../invariants'

vi.mock('@/lib/alerts/developerAlert', () => ({ raiseDeveloperAlert: vi.fn(async () => 'sent') }))
const { raiseDeveloperAlert } = await import('@/lib/alerts/developerAlert')
const { keyFiguresFor } = await import('../store')

/** The consistency checks on a key-figures result (Stage 4). Synthetic statements. */

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const r = (path: string[], label: string, style: PrintedRow['style'], ...amounts: (number | null)[]): PrintedRow => ({ page: 1, path, label, style, amounts, text: label })
const CL = ['Liabilities', 'Current Liabilities']
const NCL = ['Liabilities', 'Non-current Liabilities']

function sheet({ total = 1_500, current = 1_000.5, nonCurrent = 499.5 } = {}) {
  const doc: ComparisonDocument = {
    documentId: 'bs',
    filename: 'bs.pdf',
    uploadedAt: '',
    read: {
      status: 'read',
      pageCount: 1,
      issues: [],
      statements: [
        {
          kind: 'balance_sheet',
          title: 'Balance Sheet',
          pages: [1],
          columns: [fy(2026)],
          wholeDollars: false,
          rows: [
            r([], 'Assets', 'heading', null),
            r(['Assets'], 'Current Assets', 'heading', null),
            r(['Assets', 'Current Assets'], 'Cash at Bank', 'line', current),
            r(['Assets', 'Current Assets'], 'Total Current Assets', 'subtotal', current),
            r(['Assets'], 'Non-Current Assets', 'heading', null),
            r(['Assets', 'Non-Current Assets'], 'Plant and Equipment', 'line', nonCurrent),
            r(['Assets', 'Non-Current Assets'], 'Total Non-Current Assets', 'subtotal', nonCurrent),
            r(['Assets'], 'Total Assets', 'subtotal', total),
            r([], 'Liabilities', 'heading', null),
            r(['Liabilities'], 'Current Liabilities', 'heading', null),
            r(CL, 'Loan - Director', 'line', -300),
            r(['Liabilities'], 'Non-current Liabilities', 'heading', null),
            r(NCL, 'Pat Example - Drawings', 'line', -900),
            r(NCL, 'Pat Example - Share of Profit', 'line', 200),
          ],
        },
      ],
    },
  }
  return buildPrintedComparison([doc])
}

function resolved(c: ReturnType<typeof sheet>) {
  const names = { directors: ['Pat Example'], parties: [] }
  const auto = autoMapping(c, [], names)
  return { kf: resolveKeyFigures({ comparison: c, mapping: auto.entries, possible: auto.possible, names }), auto, names }
}

describe('checkInvariants', () => {
  it('passes every check on a consistent result', () => {
    const c = sheet()
    const { kf } = resolved(c)
    const report = checkInvariants(kf, c)
    expect(report.failures).toEqual([])
    expect(report.checked.prediction_debit).toBe(1)
    expect(report.checked.asset_totals).toBe(1)
    expect(report.checked.person_accounts).toBe(1)
    expect(report.checked.views_match).toBeGreaterThan(0)
  })

  it('asset totals that do not add up hold the three asset figures for that period', () => {
    const c = sheet({ total: 1_600 })
    const { kf } = resolved(c)
    const report = checkInvariants(kf, c)
    expect(report.failures.map((f) => [f.check, f.period, f.detail])).toEqual([['asset_totals', 'FY2026', 'current 1000.5 + non-current 499.5 ≠ total 1600 (FY2026)']])
    const held = holdFailures(kf, report.failures)
    for (const m of ['total_current_assets', 'total_non_current_assets', 'total_assets'] as const) {
      expect(held.figures[m]?.cells.FY2026).toEqual({ value: null, status: 'being_prepared', lines: [], reasons: [BEING_CHECKED] })
    }
    // Everything else is untouched.
    expect(held.figures.loan_receivable?.cells.FY2026.value).toBe(kf.figures.loan_receivable?.cells.FY2026.value)
  })

  it('allows the $1 a whole-dollar statement rounds by', () => {
    const c = sheet({ total: 1_501, current: 1_000, nonCurrent: 500 })
    expect(checkInvariants(resolved(c).kf, c).failures).toEqual([])
  })

  it('a prediction Debit that differs from the comparison\'s holds the prediction (it waits) and the figure', () => {
    const c = sheet()
    const { kf } = resolved(c)
    const broken = { ...kf, prediction: { ...kf.prediction, directorLoanReceivable: { ...kf.prediction.directorLoanReceivable, value: 1 } } }
    const report = checkInvariants(broken, c)
    expect(report.failures.map((f) => f.check)).toEqual(['prediction_debit'])
    const held = holdFailures(broken, report.failures)
    expect(held.prediction.directorLoanReceivable).toMatchObject({ value: null, status: 'being_prepared', message: BEING_CHECKED })
    expect(held.detail.directorLoan.notIdentified?.message).toBe(BEING_CHECKED)
  })

  it('the prediction is the comparison Debit less its Credit (net); the gross Debit alone is caught', () => {
    const c = sheet()
    const { kf } = resolved(c)
    const debit = kf.figures.loan_receivable!.cells.FY2026.value ?? 0
    const credit = kf.figures.loan_payable!.cells.FY2026.value ?? 0
    expect(kf.detail.directorLoan.basis).toBe('net')
    expect(kf.prediction.directorLoanReceivable.value).toBe(Math.max(0, Math.round((debit - credit) * 100) / 100))
    const gross = { ...kf, prediction: { ...kf.prediction, directorLoanReceivable: { ...kf.prediction.directorLoanReceivable, value: debit + 1_000 } } }
    expect(checkInvariants(gross, c).failures.map((f) => f.check)).toEqual(['prediction_debit'])
  })

  it('a person\'s account that does not add up to their printed lines is caught', () => {
    const c = sheet()
    const { kf } = resolved(c)
    const broken = JSON.parse(JSON.stringify(kf)) as typeof kf
    const person = broken.figures.loan_receivable!.cells.FY2026.lines.find((l) => l.parts)!
    person.value += 1
    expect(checkInvariants(broken, c).failures.map((f) => f.check)).toContain('person_accounts')
  })
})

describe('the stored result runs the checks', () => {
  it('stores the report with the result, holds what a failed check covers, and alerts once', async () => {
    const rows: Record<string, unknown>[] = []
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: null }) }
    const db = { from: () => ({ select: () => q, insert: async (row: Record<string, unknown>) => (rows.push(row), { error: null }) }) }
    const c = sheet({ total: 1_600 })
    const { auto, names } = resolved(c)
    const snap = await keyFiguresFor(db as never, 'c1', {
      loaded: { comparison: c, builtAt: null, unread: 0, documents: [] },
      effective: { mapping: auto.entries, possible: auto.possible },
      names: { directors: names.directors, parties: [] },
      dismissed: new Set(),
    })
    expect(snap.invariants.failures.map((f) => f.check)).toEqual(['asset_totals'])
    expect(snap.result.figures.total_assets?.cells.FY2026.status).toBe('being_prepared')
    expect((rows[0].invariants as { failures: unknown[] }).failures).toHaveLength(1)
    expect(vi.mocked(raiseDeveloperAlert)).toHaveBeenCalledTimes(1)
    const alert = vi.mocked(raiseDeveloperAlert).mock.calls[0][1]
    expect(alert.kind).toBe('key_figures_check')
    expect(alert.lines.join('\n')).toContain('asset_totals (FY2026): current 1000.5 + non-current 499.5 ≠ total 1600 (FY2026)')
  })
})
