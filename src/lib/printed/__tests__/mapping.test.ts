import { describe, it, expect, vi } from 'vitest'
import { buildPrintedComparison, type ComparisonDocument } from '../compare'
import { suggestMapping, suggestMappingWithRules } from '../dictionary'
import { loanHistory, mappingConfirmed, predictionFinancials, resolveMeaning, type MappingEntry } from '../mapping'
import { directorLoanYears } from '@/lib/sbr/directorLoan'
import { MappingError, saveMapping, type MappingSelection } from '../mappingStore'
import { MEANINGS } from '../meanings'
import { describeLine, pickerRows } from '../picker'
import { mappedCreditorHints } from '@/lib/sbr/creditors'
import { creditorDebt } from '@/lib/sbr/creditorDebt'
import type { PrintedColumn, PrintedRow, PrintedStatement } from '../types'

/** Which printed lines mean what. Synthetic statements only. */

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const r = (path: string[], label: string, style: PrintedRow['style'], ...amounts: (number | null)[]): PrintedRow => ({ page: 1, path, label, style, amounts, text: label })
const st = (kind: PrintedStatement['kind'], rows: PrintedRow[]): PrintedStatement => ({ kind, title: kind, pages: [1], columns: [fy(2025), fy(2024)], rows, wholeDollars: true })

function comparison() {
  const doc: ComparisonDocument = {
    documentId: 'fy25',
    filename: 'fy25.pdf',
    uploadedAt: '',
    read: {
      status: 'read',
      pageCount: 2,
      issues: [],
      statements: [
        st('profit_and_loss', [
          r([], 'Income', 'heading', null, null),
          r(['Income'], 'Sales', 'line', 500, 400),
          r(['Income'], 'Total Income', 'subtotal', 500, 400),
          r([], 'Expenses', 'heading', null, null),
          r(['Expenses'], 'Wages', 'line', 300, 350),
          r(['Expenses'], 'Total Expenses', 'subtotal', 300, 350),
          r([], 'Net Profit', 'total', 200, 50),
        ]),
        st('balance_sheet', [
          r([], 'Assets', 'heading', null, null),
          r(['Assets'], 'Cash', 'line', 100, 80),
          r(['Assets'], 'Loan - Related Parties', 'line', 40, 30),
          r(['Assets'], 'Total Assets', 'subtotal', 140, 110),
          r([], 'Liabilities and equity', 'heading', null, null),
          r(['Liabilities and equity', 'Current liabilities'], 'BAS Payable', 'line', 20, 10),
          r(['Liabilities and equity', 'Current liabilities'], 'PAYG Liability', 'line', 5, 5),
          r(['Liabilities and equity', 'Current liabilities'], 'Income Tax Payable', 'line', 7, null),
          r(['Liabilities and equity', 'Current liabilities'], 'Loan - Hino Truck', 'line', 30, 35),
          r(['Liabilities and equity', 'Current liabilities'], 'Less Unexpired Interest - Hino Truck', 'line', -4, -6),
          r(['Liabilities and equity', 'Current liabilities'], 'Total current liabilities', 'subtotal', 58, 44),
          r(['Liabilities and equity', "Shareholders' equity"], 'Income Tax Exp', 'line', -7, 0),
          r(['Liabilities and equity', "Shareholders' equity"], 'Retained earnings', 'line', 89, 66),
          r(['Liabilities and equity', "Shareholders' equity"], "Total shareholders' equity", 'subtotal', 82, 66),
          r(['Liabilities and equity'], 'Total liabilities and equity', 'subtotal', 140, 110),
        ]),
      ],
    },
  }
  // Both years shown: the FY2024 column is this report's comparative.
  return buildPrintedComparison([doc], { comparativeYears: true })
}

