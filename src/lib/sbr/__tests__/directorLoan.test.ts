import { describe, it, expect } from 'vitest'
import { DIRECTOR_LOAN_BASIS, directorLoanInput, directorLoanYears, type LoanPersonOf } from '../directorLoan'
import { loanLinePerson } from '@/lib/keyFigures/rulebook'
import type { LoanYear, MappedFigure, MappedLine, PredictionFinancials } from '@/lib/printed/mapping'

/** Net per person (the user, 30 Nov 2026): each person's Debit less their own Credit; never across people. Synthetic. */

const line = (label: string, value: number): MappedLine => ({ label, value, printed: value, source: null, rule: null })
const figure = (lines: MappedLine[]): MappedFigure => ({
  amount: Math.round(lines.reduce((s, l) => s + l.value, 0) * 100) / 100,
  source: 'Current period to 16 Nov 2026',
  asOf: '2026-11-16',
  lines,
})

const financials = (debit: MappedLine[] | null, credit: MappedLine[] | null): PredictionFinancials =>
  ({
    loanReceivable: debit === null ? null : figure(debit),
    loanPayable: credit === null ? null : figure(credit),
    notIdentified: {},
    balanceSheet: null,
  }) as unknown as PredictionFinancials

/** One director on record, Pat Example. */
const personOf: LoanPersonOf = (l) => loanLinePerson(l, { directors: ['Pat Example'], parties: ['Example Holdings Pty Ltd'], owners: ['Pat Example'] })

const year = (label: string, owedTo: number | null, owedBy: number | null, perPerson: number | null = null): LoanYear => ({ column: {} as LoanYear['column'], label, owedTo, owedBy, perPerson })

describe('director loan receivable amount: net per person', () => {
  it('is net by default', () => {
    expect(DIRECTOR_LOAN_BASIS).toBe('net')
  })

  it('a director’s own accounts offset each other: 130,167.87 less 40,667.15 = 89,500.72', () => {
    const loan = directorLoanInput(financials([line('Loan - Director', 130_167.87)], [line('Owner Pat Example Funds Introduced', 40_667.15)]), 'net', personOf)
    expect(loan).toMatchObject({ basis: 'net', amount: 89_500.72, net: 89_500.72, receivable: 130_167.87, payable: 40_667.15 })
    expect(loan.info).toBe('Per person (each person’s Debit less their own Credit): Pat Example $130,167.87 less $40,667.15 = $89,500.72.')
  })

  it('another party’s Credit never reduces what a director owes: the whole Debit', () => {
    const loan = directorLoanInput(
      financials([line('Loan - Director', 743_526.15)], [line('Example Holdings Pty Ltd - Loan', 64_383.85), line('Jo Other - Drawings', 244_296.28)]),
      'net',
      personOf,
    )
    expect(loan.amount).toBe(743_526.15)
    expect(loan.info).toBe(
      'Per person (each person’s Debit less their own Credit): Pat Example $743,526.15. Owed by the company, never offset against anyone else: Example Holdings Pty Ltd $64,383.85; Jo Other $244,296.28.',
    )
  })

  it('a line naming nobody is its own account: it never offsets anyone', () => {
    expect(directorLoanInput(financials([line('Loan - Director', 50_000)], [line('Loan', 20_000)]), 'net', personOf).amount).toBe(50_000)
  })

  it('a person the company owes more than they owe it counts $0; the others still add up', () => {
    const loan = directorLoanInput(
      financials([line('Loan - Director', 10_000), line('Sam Two - Drawings', 5_000)], [line('Owner Pat Example Funds Introduced', 25_000.5)]),
      'net',
      personOf,
    )
    expect(loan.amount).toBe(5_000)
    expect(loan.persons.find((p) => p.name === 'Pat Example')).toMatchObject({ debit: 10_000, credit: 25_000.5, net: -15_000.5 })
  })

  it('is the whole Debit when there is no Credit', () => {
    expect(directorLoanInput(financials([line('Loan - Director', 50_000)], null), 'net', personOf).amount).toBe(50_000)
  })

  it('still gives the gross Debit when asked for the gross basis', () => {
    expect(directorLoanInput(financials([line('Loan - Director', 743_526.15)], [line('Owner Pat Example Funds Introduced', 308_680.13)]), 'gross', personOf).amount).toBe(743_526.15)
  })

  it('year by year: each year is its net per person; gross shows the Debit alone', () => {
    const years = directorLoanYears([year('FY2024 balance sheet', 100_000, 30_000, 70_000), year('FY2026 balance sheet', 80_000, null, 80_000), year('FY2022 balance sheet', null, 5_000)])
    expect(years.map((y) => y.amount)).toEqual([70_000, 80_000, null])
    expect(directorLoanYears([year('FY2024 balance sheet', 100_000, 30_000, 70_000)], 'gross')[0].amount).toBe(100_000)
  })
})
