import { describe, it, expect } from 'vitest'
import { DIRECTOR_LOAN_BASIS, directorLoanInput, directorLoanYears } from '../directorLoan'
import type { LoanYear, MappedFigure, PredictionFinancials } from '@/lib/printed/mapping'

const figure = (amount: number, label: string): MappedFigure => ({
  amount,
  source: 'Current period to 16 Nov 2026',
  asOf: '2026-11-16',
  lines: [{ label, value: amount, printed: amount, source: null, rule: null } as MappedFigure['lines'][number]],
})

const financials = (debit: number | null, credit: number | null): PredictionFinancials =>
  ({
    loanReceivable: debit === null ? null : figure(debit, 'Loan - Director'),
    loanPayable: credit === null ? null : figure(credit, 'Loan account director'),
    notIdentified: {},
    balanceSheet: null,
  }) as unknown as PredictionFinancials

const year = (label: string, owedTo: number | null, owedBy: number | null): LoanYear => ({ column: {} as LoanYear['column'], label, owedTo, owedBy })

describe('director loan receivable amount: Debit less Credit', () => {
  it('is net by default', () => {
    expect(DIRECTOR_LOAN_BASIS).toBe('net')
  })

  it('is the Debit less the Credit', () => {
    const loan = directorLoanInput(financials(120_000, 40_000))
    expect(loan).toMatchObject({ basis: 'net', amount: 80_000, receivable: 120_000, payable: 40_000, net: 80_000 })
  })

  it('works the production example: 743,526.15 less 308,680.13 = 434,846.02', () => {
    const loan = directorLoanInput(financials(743_526.15, 308_680.13))
    expect(loan.amount).toBe(434_846.02)
    expect(loan.net).toBe(434_846.02)
    expect(loan.info).toBe('Debit $743,526.15 less credit $308,680.13 = $434,846.02')
  })

  it('is the whole Debit when there is no Credit', () => {
    const loan = directorLoanInput(financials(50_000, 0))
    expect(loan.amount).toBe(50_000)
    expect(directorLoanInput(financials(50_000, null)).amount).toBe(50_000)
  })

  it('is never below $0 when the Credit is more than the Debit', () => {
    const loan = directorLoanInput(financials(10_000, 25_000.5))
    expect(loan.amount).toBe(0)
    expect(loan.net).toBe(-15_000.5)
    expect(loan.info).toBe('Debit $10,000.00 less credit $25,000.50 = -$15,000.50, used as $0')
  })

  it('still gives the gross Debit when asked for the gross basis', () => {
    expect(directorLoanInput(financials(743_526.15, 308_680.13), 'gross').amount).toBe(743_526.15)
  })

  it('year by year: each year is its Debit less its Credit, never below $0', () => {
    const years = directorLoanYears([
      year('FY2024 balance sheet', 100_000, 30_000),
      year('FY2025 balance sheet', 10_000, 25_000),
      year('FY2026 balance sheet', 80_000, null),
      year('Current period to 16 Nov 2026', 743_526.15, 308_680.13),
      year('FY2022 balance sheet', null, 5_000),
    ])
    expect(years.map((y) => y.amount)).toEqual([70_000, 0, 80_000, 434_846.02, null])
  })

  it('year by year: gross shows the Debit alone', () => {
    expect(directorLoanYears([year('FY2024 balance sheet', 100_000, 30_000)], 'gross')[0].amount).toBe(100_000)
  })
})
