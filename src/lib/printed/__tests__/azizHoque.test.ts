import { describe, it, expect } from 'vitest'
import { buildPrintedComparison, type ComparisonDocument } from '../compare'
import { assetSectionTotals, relatedLoanReason, suggestMapping } from '../dictionary'
import { headlineRows } from '../headline'
import { predictionFinancials, type MappingEntry } from '../mapping'
import { reopenReason, staleLoanChoices, type StoredDecision } from '../mappingStore'
import type { PrintedColumn, PrintedRow, PrintedStatement } from '../types'

/**
 * A Xero balance sheet with two current sections (Bank, Current Assets), two non-current sections
 * (Fixed Assets, Non-current Assets), the client's own loan account and named lenders (the user's
 * 28 Nov 2026 brief). SYNTHETIC figures and names.
 */

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const r = (path: string[], label: string, style: PrintedRow['style'], ...amounts: (number | null)[]): PrintedRow => ({ page: 1, path, label, style, amounts, text: label })
const NCL = ['Liabilities', 'Non-current Liabilities']
const CL = ['Liabilities', 'Current Liabilities']

function comparison() {
  const bs: PrintedStatement = {
    kind: 'balance_sheet',
    title: 'Balance Sheet',
    pages: [1],
    columns: [fy(2025), fy(2024)],
    wholeDollars: false,
    rows: [
      r([], 'Assets', 'heading', null, null),
      r(['Assets'], 'Bank', 'heading', null, null),
      r(['Assets', 'Bank'], 'Business Account', 'line', 1_000, 500),
      r(['Assets', 'Bank'], 'Total Bank', 'subtotal', 1_000, 500),
      r(['Assets'], 'Current Assets', 'heading', null, null),
      r(['Assets', 'Current Assets'], 'Accounts Receivable', 'line', 2_000, 1_500),
      r(['Assets', 'Current Assets'], 'Total Current Assets', 'subtotal', 2_000, 1_500),
      r(['Assets'], 'Fixed Assets', 'heading', null, null),
      r(['Assets', 'Fixed Assets'], 'Office Equipment', 'line', 3_000, 3_000),
      r(['Assets', 'Fixed Assets'], 'Total Fixed Assets', 'subtotal', 3_000, 3_000),
      r(['Assets'], 'Non-current Assets', 'heading', null, null),
      r(['Assets', 'Non-current Assets'], 'Motor Vehicle', 'line', 4_000, 4_000),
      r(['Assets', 'Non-current Assets'], 'Total Non-current Assets', 'subtotal', 4_000, 4_000),
      r(['Assets'], 'Total Assets', 'subtotal', 10_000, 9_000),
      r([], 'Liabilities', 'heading', null, null),
      r(['Liabilities'], 'Current Liabilities', 'heading', null, null),
      r(CL, 'Director Superannuation Payable', 'line', -100, 200),
      r(CL, 'Owner A Drawings', 'line', -700, 300),
      r(CL, 'Total Current Liabilities', 'subtotal', -800, 500),
      r(['Liabilities'], 'Non-current Liabilities', 'heading', null, null),
      r(NCL, 'Loan - Example Owner up to 30th June 2025', 'line', -900, 1_200),
      r(NCL, 'Loan - Jane Sample', 'line', 5_000, null),
      r(NCL, 'Total Non-current Liabilities', 'subtotal', 4_100, 1_200),
      r(['Liabilities'], 'Total Liabilities', 'subtotal', 3_300, 1_700),
      r([], 'Net Assets', 'total', 6_700, 7_300),
    ],
  }
  const doc: ComparisonDocument = { documentId: 'bs', filename: 'bs.pdf', uploadedAt: '', read: { status: 'read', pageCount: 1, issues: [], statements: [bs] } }
  return buildPrintedComparison([doc], { comparativeYears: true })
}

const names = { directors: [], parties: ['Example Owner'] }
const keyOf = (c: ReturnType<typeof comparison>, label: string) => c.tables.flatMap((t) => t.rows).find((x) => x.label === label)!.key
const staff = (c: ReturnType<typeof comparison>, meaning: MappingEntry['meaning'], labels: string[], at = '2026-11-21T06:20:13Z'): MappingEntry[] =>
  labels.map((l) => ({ meaning, rowKey: keyOf(c, l), label: l, nonePrinted: false, confirmedBy: 'assist', confirmedAt: at }))