const labelOf = (c: ReturnType<typeof comparison>, key: string) => c.tables.flatMap((t) => t.rows).find((x) => x.key === key)?.label
const entries = (c: ReturnType<typeof comparison>, picks: Partial<Record<string, string[] | 'none'>>): MappingEntry[] =>
  MEANINGS.flatMap((m): MappingEntry[] => {
    const p = picks[m.key]
    if (p === undefined) return []
    if (p === 'none') return [{ meaning: m.key, rowKey: '', label: null, nonePrinted: true, confirmedBy: 'Test Staff', confirmedAt: '2026-10-25T00:00:00Z' }]
    const rows = c.tables.flatMap((t) => t.rows)
    return p.map((label) => ({ meaning: m.key, rowKey: rows.find((x) => x.label === label)!.key, label, nonePrinted: false, confirmedBy: 'Test Staff', confirmedAt: '2026-10-25T00:00:00Z' }))
  })

describe('suggestMapping', () => {
  it('suggests from the label and the section it sits in', () => {
    const c = comparison()
    const s = suggestMapping(c)
    const labels = (k: keyof typeof s) => s[k].map((key) => labelOf(c, key))
    expect(labels('revenue')).toEqual(['Total Income'])
    expect(labels('net_profit')).toEqual(['Net Profit'])
    expect(labels('ato_debt')).toEqual(['BAS Payable', 'PAYG Liability'])
    // Income tax on its own line; the equity line of the same name is not a liability.
    expect(labels('income_tax_payable')).toEqual(['Income Tax Payable'])
    expect(labels('loan_receivable')).toEqual(['Loan - Related Parties'])
    // A truck loan is finance, not a related party.
    expect(labels('loan_payable')).toEqual([])
    expect(labels('cash_loans')).toEqual(['Loan - Hino Truck', 'Less Unexpired Interest - Hino Truck'])
  })
})

describe('suggestMapping — the CVL meanings (migration 0040)', () => {
  function cvlComparison() {
    const doc: ComparisonDocument = {
      documentId: 'fy25',
      filename: 'fy25.pdf',
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [
          st('balance_sheet', [
            r([], 'Current Assets', 'heading', null, null),
            r(['Current Assets'], 'Cash at Bank', 'line', 1200, 800),
            r(['Current Assets'], 'Petty Cash', 'line', 150, 150),
            r(['Current Assets'], 'Trade Debtors', 'line', 3204, 2500),
            r(['Current Assets'], 'Stock on Hand', 'line', 8900, 9100),
            r(['Current Assets'], 'Loan - Director', 'line', 4000, 3000),
            r([], 'Non-Current Assets', 'heading', null, null),
            r(['Non-Current Assets'], 'Plant and Equipment', 'line', 30000, 30000),
            r(['Non-Current Assets'], 'Less Accumulated Depreciation', 'line', -7500, -5000),
            r([], 'Liabilities', 'heading', null, null),
            r(['Liabilities'], 'Westpac Business Account', 'line', 900, null),
            r(['Liabilities'], 'Trade Creditors', 'line', 5000, 4000),
            r([], 'Equity', 'heading', null, null),
            r(['Equity'], 'Share Capital', 'line', 100, 100),
            r(['Equity'], 'Retained Earnings', 'line', 9000, 8000),
          ]),
        ],
      },
    }
    return buildPrintedComparison([doc], { comparativeYears: true })
  }

  it('suggests the Form 509 asset lines and share capital', () => {
    const c = cvlComparison()
    const s = suggestMapping(c)
    const labels = (k: keyof typeof s) => s[k].map((key) => labelOf(c, key))
    expect(labels('cash_at_bank')).toEqual(['Cash at Bank'])
    expect(labels('cash_on_hand')).toEqual(['Petty Cash'])
    expect(labels('trade_debtors')).toEqual(['Trade Debtors'])
    expect(labels('stock')).toEqual(['Stock on Hand'])
    expect(labels('plant_equipment')).toEqual(['Plant and Equipment'])
    expect(labels('share_capital')).toEqual(['Share Capital'])
    // Never guessed.
    expect(labels('other_assets')).toEqual([])
  })

  it('never takes a line from an SBR meaning: the SBR suggestions are what they were', () => {
    const c = cvlComparison()
    const s = suggestMapping(c)
    const labels = (k: keyof typeof s) => s[k].map((key) => labelOf(c, key))
    expect(labels('loan_receivable')).toEqual(['Loan - Director'])
    // An overdrawn account under liabilities stays the overdraft, not cash at bank.
    expect(labels('bank_overdraft')).toEqual(['Westpac Business Account'])
    expect(labels('trade_suppliers')).toEqual(['Trade Creditors'])
  })

  it('leaves the CVL meanings out of the SBR lists', async () => {
    const { SBR_MEANINGS, CVL_MEANINGS, KEY_FIGURES } = await import('../meanings')
    expect(CVL_MEANINGS.map((m) => m.key)).toEqual(['cash_at_bank', 'cash_on_hand', 'trade_debtors', 'stock', 'plant_equipment', 'other_assets', 'share_capital'])
    expect(SBR_MEANINGS.some((m) => m.cvl)).toBe(false)
    expect(CVL_MEANINGS.every((m) => !m.required && !m.prediction && !m.tile)).toBe(true)
    // Five since 18 Nov 2026: revenue and net assets left the comparison page.
    expect(KEY_FIGURES.map((m) => m.key)).toEqual(['loan_receivable', 'loan_payable', 'ato_debt', 'net_profit', 'income_tax_payable'])
  })
})

