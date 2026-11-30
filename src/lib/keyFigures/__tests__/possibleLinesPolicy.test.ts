import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildPrintedComparison, type ComparisonDocument } from '@/lib/printed/compare'
import { autoMapping } from '@/lib/printed/autoMapping'
import type { PrintedColumn, PrintedRow } from '@/lib/printed/types'

/** Possible lines, the 29 Nov 2026 policy: related counted, outside listed, unclear decided by the AI. Synthetic; Claude mocked. */

const ask = vi.fn()
vi.mock('@/lib/ai/openrouterClient', () => ({ askClaude: (...a: unknown[]) => ask(...a), aiSummariesEnabled: () => true }))
const { resolveKeyFigures } = await import('../engine')
const { decideUnclearLines } = await import('@/lib/ai/unclearLines')

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const r = (path: string[], label: string, style: PrintedRow['style'], ...amounts: (number | null)[]): PrintedRow => ({ page: 1, path, label, style, amounts, text: label })
const NCL = ['Liabilities', 'Non-current Liabilities']

function sheet() {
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
            r([], 'Liabilities', 'heading', null),
            r(['Liabilities'], 'Non-current Liabilities', 'heading', null),
            r(NCL, 'Loan- Jo Sample', 'line', 33_000),
            r(NCL, 'Loan From Pat Outsider', 'line', 222_400),
            r(NCL, 'Loan', 'line', -2_875.5),
            r([], 'Equity', 'heading', null),
            r(['Equity'], 'Paid Up Share Capital - Jo Sample', 'line', 1_000),
          ],
        },
      ],
    },
  }
  return buildPrintedComparison([doc])
}

beforeEach(() => ask.mockReset())

describe('the 29 Nov 2026 policy', () => {
  it('a shareholder the balance sheet names is related: their loan counts on its side', () => {
    const c = sheet()
    const auto = autoMapping(c, [], {})
    const kf = resolveKeyFigures({ comparison: c, mapping: auto.entries, possible: auto.possible, names: {} })
    expect(kf.figures.loan_payable?.cells.FY2026).toMatchObject({ value: 33_000, status: 'chosen' })
  })

  it('an outside lender is listed as not counted, never a possible line; an unnamed "Loan" is for the AI', () => {
    const c = sheet()
    const auto = autoMapping(c, [], {})
    const kf = resolveKeyFigures({ comparison: c, mapping: auto.entries, possible: auto.possible, names: {} })
    expect(kf.figures.loan_payable?.notCounted.map((p) => p.label)).toEqual(['Loan From Pat Outsider'])
    expect(kf.figures.loan_payable?.possible).toEqual([])
    expect(kf.figures.loan_receivable?.possible.map((p) => p.label)).toEqual(['Loan'])
  })

  it('the AI decides an unclear line only when both answers agree; names never leave masked', async () => {
    const c = sheet()
    const key = c.tables[0].rows.find((x) => x.label === 'Loan')!.key
    ask.mockResolvedValue({ text: JSON.stringify({ 1: { verdict: 'counted', reason: 'An owner loan.' } }), model: 'm', generationId: 'g' })
    const agreed = await decideUnclearLines(c, { client: [], directors: [], relatedCompanies: [], beneficiaries: [], shareholders: ['Jo Sample'] }, [key])
    expect(agreed.get(key)).toEqual({ verdict: 'counted', reason: 'An owner loan.' })
    expect(ask).toHaveBeenCalledTimes(2)
    expect(String(ask.mock.calls[0][0].prompt)).toContain('1: Liabilities › Non-current Liabilities › Loan (printed as a negative amount under Non-current Liabilities)')

    ask.mockReset()
    ask.mockResolvedValueOnce({ text: JSON.stringify({ 1: { verdict: 'counted', reason: 'x' } }), model: 'm', generationId: 'g' })
    ask.mockResolvedValueOnce({ text: JSON.stringify({ 1: { verdict: 'not_counted', reason: 'y' } }), model: 'm', generationId: 'g' })
    const differ = await decideUnclearLines(c, { client: [], directors: [], relatedCompanies: [], beneficiaries: [] }, [key])
    expect(differ.get(key)?.verdict).toBe('unclear')
  })
})