describe('asset totals from several current and several non-current sections', () => {
  it('adds Bank + Current Assets, and Fixed Assets + Non-current Assets, when all four add up to the printed Total Assets', () => {
    const c = comparison()
    const bs = c.tables.find((t) => t.kind === 'balance_sheet')!.rows
    const s = assetSectionTotals(bs, c.columns.length)
    expect(s.current.every((l) => !l.possible)).toBe(true)
    expect(s.nonCurrent.map((l) => [bs.find((x) => x.key === l.rowKey)!.label, l.possible])).toEqual([
      ['Total Fixed Assets', false],
      ['Total Non-current Assets', false],
    ])
    const rows = headlineRows(c, [], suggestMapping(c, names, { unknownPersons: false }), { status: 'none', cells: [] })
    const at = (key: string) => rows.find((x) => x.key === key)!.cells.map((cell) => (cell.kind === 'value' ? cell.value : cell.kind))
    // Columns oldest first: FY2024, FY2025.
    expect(at('total_current_assets')).toEqual([2_000, 3_000])
    expect(at('total_non_current_assets')).toEqual([7_000, 7_000])
  })
})

describe("director loans: the client's own account by name, each year on the side its section and sign say", () => {
  it('a director super payable is not a loan account', () => {
    expect(relatedLoanReason('Director Superannuation Payable', names)).toBeNull()
  })

  it('counts the chosen lines on their side per year, with no "Move needed", and "—" where a side has none', () => {
    const c = comparison()
    const mapping = staff(c, 'loan_receivable', ['Owner A Drawings', 'Loan - Example Owner up to 30th June 2025'])
    const rows = headlineRows(c, mapping, suggestMapping(c, names, { unknownPersons: false }), { status: 'none', cells: [] })
    const at = (key: string) => rows.find((x) => x.key === key)!.cells.map((cell) => (cell.kind === 'value' ? cell.value : cell.kind))
    // FY2024: both positive under liabilities, so Credit; FY2025: both negative, so Debit.
    expect(at('loan_receivable')).toEqual(['blank', 1_600])
    expect(at('loan_payable')).toEqual([1_500, 'blank'])
    // The prediction uses the same Debit figure as the page. A named lender printed on the Credit side
    // ("Loan - Jane Sample" 5,000 under liabilities) never holds the Debit input: it cannot be owed to the company.
    const f = predictionFinancials(c, mapping, names)
    expect(f.notIdentified.loanReceivable).toBeUndefined()
    expect(f.loanReceivable?.amount).toBe(1_600)
  })

  it('a loan naming someone who is not the client or a director is never a figure on the comparison page', () => {
    const c = comparison()
    const suggested = suggestMapping(c, names, { unknownPersons: false })
    expect(suggested.loan_payable).not.toContain(keyOf(c, 'Loan - Jane Sample'))
    expect(suggestMapping(c, names).loan_payable).toContain(keyOf(c, 'Loan - Jane Sample'))
  })
})

describe('older loan choices the rules say are not a director loan account', () => {
  it('are offered as possible lines, not counted, when chosen before the current rules', () => {
    const c = comparison()
    const stored = staff(c, 'loan_receivable', ['Owner A Drawings', 'Director Superannuation Payable', 'Loan - Jane Sample'])
    const { kept, offered } = staleLoanChoices(stored, c, names, '2026-11-28T09:00:00Z')
    expect(kept.map((e) => e.label)).toEqual(['Owner A Drawings'])
    expect(offered.loan_receivable?.map((p) => [p.label, p.why])).toEqual([
      ['Director Superannuation Payable', 'Super owed, not a loan account.'],
      ['Loan - Jane Sample', 'Names a person who is not the client or a director on file.'],
    ])
  })

  it('count when chosen since (staff used it again), or when the rules have no release yet', () => {
    const c = comparison()
    const since = staff(c, 'loan_receivable', ['Loan - Jane Sample'], '2026-11-29T00:00:00Z')
    expect(staleLoanChoices(since, c, names, '2026-11-28T09:00:00Z').kept).toHaveLength(1)
    const before = staff(c, 'loan_receivable', ['Loan - Jane Sample'])
    expect(staleLoanChoices(before, c, names, null).kept).toHaveLength(1)
  })
})

describe('a decision the old rules made, for a figure whose rules changed', () => {
  const decision = (o: Partial<StoredDecision> = {}): StoredDecision => ({
    meaning: 'total_non_current_assets',
    outcome: 'lines',
    chosenBy: 'rule',
    decidedBy: 'auto',
    decidedAt: '2026-11-28T07:46:26Z',
    rule: null,
    aiReason: null,
    rowKeys: ['k'],
    possible: [],
    documentIds: ['d'],
    ...o,
  })
  it('is decided again once; other figures, and decisions made since, stand', () => {
    const rows = new Set(['k'])
    expect(reopenReason(decision(), ['d'], rows, '2026-11-28T09:00:00Z')).toBe('the rules changed')
    expect(reopenReason(decision({ decidedAt: '2026-11-28T10:00:00Z' }), ['d'], rows, '2026-11-28T09:00:00Z')).toBeNull()
    expect(reopenReason(decision({ meaning: 'net_profit' }), ['d'], rows, '2026-11-28T09:00:00Z')).toBeNull()
    expect(reopenReason(decision(), ['d'], rows, null)).toBeNull()
  })
})