describe('the confirmed mapping', () => {
  it('gives each year the mapped line, or the mapped lines added up, each named', () => {
    const c = comparison()
    const ato = resolveMeaning(c, entries(c, { ato_debt: ['BAS Payable', 'PAYG Liability'] }), 'ato_debt')
    expect(ato.status).toBe('mapped')
    expect(ato.years.map((y) => y.value)).toEqual([15, 25])
    expect(ato.years[1].lines.map(({ label, value, printed, rule }) => ({ label, value, printed, rule }))).toEqual([
      { label: 'BAS Payable', value: 20, printed: 20, rule: null },
      { label: 'PAYG Liability', value: 5, printed: 5, rule: null },
    ])
    // Where each is printed, for the source of the amount.
    expect(ato.years[1].lines[0].source).toMatchObject({ documentId: 'fy25', filename: 'fy25.pdf', page: 1 })
  })

  it('never guesses: not identified until confirmed, and "not printed" when staff say so', () => {
    const c = comparison()
    expect(resolveMeaning(c, [], 'revenue')).toMatchObject({ status: 'not_identified', years: [{ value: null }, { value: null }] })
    expect(resolveMeaning(c, entries(c, { loan_payable: 'none' }), 'loan_payable').status).toBe('none')
    expect(mappingConfirmed(entries(c, { revenue: ['Total Income'] }))).toBe(false)
  })

  it('feeds the prediction only what is confirmed, from the latest balance sheet', () => {
    const c = comparison()
    const all = entries(c, {
      revenue: ['Total Income'],
      net_profit: ['Net Profit'],
      net_assets: ["Total shareholders' equity"],
      ato_debt: ['BAS Payable', 'PAYG Liability'],
      income_tax_payable: ['Income Tax Payable'],
      loan_receivable: ['Loan - Related Parties'],
      loan_payable: 'none',
      credit_cards: 'none',
      cash_loans: ['Loan - Hino Truck', 'Less Unexpired Interest - Hino Truck'],
      bank_overdraft: 'none',
      trade_suppliers: 'none',
    })
    const f = predictionFinancials(c, all)
    expect(f.confirmed).toBe(true)
    expect(f.balanceSheet?.label).toBe('FY2025 balance sheet')
    expect(f.loanReceivable).toMatchObject({ amount: 40, source: 'FY2025 balance sheet' })
    expect(f.atoDebt?.amount).toBe(25)
    const hints = mappedCreditorHints(f)
    expect(hints.cashLoans).toMatchObject({ amount: 26, caution: expect.stringContaining('secured') })
    expect(hints.creditCards).toBeNull()
    const debt = creditorDebt({ icaRows: null, mappedAto: { amount: 25, lines: ['BAS Payable', 'PAYG Liability'] }, balanceSheetLabel: 'FY2025 balance sheet' })
    expect(debt).toMatchObject({ amount: 25, source: 'balance_sheet', description: 'Balance sheet (FY2025 balance sheet): “BAS Payable” + “PAYG Liability”' })
  })

  it('gives the prediction nothing for a loan account nobody confirmed', () => {
    const c = comparison()
    expect(predictionFinancials(c, []).loanReceivable).toBeNull()
    expect(creditorDebt({ icaRows: null, mappedAto: null }).amount).toBeNull()
  })

  it('gives the prediction nothing from a held year (a scanned figure the two readings disagree on): "Being prepared"', () => {
    const c = comparison()
    const bs = c.tables.find((t) => t.kind === 'balance_sheet')!
    const cash = bs.rows.find((row) => row.label === 'Cash')!
    const last = c.columns.length - 1
    cash.cells[last] = { ...cash.cells[last], scan: { status: 'disagree', claude: 100, ocr: 108, key: 'k', documentId: 'fy25', page: 1, band: null, column: 0 } }
    const f = predictionFinancials(c, [{ meaning: 'loan_receivable', lines: ['Loan - Related Parties'] }] as never)
    expect(f.loanReceivable).toBeNull()
    expect(f.atoDebt).toBeNull()
    expect(f.notIdentified.loanReceivable?.message).toMatch(/^Being prepared: /)
  })
})

