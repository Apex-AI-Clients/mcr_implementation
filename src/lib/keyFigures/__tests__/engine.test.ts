import { describe, it, expect } from 'vitest'
import { buildPrintedComparison, type ComparisonDocument } from '@/lib/printed/compare'
import { autoMapping } from '@/lib/printed/autoMapping'
import type { MappingEntry } from '@/lib/printed/mapping'
import type { PrintedColumn, PrintedRow } from '@/lib/printed/types'
import { resolveKeyFigures } from '../engine'

/** The key-figures engine: one result per figure × period and the prediction inputs from it. Synthetic. */

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const r = (path: string[], label: string, style: PrintedRow['style'], ...amounts: (number | null)[]): PrintedRow => ({ page: 1, path, label, style, amounts, text: label })
const CL = ['Liabilities', 'Current Liabilities']
const NCL = ['Liabilities', 'Non-current Liabilities']

function sheet(rows: PrintedRow[]) {
  const doc: ComparisonDocument = {
    documentId: 'bs',
    filename: 'bs.pdf',
    uploadedAt: '',
    read: {
      status: 'read',
      pageCount: 1,
      issues: [],
      statements: [{ kind: 'balance_sheet', title: 'Balance Sheet', pages: [1], columns: [fy(2026), fy(2025)], wholeDollars: false, rows: [r([], 'Liabilities', 'heading', null, null), ...rows] }],
    },
  }
  return buildPrintedComparison([doc], { comparativeYears: true })
}

describe('a trust with a beneficiary account, an unnamed loan and owner drawings (Fortitude\'s layout)', () => {
  const c = sheet([
    r(['Liabilities'], 'Current Liabilities', 'heading', null, null),
    r(CL, 'Owner A Drawings', 'line', -3_801.13, null),
    r(['Liabilities'], 'Non-current Liabilities', 'heading', null, null),
    r(NCL, 'Loan', 'line', -2_875.5, -2_875.5),
    r(NCL, 'Pat Example - Drawings', 'line', -900_000, -800_000),
    r(NCL, 'Pat Example - Share of Profit', 'line', 170_000, 170_000),
    // A second beneficiary: several owners, so "Owner A Drawings" is a possible line (rulebook rule 4).
    r(NCL, 'Jo Sample - Drawings', 'line', -2_080, -2_080),
    r(NCL, 'Jo Sample - Share of Profit', 'line', 2_080, 2_080),
  ])
  const names = { directors: ['Pat Example'], parties: [] }
  const auto = autoMapping(c, [], names)
  const kf = resolveKeyFigures({ comparison: c, mapping: auto.entries, possible: auto.possible, names })

  it('counts the person\'s own account only; the unnamed "Loan" and the drawings are possible lines', () => {
    expect(kf.figures.loan_receivable?.cells.FY2025).toMatchObject({ value: 630_000, status: 'chosen' })
    expect(kf.figures.loan_receivable?.cells.FY2026).toMatchObject({ value: 730_000, status: 'chosen' })
    // The unnamed "Loan" is for the AI; "Owner A" with several owners is listed as not counted, never sent (29 Nov 2026).
    expect(kf.figures.loan_receivable?.possible.map((p) => p.label)).toEqual(['Loan'])
    const ownerA = kf.figures.loan_receivable?.notCounted.find((p) => p.label === 'Owner A Drawings')
    expect(ownerA?.why).toContain('Not counted: several owners on record, so it’s unclear whose account it is.')
    // The hint says where it is really printed (Current Liabilities), never "under Equity".
    expect(ownerA?.why).toContain('Printed as a negative amount under Current Liabilities')
  })

  it('the prediction uses the same Debit; nothing is offered beside it (unclear lines are the AI\'s, 29 Nov 2026)', () => {
    expect(kf.prediction.directorLoanReceivable).toMatchObject({ value: 730_000, status: 'chosen', message: null })
    expect(kf.prediction.directorLoanReceivable.possible).toEqual([])
  })
})

describe('"Owner A Drawings" with a sole owner on record', () => {
  it('counts as the client\'s own account, on the side its section and sign say', () => {
    const c = sheet([r(['Liabilities'], 'Current Liabilities', 'heading', null, null), r(CL, 'Owner A Drawings', 'line', -3_801.13, null)])
    const names = { directors: ['Pat Example'], parties: [] }
    const auto = autoMapping(c, [], names)
    const kf = resolveKeyFigures({ comparison: c, mapping: auto.entries, possible: auto.possible, names })
    expect(kf.figures.loan_receivable?.cells.FY2026).toMatchObject({ value: 3_801.13, status: 'chosen' })
    expect(kf.figures.loan_receivable?.cells.FY2026.lines[0].hint).toContain('Printed as a negative amount under Current Liabilities')
  })
})

describe('possible lines never block the prediction (29 Nov 2026)', () => {
  it('nothing counted: the Debit is nil, with its note', () => {
    const c = sheet([r(['Liabilities'], 'Current Liabilities', 'heading', null, null), r(CL, 'Owner A Drawings', 'line', -400, null)])
    const auto = autoMapping(c, [], {})
    const kf = resolveKeyFigures({ comparison: c, mapping: auto.entries, possible: auto.possible, names: {} })
    expect(kf.prediction.directorLoanReceivable).toMatchObject({ value: 0, status: 'chosen', message: 'No director loan line is counted on the FY2026 balance sheet: nil.' })
  })
})

describe('a line chosen for the other side', () => {
  it('counts on the side its section and sign say, with a note, even where staff said that side prints nothing', () => {
    const c = sheet([r(['Liabilities'], 'Current Liabilities', 'heading', null, null), r(CL, 'Loan Associates', 'line', null, -4_511)])
    const row = c.tables[0].rows.find((x) => x.label === 'Loan Associates')!
    const at = '2026-10-27T00:00:00Z'
    const mapping: MappingEntry[] = [
      { meaning: 'loan_payable', rowKey: row.key, label: row.label, nonePrinted: false, confirmedBy: 'staff@example.com', confirmedAt: at },
      { meaning: 'loan_receivable', rowKey: '', label: null, nonePrinted: true, confirmedBy: 'staff@example.com', confirmedAt: at },
    ]
    const kf = resolveKeyFigures({ comparison: c, mapping, possible: {}, names: {} })
    expect(kf.figures.loan_receivable?.cells.FY2025).toMatchObject({ value: 4_511, status: 'chosen' })
    expect(kf.figures.loan_receivable?.cells.FY2025.lines[0].note).toBe(
      'Chosen as Loan account director (Credit); printed as a negative amount under Current Liabilities, so it counts on Director loan account (Debit).',
    )
    expect(kf.figures.loan_payable?.cells.FY2025.value).toBeNull()
    expect(kf.figures.loan_receivable?.origin).toEqual([{ by: 'staff', who: 'staff@example.com', when: at, reason: null }])
  })
})
