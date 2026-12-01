import { describe, it, expect } from 'vitest'
import { directorLoanInput } from '../directorLoan'
import { directorLoanSource } from '../directorLoanSource'
import type { MappedFigure, MappedLine, PredictionFinancials } from '@/lib/printed/mapping'
import type { CellSource } from '@/lib/printed/compare'

/** The director loan's source (the ⓘ on the prediction page): both loan sides, the PDF, and when it can be edited. Synthetic lines only. */

const at = (text: string, documentId = 'doc-1'): CellSource => ({ documentId, page: 2, filename: 'statements.pdf', header: '2026', text })
const line = (label: string, amount: number, extra: Partial<MappedLine> = {}): MappedLine => ({ label, value: amount, printed: amount, source: at(`${label} ${amount}`), rule: null, ...extra })
const figure = (lines: MappedLine[]): MappedFigure => ({ amount: lines.reduce((s, l) => s + l.value, 0), source: 'FY2026 balance sheet', asOf: '2026-06-30', lines })

const financials = (debit: MappedLine[] | null, credit: MappedLine[] | null): PredictionFinancials =>
  ({
    loanReceivable: debit && figure(debit),
    loanPayable: credit && figure(credit),
    notIdentified: {},
    balanceSheet: null,
  }) as unknown as PredictionFinancials

const EDIT = { meaning: 'loan_receivable' as const, column: 'FY2026' }

describe('the director loan source', () => {
  const loan = directorLoanInput(financials([line('Loan - Director', 120_000), line('Drawings - Keith', 20_000)], [line('Loan from Sam', 40_000)]))

  it('opens on the PDF: it has a pdf link (no longer forced to none)', () => {
    const source = directorLoanSource(loan, loan.amount, { edit: EDIT })
    expect(source.link).toEqual({ kind: 'pdf', documentId: 'doc-1', page: 2 })
  })

  it('keeps its title; the calculation is the per-person one (each person’s Debit less their own Credit)', () => {
    const source = directorLoanSource(loan, loan.amount, { edit: EDIT })
    expect(source.from[0]).toBe('Director loan receivable amount (Debit less Credit, per person)')
    expect(source.calculation).toBe(loan.info)
    expect(source.calculation).toContain('Owed by the company, never offset against anyone else: “Loan from Sam” $40,000.00')
  })

  it('lists the lines of BOTH sides, each tagged with its side', () => {
    const source = directorLoanSource(loan, loan.amount, { edit: EDIT })
    expect(source.printed?.map((p) => [p.label, p.kind])).toEqual([
      ['Loan - Director', 'Debit line (owed to the company)'],
      ['Drawings - Keith', 'Debit line (owed to the company)'],
      ['Loan from Sam', 'Credit line (owed by the company)'],
    ])
    expect(source.copy).toBe('Loan - Director 120000\nDrawings - Keith 20000\nLoan from Sam 40000')
  })

  it('names the key figure and period it can be edited as; left out, it is read-only', () => {
    expect(directorLoanSource(loan, loan.amount, { edit: EDIT }).edit).toEqual(EDIT)
    expect(directorLoanSource(loan, loan.amount).edit).toBeUndefined()
    // Still the PDF and the lines when read-only (a finalised prediction).
    expect(directorLoanSource(loan, loan.amount).link?.kind).toBe('pdf')
    expect(directorLoanSource(loan, loan.amount).printed).toHaveLength(3)
  })

  it("groups a person's own lines, each on the side its own sign puts it on", () => {
    const person = line('Keith', 15_000, {
      parts: [line('Keith - Drawings', 25_000, { side: 'debit' }), line('Keith - Capital Introduced', 10_000, { side: 'credit' })],
    })
    const l = directorLoanInput(financials([person], []))
    const source = directorLoanSource(l, l.amount, { edit: EDIT })
    expect(source.printed?.map((p) => [p.label, p.kind, p.group])).toEqual([
      ['Keith - Drawings', 'Debit line (owed to the company)', 'Keith — net $15,000.00'],
      ['Keith - Capital Introduced', 'Credit line (owed by the company)', 'Keith — net $15,000.00'],
    ])
  })

  it('on the gross basis is the Debit lines only', () => {
    const gross = directorLoanInput(financials([line('Loan - Director', 120_000)], [line('Loan from Sam', 40_000)]), 'gross')
    const source = directorLoanSource(gross, gross.amount, { edit: EDIT })
    expect(source.printed?.map((p) => p.label)).toEqual(['Loan - Director'])
    expect(source.calculation).toBeNull()
  })

  it('with no printed line, opens on the statement PDF it is given (to add a line from it)', () => {
    const none = directorLoanInput(financials([], []))
    const pdf = { kind: 'pdf' as const, documentId: 'doc-9', page: null }
    const source = directorLoanSource(none, 0, { edit: EDIT, pdf })
    expect(source.link).toEqual(pdf)
    expect(source.edit).toEqual(EDIT)
    expect(source.printed).toBeUndefined()
  })

  it('with a note and no Debit line (not printed this year), keeps the note and can still open the PDF', () => {
    const noted = { ...directorLoanInput(financials([], [])), note: 'Not printed on the FY2026 balance sheet; printed in the FY2025 balance sheet as $100.' }
    const pdf = { kind: 'pdf' as const, documentId: 'doc-9', page: null }
    const source = directorLoanSource(noted, 0, { edit: EDIT, pdf })
    expect(source.from[1]).toContain('Not printed on the FY2026 balance sheet')
    expect(source.link).toEqual(pdf)
    expect(source.edit).toEqual(EDIT)
  })
})