describe('pickerRows', () => {
  it('offers printed loan lines only: never a total or an equity line', () => {
    const c = comparison()
    const labels = pickerRows(c, 'loan_receivable', []).map((r) => r.label)
    expect(labels).toEqual(['Loan - Related Parties', 'Loan - Hino Truck'])
    expect(describeLine(c.tables[0].rows.find((r) => r.label === 'Net Profit')!, 'net_profit')).toEqual({ label: 'Net Profit', where: 'Profit and loss' })
  })
})

describe('saveMapping', () => {
  function db(previous: unknown[] = []) {
    const inserted: Record<string, unknown[]> = {}
    const from = vi.fn((table: string) => ({
      select: () => ({ eq: async () => ({ data: table === 'client_line_mappings' ? previous : [], error: null }) }),
      delete: () => ({ eq: async () => ({ error: null }) }),
      insert: async (rows: unknown[]) => {
        inserted[table] = rows
        return { error: null }
      },
    }))
    return { supabase: { from } as never, inserted }
  }
  const answerAll = (c: ReturnType<typeof comparison>): MappingSelection => {
    const key = (label: string) => c.tables.flatMap((t) => t.rows).find((x) => x.label === label)!.key
    return Object.fromEntries(MEANINGS.map((m) => [m.key, m.key === 'revenue' ? { rowKeys: [key('Total Income')] } : { none: true as const }]))
  }

  it('saves every answer with who confirmed it, and logs the changes', async () => {
    const c = comparison()
    const { supabase, inserted } = db()
    const saved = await saveMapping(supabase, 'client-1', 'Test Staff', answerAll(c), c)
    expect(saved).toHaveLength(MEANINGS.length)
    expect(inserted.client_line_mappings).toContainEqual(expect.objectContaining({ meaning: 'revenue', label: 'Total Income', statement: 'profit_and_loss', confirmed_by: 'Test Staff' }))
    expect(inserted.client_line_mapping_changes).toContainEqual(expect.objectContaining({ meaning: 'revenue', action: 'added', label: 'Total Income', changed_by: 'Test Staff' }))
  })

  it('saves one meaning at a time, the others keeping who confirmed them', async () => {
    const c = comparison()
    const kept = { meaning: 'net_profit', row_key: c.tables[0].rows.find((x) => x.label === 'Net Profit')!.key, label: 'Net Profit', none_printed: false, confirmed_by: 'Earlier Staff', confirmed_at: '2026-10-01T00:00:00Z' }
    const { supabase, inserted } = db([kept])
    const key = c.tables[0].rows.find((x) => x.label === 'Total Income')!.key
    await saveMapping(supabase, 'client-1', 'Test Staff', { revenue: { rowKeys: [key] } }, c)
    expect(inserted.client_line_mappings).toEqual([
      expect.objectContaining({ meaning: 'net_profit', confirmed_by: 'Earlier Staff', confirmed_at: '2026-10-01T00:00:00Z' }),
      expect.objectContaining({ meaning: 'revenue', confirmed_by: 'Test Staff' }),
    ])
    expect(inserted.client_line_mapping_changes).toEqual([expect.objectContaining({ meaning: 'revenue', action: 'added' })])
  })

  it('refuses nothing to confirm, two lines for a one-line figure, or a line from the wrong statement', async () => {
    const c = comparison()
    const { supabase } = db()
    await expect(saveMapping(supabase, 'client-1', 'Test Staff', {}, c)).rejects.toThrow(MappingError)
    const pl = c.tables[0].rows
    const two = { revenue: { rowKeys: [pl.find((x) => x.label === 'Sales')!.key, pl.find((x) => x.label === 'Total Income')!.key] } }
    await expect(saveMapping(supabase, 'client-1', 'Test Staff', two, c)).rejects.toThrow(/one printed line/)
    const wrong = { revenue: { rowKeys: [c.tables[1].rows.find((x) => x.label === 'Cash')!.key] } }
    await expect(saveMapping(supabase, 'client-1', 'Test Staff', wrong, c)).rejects.toThrow(/not on the profit and loss/)
  })
})

