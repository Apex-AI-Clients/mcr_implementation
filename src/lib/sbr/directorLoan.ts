import type { LoanYear, MappedLine, NotIdentified, PredictionFinancials } from '@/lib/printed/mapping'
import { loanLinePerson, netPerPerson, type PersonLoan, type SidedLoanLine } from '@/lib/keyFigures/rulebook'

/**
 * The SBR prediction's "Director loan receivable amount", from the loan
 * account lines staff confirmed on the latest balance sheet (printed/mapping.ts).
 * Pure; shared by the prediction page and the predict route.
 *
 *   gross  the lines owed TO the company only
 *   net    net per person (never below $0): the default
 *
 * Net is the decision (Gabby, call of 29 Nov 2026: "debit less the credit"), PER PERSON (the user,
 * 30 Nov 2026): each person's Debit less that same person's Credit, the positive results added up;
 * never one person's or entity's balance against another's (rulebook rule 5, netPerPerson). ONE
 * setting, here.
 */
export type DirectorLoanBasis = 'gross' | 'net'

export const DIRECTOR_LOAN_BASIS: DirectorLoanBasis = 'net'

export interface DirectorLoanInput {
  /** Not identified: the input shows why, and Predict asks for the line. Never a silent $0. */
  notIdentified: NotIdentified | null
  /** What the prediction uses, on the basis below. */
  amount: number
  basis: DirectorLoanBasis
  /** Owed to the company (gross). */
  receivable: number
  /** Owed by the company. */
  payable: number
  /** Net per person: each person's Debit less their own Credit, the positive results added up (never below $0). */
  net: number
  /** Each person's account: Debit, Credit and net (rulebook netPerPerson). */
  persons: PersonLoan[]
  receivableLines: MappedLine[]
  payableLines: MappedLine[]
  /** "FY2027 balance sheet" or "current period at 15 Oct 2026". */
  source: string | null
  asOf: string | null
  /** "Per person (each person's Debit less their own Credit): Michael Gray $130,167.87 less $40,667.15 = $89,500.72." */
  info: string | null
  /** Why it is $0 when no line says so ("Not printed on the FY2026 balance sheet; printed in the FY2025 balance sheet as $100."). */
  note?: string | null
  /** Beside a figure from chosen lines: lines that may also be owed to the company ("Use it?"), never a blocker. */
  possible?: { lines: NonNullable<NotIdentified['possible']>; confirmedRowKeys: string[] }
}

const cents = (n: number) => `$${Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Whose account a line is (rulebook loanLinePerson); without names, only a person's own account lines are told apart. */
export type LoanPersonOf = (line: SidedLoanLine) => string | null
const byLabelOnly: LoanPersonOf = (line) => loanLinePerson(line, {})

/** The ⓘ's calculation: who owes what, and the Credits that are never offset against anyone else. */
export function perPersonText(persons: PersonLoan[], amount: number): string {
  const name = (p: PersonLoan) => p.name ?? `“${p.debitLines[0] ?? p.creditLines[0]}”`
  const counted = persons
    .filter((p) => p.net > 0)
    .map((p) => (p.credit > 0 ? `${name(p)} ${cents(p.debit)} less ${cents(p.credit)} = ${cents(p.net)}` : `${name(p)} ${cents(p.debit)}`))
  const owedBy = persons
    .filter((p) => p.net < 0)
    .map((p) => (p.debit > 0 ? `${name(p)} ${cents(p.credit)} less ${cents(p.debit)} = ${cents(p.net)}` : `${name(p)} ${cents(p.credit)}`))
  const head = `Per person (each person’s Debit less their own Credit): ${counted.length ? counted.join('; ') : 'nobody owes the company'}${counted.length > 1 ? `; total ${cents(amount)}` : ''}.`
  return owedBy.length ? `${head} Owed by the company, never offset against anyone else: ${owedBy.join('; ')}.` : head
}

export function directorLoanInput(f: PredictionFinancials, basis: DirectorLoanBasis = DIRECTOR_LOAN_BASIS, personOf: LoanPersonOf = byLabelOnly): DirectorLoanInput {
  const receivable = Math.max(0, f.loanReceivable?.amount ?? 0)
  const payable = Math.max(0, f.loanPayable?.amount ?? 0)
  const receivableLines = f.loanReceivable?.lines ?? []
  const payableLines = f.loanPayable?.lines ?? []
  const { amount: net, persons } = netPerPerson(receivableLines, payableLines, personOf)
  return {
    notIdentified: f.notIdentified.loanReceivable ?? null,
    amount: basis === 'net' ? net : receivable,
    basis,
    receivable,
    payable,
    net,
    persons,
    receivableLines,
    payableLines,
    source: f.loanReceivable?.source ?? f.balanceSheet?.label ?? null,
    asOf: f.loanReceivable?.asOf ?? f.balanceSheet?.column.periodEnd ?? null,
    info: f.loanReceivable && payableLines.length > 0 ? perPersonText(persons, net) : null,
    // Only when there is one: the input is otherwise exactly as before (figures:proof).
    ...(f.loanReceivable?.note ? { note: f.loanReceivable.note } : {}),
    ...(f.possibleLoanLines?.lines.length && f.loanReceivable ? { possible: f.possibleLoanLines } : {}),
  }
}

/** One balance sheet's loan figure on the prediction's basis, for the year-by-year row beside the input. Null: not identified that year. */
export interface DirectorLoanYear {
  /** "FY2025 balance sheet", "Current period to 30 Oct 2026". */
  label: string
  amount: number | null
}

/**
 * Each year's figure by the same rule as the input (gross: Debit; net: per person, loanHistory's
 * perPerson). Context only: the prediction uses the latest.
 */
export function directorLoanYears(years: LoanYear[], basis: DirectorLoanBasis = DIRECTOR_LOAN_BASIS): DirectorLoanYear[] {
  return years.map((y) => {
    if (y.owedTo === null) return { label: y.label, amount: null }
    const receivable = Math.max(0, y.owedTo)
    if (basis === 'gross') return { label: y.label, amount: receivable }
    // As the input: each person's Debit less their own Credit (loanHistory, rulebook netPerPerson).
    return { label: y.label, amount: y.perPerson ?? receivable }
  })
}