describe('director loan accounts printed under liabilities (the old reader\'s sign rule)', () => {
  // A current-period report laid out as one real client's is: the director's
  // loan printed as a negative liability, funds introduced as a positive one.
  function loans(...rows: PrintedRow[]) {
    const doc: ComparisonDocument = {
      documentId: 'current',
      filename: 'current.pdf',
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [
          st('balance_sheet', [
            r([], 'Liabilities', 'heading', null, null),
            r(['Liabilities'], 'Current Liabilities', 'heading', null, null),
            ...rows,
          ]),
        ],
      },
    }
    return buildPrintedComparison([doc], { comparativeYears: true })
  }
  const CL = ['Liabilities', 'Current Liabilities']
  const NCL = ['Liabilities', 'Non-Current Liabilities']

  it('suggests a negative director loan under liabilities as owed TO the company, funds introduced as owed BY it', () => {
    const c = loans(r(CL, 'Loan - Director', 'line', -130_167.87, null), r(CL, 'Owner Example Person Funds Introduced', 'line', 40_667.15, null))
    const s = suggestMapping(c)
    expect(s.loan_receivable.map((k) => labelOf(c, k))).toEqual(['Loan - Director'])
    expect(s.loan_payable.map((k) => labelOf(c, k))).toEqual(['Owner Example Person Funds Introduced'])
  })

  it('counts it as a positive amount owed to the company, saying why', () => {
    const c = loans(r(CL, 'Loan - Director', 'line', -130_167.87, null), r(CL, 'Owner Example Person Funds Introduced', 'line', 40_667.15, null))
    const receivable = resolveMeaning(c, entries(c, { loan_receivable: ['Loan - Director'] }), 'loan_receivable')
    // Years are oldest first: the report's own year is the last.
    expect(receivable.years.at(-1)!.value).toBe(130_167.87)
    expect(receivable.years.at(-1)!.lines[0]).toMatchObject({
      printed: -130_167.87,
      value: 130_167.87,
      // Generated from the line's real section and sign (rulebook, 29 Nov 2026).
      rule: 'Printed as a negative amount under Current Liabilities: owed to the company (Director loan account, Debit).',
      side: 'debit',
      note: null,
    })
    const payable = resolveMeaning(c, entries(c, { loan_payable: ['Owner Example Person Funds Introduced'] }), 'loan_payable')
    expect(payable.years.at(-1)).toMatchObject({ value: 40_667.15 })
    expect(payable.years.at(-1)!.lines[0].rule).toBe('Printed as a positive amount under Current Liabilities: owed by the company (Loan account director, Credit).')
  })

  it('never chooses a loan naming nobody ("Loan 2019"): a possible line on its side (the user, 28 Nov 2026); never vehicle finance', () => {
    const c = loans(
      r(NCL, 'Loan 2019', 'line', -7_325, -17_654),
      r(NCL, 'Loan 2020', 'line', -21_964, -27_014),
      r(NCL, 'Loan - Hino Truck Unexpired Interest', 'line', -21_781, null),
      r(NCL, 'Loan - Mini Excavator', 'line', 82_789, null),
    )
    const s = suggestMapping(c)
    expect(s.loan_receivable).toEqual([])
    expect(s.loan_payable).toEqual([])
    const offered = suggestMappingWithRules(c).loan_receivable.filter((l) => l.possibleOnly)
    expect(offered.map((l) => [labelOf(c, l.rowKey), l.rule])).toEqual([
      ['Loan 2019', 'A loan naming nobody: no lender, person or vehicle is printed with it. Printed as a negative amount under Non-Current Liabilities: owed to the company (Director loan account, Debit).'],
      ['Loan 2020', 'A loan naming nobody: no lender, person or vehicle is printed with it. Printed as a negative amount under Non-Current Liabilities: owed to the company (Director loan account, Debit).'],
    ])
    expect(s.cash_loans.map((k) => labelOf(c, k))).toEqual(['Loan - Hino Truck Unexpired Interest', 'Loan - Mini Excavator'])
    // Oldest year first: 17,654 + 27,014, then 7,325 + 21,964.
    expect(resolveMeaning(c, entries(c, { loan_receivable: ['Loan 2019', 'Loan 2020'] }), 'loan_receivable').years.map((y) => y.value)).toEqual([
      44_668, 29_289,
    ])
  })

  it("counts a loan line on the side its sign says, whichever meaning it was confirmed under (one real client's $0)", () => {
    // Confirmed before the sign rule: the director's loan as owed BY the company,
    // and the owed-to line an earlier year's, not printed this period.
    const doc: ComparisonDocument = {
      documentId: 'current',
      filename: 'current.pdf',
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [
          st('balance_sheet', [
            r([], 'Assets', 'heading', null, null),
            r(['Assets'], 'Loan - Related Parties', 'line', null, 5_000),
            r([], 'Liabilities', 'heading', null, null),
            r(['Liabilities'], 'Current Liabilities', 'heading', null, null),
            r(CL, 'Loan - Director', 'line', -130_167.87, null),
            r(CL, 'Owner Example Person Funds Introduced', 'line', 40_667.15, null),
          ]),
        ],
      },
    }
    const c = buildPrintedComparison([doc], { comparativeYears: true })
    // As stored ("Loan - Director" on the Credit side), it counts on the Debit side its sign and section
    // say, the same on the page and in the prediction; its ⓘ says why. Never "Move needed" (28 Nov 2026).
    const mapping = entries(c, { loan_receivable: ['Loan - Related Parties'], loan_payable: ['Loan - Director', 'Owner Example Person Funds Introduced'] })
    const f = predictionFinancials(c, mapping)
    expect(f.notIdentified).toEqual({})
    expect(f.loanReceivable).toMatchObject({ amount: 130_167.87 })
    expect(f.loanReceivable!.lines[0]).toMatchObject({
      label: 'Loan - Director',
      printed: -130_167.87,
      value: 130_167.87,
      rule: 'Printed as a negative amount under Current Liabilities: owed to the company (Director loan account, Debit).',
      // Chosen as the Credit side: said beside it, never applied (the user, 28 Nov 2026).
      note: 'Chosen as Loan account director (Credit); printed as a negative amount under Current Liabilities, so it counts on Director loan account (Debit).',
    })
    expect(f.loanPayable).toMatchObject({ amount: 40_667.15 })
  })

  it('a confirmed loan line not on the latest (proven) balance sheet, with nothing there like a loan: $0, saying where it was last printed', () => {
    // Last year's report prints the loan; this year's report does not print the line at all.
    const report = (id: string, year: number, rows: PrintedRow[]): ComparisonDocument => ({
      documentId: id,
      filename: `${id}.pdf`,
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [{ kind: 'balance_sheet', title: 'Balance Sheet', pages: [1], columns: [fy(year)], wholeDollars: true, rows: [r([], 'Liabilities', 'heading', null), r(['Liabilities'], 'Current Liabilities', 'heading', null), ...rows] }],
      },
    })
    const c = buildPrintedComparison([
      report('fy24', 2024, [r(CL, 'Loan - Director', 'line', -5_000), r(CL, 'Accrued Charges', 'line', 100)]),
      report('fy25', 2025, [r(CL, 'Accrued Charges', 'line', 100)]),
    ])
    const f = predictionFinancials(c, entries(c, { loan_receivable: ['Loan - Director'], loan_payable: 'none' }))
    expect(f.notIdentified.loanReceivable).toBeUndefined()
    expect(f.loanReceivable).toMatchObject({ amount: 0, lines: [], note: 'Not printed on the FY2025 balance sheet; printed in the FY2024 balance sheet as $5,000.' })
  })

  it('never a silent $0 when the latest balance sheet prints a line like a loan or drawings: "use it, or not a loan account", and wait', () => {
    const report = (id: string, year: number, rows: PrintedRow[]): ComparisonDocument => ({
      documentId: id,
      filename: `${id}.pdf`,
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [{ kind: 'balance_sheet', title: 'Balance Sheet', pages: [1], columns: [fy(year)], wholeDollars: true, rows: [r([], 'Liabilities', 'heading', null), r(['Liabilities'], 'Current Liabilities', 'heading', null), ...rows] }],
      },
    })
    const c = buildPrintedComparison([
      report('fy24', 2024, [r(CL, 'Loan - Director', 'line', -5_000), r(CL, 'Loans from Directors', 'line', 300)]),
      // Printed negative under Equity: a debit balance, so a Debit candidate (the one sign-aware section rule, 26 Nov 2026).
      report('fy25', 2025, [r(CL, 'Loans from Directors', 'line', 900), r(['Equity'], 'Owner A Drawings', 'line', -4_000)]),
    ])
    // "Loans from Directors" is the confirmed Credit line: never a candidate. The drawings are.
    const mapping = entries(c, { loan_receivable: ['Loan - Director'], loan_payable: ['Loans from Directors'] })
    const f = predictionFinancials(c, mapping)
    expect(f.loanReceivable).toBeNull()
    expect(f.notIdentified.loanReceivable?.message).toBe(
      "The confirmed lines aren't on the FY2025 balance sheet. The prediction uses the latest balance sheet (FY2025 balance sheet), which prints “Owner A Drawings”: use it, or say it is not a loan account.",
    )
    expect(f.notIdentified.loanReceivable?.possible).toEqual([
      { rowKey: expect.any(String), label: 'Owner A Drawings', value: -4_000, hint: 'Printed as a negative amount under Equity: owed to the company (Director loan account, Debit).' },
    ])
    // Staff said "Not a loan account": now $0, with where it was last printed.
    const dismissed = new Set([`loan_receivable|${f.notIdentified.loanReceivable!.possible![0].rowKey}`])
    expect(predictionFinancials(c, mapping, {}, dismissed).loanReceivable).toMatchObject({ amount: 0, note: 'Not printed on the FY2025 balance sheet; printed in the FY2024 balance sheet as $5,000.' })
  })

  it('drawings printed POSITIVE under Equity are a Credit (MBM "Owner A Drawings 44,952.22"): never a Debit candidate, so the Debit does not wait on them', () => {
    const report = (id: string, year: number, rows: PrintedRow[]): ComparisonDocument => ({
      documentId: id,
      filename: `${id}.pdf`,
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [{ kind: 'balance_sheet', title: 'Balance Sheet', pages: [1], columns: [fy(year)], wholeDollars: true, rows: [r([], 'Liabilities', 'heading', null), r(['Liabilities'], 'Current Liabilities', 'heading', null), ...rows] }],
      },
    })
    const c = buildPrintedComparison([
      report('fy24', 2024, [r(CL, 'Loan - Director', 'line', -5_000)]),
      report('fy25', 2025, [r(['Equity'], 'Owner A Drawings', 'line', 44_952.22)]),
    ])
    const f = predictionFinancials(c, entries(c, { loan_receivable: ['Loan - Director'] }))
    expect(f.notIdentified.loanReceivable).toBeUndefined()
    expect(f.loanReceivable).toMatchObject({ amount: 0, note: 'Not printed on the FY2025 balance sheet; printed in the FY2024 balance sheet as $5,000.' })
    // Confirmed on the Credit row, it counts there as printed.
    const credit = resolveMeaning(c, entries(c, { loan_payable: ['Owner A Drawings'] }), 'loan_payable')
    expect(credit.years.at(-1)).toMatchObject({ value: 44_952.22 })
  })

  it('gives the loan for every balance sheet on file, oldest first, by the same rule (loanHistory)', () => {
    const report = (id: string, year: number, rows: PrintedRow[]): ComparisonDocument => ({
      documentId: id,
      filename: `${id}.pdf`,
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [{ kind: 'balance_sheet', title: 'Balance Sheet', pages: [1], columns: [fy(year)], wholeDollars: true, rows: [r([], 'Liabilities', 'heading', null), r(['Liabilities'], 'Current Liabilities', 'heading', null), ...rows] }],
      },
    })
    const c = buildPrintedComparison([
      report('fy23', 2023, [r(CL, 'Loan - Director', 'line', -9_000), r(CL, 'Funds Introduced', 'line', 1_000)]),
      report('fy24', 2024, [r(CL, 'Loan - Director', 'line', -5_000), r(CL, 'Funds Introduced', 'line', 2_000)]),
      report('fy25', 2025, [r(CL, 'Accrued Charges', 'line', 100)]),
    ])
    const mapping = entries(c, { loan_receivable: ['Loan - Director'], loan_payable: ['Funds Introduced'] })
    const years = loanHistory(c, mapping)
    expect(years.map((y) => [y.label, y.owedTo, y.owedBy])).toEqual([
      ['FY2023 balance sheet', 9_000, 1_000],
      ['FY2024 balance sheet', 5_000, 2_000],
      // Not printed on the latest: not identified for that year.
      ['FY2025 balance sheet', null, null],
    ])
    // The prediction: nothing on the latest (proven) balance sheet looks like a loan, so $0 with a note.
    expect(predictionFinancials(c, mapping).loanReceivable).toMatchObject({ amount: 0, lines: [] })
    expect(directorLoanYears(years, 'gross').map((y) => y.amount)).toEqual([9_000, 5_000, null])
    expect(directorLoanYears(years, 'net').map((y) => y.amount)).toEqual([8_000, 3_000, null])
  })

  it('shows $0 when the mapped line prints "-" (nil)', () => {
    const doc: ComparisonDocument = {
      documentId: 'current',
      filename: 'current.pdf',
      uploadedAt: '',
      read: {
        status: 'read',
        pageCount: 1,
        issues: [],
        statements: [
          st('balance_sheet', [
            r([], 'Assets', 'heading', null, null),
            { ...r(['Assets'], 'Loan - Director', 'line', null, 5_000), text: 'Loan - Director - 5,000' },
            r(['Assets'], 'Cash', 'line', 10, 10),
          ]),
        ],
      },
    }
    const c = buildPrintedComparison([doc], { comparativeYears: true })
    // The reader stores "-" as a printed cell with no value: the row is printed in both columns.
    const row = c.tables[0].rows.find((x) => x.label === 'Loan - Director')!
    row.cells[1] = { ...row.cells[1], printed: true, value: null }
    const f = predictionFinancials(c, entries(c, { loan_receivable: ['Loan - Director'], loan_payable: 'none' }))
    expect(f.loanReceivable).toMatchObject({ amount: 0 })
    expect(f.notIdentified.loanReceivable).toBeUndefined()
  })
})

