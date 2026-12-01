import type { ComparisonRow } from '@/lib/printed/compare'

/**
 * THE rulebook for key figures (the user's root-cause plan, 28 Nov 2026): every rule that decides
 * which side a printed line is on, whose account it is, and what is never chosen automatically, in
 * one place, with the hint texts GENERATED from the line's real section and sign. Pure; imports
 * nothing from the modules that apply it (dictionary.ts, mapping.ts, autoMapping.ts, engine.ts).
 *
 *   1. SIDE, by section and sign (Gabby, 24 Nov 2026; the user, 26 Nov 2026):
 *        assets, positive               → Director loan account (Debit): owed TO the company
 *        liabilities or equity, positive → Loan account director (Credit): owed BY the company
 *        a negative amount flips the side
 *   2. ONE ACCOUNT PER PERSON (Gabby, 25 Nov 2026): a name printed with two or more of its own
 *      account lines ("Matthew Trow - Drawings", "- Share of Profit", "- Capital Introduced") is one
 *      account: netted within the person, never across people.
 *   3. NAMES, matched by name and not by the exact label: the client, the trust, the trustee or
 *      related company, the directors, the SHAREHOLDERS the balance sheet names ("Paid Up Share
 *      Capital - <name>"), the beneficiaries: their loan lines count automatically, on the side their
 *      section and sign say. A loan naming anyone else (an outside person or company) is never a
 *      possible line: it is listed, neutrally, as not counted (the user, 29 Nov 2026).
 *   4. NEVER AUTOMATIC: lines naming nobody ("Loan", "Other Loan", "Drawings") and loan look-alikes are
 *      decided by the AI (asked twice); a suspense account is never counted. "Owner A" lines ("Owner A
 *      Drawings", "Owner A Funds Introduced") count as the client's own account only when the client is
 *      the sole director/owner on record (ownersOnRecord); otherwise they are never counted and never
 *      sent to the AI: listed as not counted, which staff can still change (the user, 29 Nov 2026).
 *   5. NET PER PERSON (the user, 30 Nov 2026): the director loan owed to the company is each person's
 *      Debit less that same person's Credit, the positive results added up; never one person's or
 *      entity's balance against another's (netPerPerson).
 */

export type LoanSide = 'debit' | 'credit'

export const SIDE_LABEL: Record<LoanSide, string> = {
  debit: 'Director loan account (Debit)',
  credit: 'Loan account director (Credit)',
}

/** Equity sections, read like liabilities (Gabby, 24 Nov 2026). Never an asset section. */
const EQUITY_SECTION = /\bequity\b|\bcapital\b|\bowners?'?s?'? funds\b|\bshareholders?'?s?'? funds\b|\bmembers?'? funds\b|\btrust funds\b|\bproprietorship\b|\breserves\b/i

/** The balance sheet's credit side: liabilities, or equity; never an asset section. */
export function onCreditSide(row: Pick<ComparisonRow, 'path'>): boolean {
  const path = row.path.join(' › ')
  if (/liabilit/i.test(path)) return true
  return EQUITY_SECTION.test(path) && !/\basset/i.test(path)
}

/** The section a line is printed under, as printed ("Current Liabilities", "Equity"). */
export function sectionOf(row: Pick<ComparisonRow, 'path'>): string {
  return row.path.filter((p) => p.trim() !== '').at(-1)?.trim() || (onCreditSide(row) ? 'Liabilities' : 'Assets')
}

/** Rule 1: the side a printed amount is on. Zero is read as printed under its section. */
export function sideOf(row: Pick<ComparisonRow, 'path'>, printed: number): LoanSide {
  const credit = onCreditSide(row)
  if (printed < 0) return credit ? 'debit' : 'credit'
  return credit ? 'credit' : 'debit'
}

/** How a printed amount is described: "a negative amount under Current Liabilities". */
export function printedAs(row: Pick<ComparisonRow, 'path'>, printed: number): string {
  return `${printed < 0 ? 'a negative amount' : 'a positive amount'} under ${sectionOf(row)}`
}

/**
 * The hint for a loan line, generated from its real section and sign: "Printed as a negative amount
 * under Current Liabilities: owed to the company (Director loan account, Debit)." Never hard-coded.
 */
export function sideHint(row: Pick<ComparisonRow, 'path'>, printed: number): string {
  const side = sideOf(row, printed)
  return `Printed as ${printedAs(row, printed)}: ${side === 'debit' ? 'owed to the company (Director loan account, Debit)' : 'owed by the company (Loan account director, Credit)'}.`
}

/** A stored choice on the other side from the one its section and sign say: said beside it, never applied. */
export function chosenOnOtherSideNote(chosenAs: LoanSide, row: Pick<ComparisonRow, 'path'>, printed: number): string | null {
  const side = sideOf(row, printed)
  if (side === chosenAs) return null
  return `Chosen as ${SIDE_LABEL[chosenAs]}; printed as ${printedAs(row, printed)}, so it counts on ${SIDE_LABEL[side]}.`
}

// ─── Rule 3: names ────────────────────────────────────────────────────────────

/**
 * A line naming a director on file (old reader labels.ts classifyLoan): a one-word name needs that
 * word in the label, a longer name two of its words.
 */
export function namesDirector(label: string, directors: readonly string[]): boolean {
  const words = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(loans?|less|to|from|account|a c|payable|receivable|owing|the)\b/g, ' ')
      .split(' ')
      .filter((t) => t.length >= 2)
  const tokens = words(label)
  return directors.some((director) => {
    const name = words(director)
    if (name.length === 0) return false
    const shared = name.filter((t) => tokens.includes(t)).length
    return name.length === 1 ? shared === 1 : shared >= 2
  })
}

/** Words a company or trust name shares with any other: never enough to name one. */
const GENERIC_NAME_WORDS = /\b(pty|ltd|limited|the|and|trust|trustee|family|for|as|atf|co|company|corporation|corp|inc|holdings|group|services)\b/g

/**
 * A line naming the client, the trust or the trustee company: a one-word name (once "Pty Ltd",
 * "Family Trust"… are left out) needs that word, a longer name two of its words. "Doyle Family
 * Trust" is named by "Doyle"; "Example Earthworks & Haulage Pty Ltd" by "Example Earthworks".
 */
export function namesParty(label: string, parties: readonly string[]): boolean {
  const words = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(GENERIC_NAME_WORDS, ' ')
      .replace(/\b(loans?|less|to|from|account|a c|payable|receivable|owing|funds|loaned|lent)\b/g, ' ')
      .split(' ')
      .filter((t) => t.length >= 3)
  const tokens = words(label)
  return parties.some((party) => {
    const name = [...new Set(words(party))]
    if (name.length === 0) return false
    const shared = name.filter((t) => tokens.includes(t)).length
    return name.length === 1 ? shared === 1 : shared >= 2
  })
}

// ─── Rule 2: one account per person ───────────────────────────────────────────

/** A person's (or company's) own account lines, as Xero prints a trust's or partnership's beneficiary accounts. */
const PERSON_ACCOUNT =
  /^(.+?)\s+[-–]\s+(drawings?|share of (?:profits?|loss(?:es)?|profit\s*\/\s*loss)|capital introduced|funds introduced|loans?(?: account)?|current account|distributions?(?: payable)?|beneficiary account)$/i

/** "Matthew Trow - Drawings" → { name: "Matthew Trow", kind: "Drawings" }; null for any other line. */
export function personAccount(label: string): { name: string; kind: string } | null {
  const m = PERSON_ACCOUNT.exec(label.trim())
  if (!m) return null
  const name = m[1].trim()
  // "Loan - Drawings", "Total - Drawings": not a name.
  if (!/[a-z]{2,}/i.test(name) || /^(loans?|total|less|owner|director|directors|shareholders?)$/i.test(name)) return null
  return { name, kind: m[2].trim() }
}

export const personKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

// ─── Rule 4: never chosen automatically ───────────────────────────────────────

/** A loan with no lender, vehicle or person named: "Loan", "Loans", "Loan 2019", "Loan - 2023", "Other Loan". */
export const UNNAMED_LOAN = /^(other\s+)?loans?(\s*[-–]?\s*(19|20)\d{2})?$/i
/** Drawings naming nobody: "Owner A Drawings", "Drawings". */
const DRAWINGS = /\bdrawings?\b/i
/** A suspense or clearing account: whatever it holds is not yet anybody's loan. */
export const SUSPENSE = /\bsuspense\b/i

/**
 * "Owner A" lines, Xero's owner account ("Owner A Drawings", "Owner A Funds Introduced"): the client's
 * own account ONLY when the client is the sole director/owner on record; with several directors,
 * owners or partners (or none on record) they are possible lines (the user, 29 Nov 2026).
 */
export const OWNER_A_LINE = /^owner\s+[a-z]\s+(drawings?|funds\s+introduced|capital\s+introduced)$/i
/** "Owner B …": a second owner account, so more than one owner. */
const OTHER_OWNER_LINE = /^owner\s+([b-z])\s+/i
/** "Paid up Share Capital - Jane Example", "Ordinary Shares - Jane Example": a shareholder the statements name. */
const SHARES_NAMED = /\b(share capital|shares?)\b[^-–]*[-–]\s*(.+)$/i
/** "Profit Distribution - Jane Example", "Beneficiary - Jane Example". */
const BENEFICIARY_NAMED = /\b(distributions?|beneficiar(y|ies)'?s?'?(\s+accounts?)?)\s*[-–:]\s*(.+)$/i

/** The shareholders the balance sheet names ("Paid Up Share Capital - Tania Sultana"): related parties (rule 3). */
export function shareholderNames(balanceSheetLabels: readonly string[]): string[] {
  const names = new Map<string, string>()
  for (const label of balanceSheetLabels) {
    const s = SHARES_NAMED.exec(label.trim())
    if (s && /[a-z]{2,}/i.test(s[2])) names.set(personKey(s[2]), s[2].trim())
  }
  return [...names.values()]
}

/**
 * The owners on record (rule 4's "sole owner"): the directors on file, and everyone the balance sheet
 * itself names as an owner: a shareholder ("Share Capital - <name>"), a person with their own account
 * lines ("<name> - Drawings"), a beneficiary, or a second owner account ("Owner B …"). By name, once each.
 */
export function ownersOnRecord(directors: readonly string[], balanceSheetLabels: readonly string[]): string[] {
  const owners = new Map<string, string>()
  const add = (name: string) => {
    const n = name.trim()
    if (/[a-z]{2,}/i.test(n)) owners.set(personKey(n), n)
  }
  directors.forEach(add)
  for (const label of balanceSheetLabels) {
    const t = label.trim()
    const p = personAccount(t)
    if (p) add(p.name)
    const s = SHARES_NAMED.exec(t)
    if (s) add(s[2])
    const b = BENEFICIARY_NAMED.exec(t)
    if (b) add(b[4])
    const o = OTHER_OWNER_LINE.exec(t)
    if (o && o[1].toLowerCase() !== 'a') add(`Owner ${o[1].toUpperCase()}`)
  }
  // Two directors' names that are the same person ("Pat Example" and "Example Pat") are not two owners.
  return [...owners.values()].filter((n, i, all) => !all.slice(0, i).some((m) => namesDirector(n, [m])))
}

/**
 * Why a line is never chosen automatically for a director loan account (staff decide), or null.
 * `named` says whether the line names the client, a director or another related party; `owners` are
 * the owners on record (ownersOnRecord), for the "Owner A" lines.
 */
export function neverAutomatic(label: string, named: boolean, owners: readonly string[] = []): string | null {
  const t = label.trim()
  if (SUSPENSE.test(t)) return 'A suspense account: what it holds is not yet anybody’s loan.'
  if (UNNAMED_LOAN.test(t)) return 'A loan naming nobody: no lender, person or vehicle is printed with it.'
  if (OWNER_A_LINE.test(t)) {
    if (owners.length === 1) return null
    // Never counted and never sent to the AI (the user, 29 Nov 2026): listed as not counted; staff can still use it via "change".
    return owners.length === 0
      ? 'Not counted: no owner on record, so it’s unclear whose account it is.'
      : 'Not counted: several owners on record, so it’s unclear whose account it is.'
  }
  if (DRAWINGS.test(t) && !personAccount(t) && !named) return 'Drawings naming nobody (money taken out by an owner).'
  return null
}

// ─── Rule 5: the director loan, net per person ────────────────────────────────

/** A loan account line on its side (value positive as the side counts it), with the person's own lines it adds up. */
export interface SidedLoanLine {
  label: string
  value: number
  parts?: readonly { label: string }[]
}

/** One person's (or entity's) loan account: what they owe the company less what it owes them. */
export interface PersonLoan {
  /** Null: a line naming nobody, its own account (it never offsets another line). */
  name: string | null
  /** Owed TO the company (the Debit lines). */
  debit: number
  /** Owed BY the company (the Credit lines). */
  credit: number
  /** Debit less credit: positive owed to the company, negative owed by it. */
  net: number
  debitLines: string[]
  creditLines: string[]
}

/** "Loan - Director", "Director's Loan": the director's own line, naming no one. */
const DIRECTOR_ROLE_LINE = /\bdirectors?\b/i
/** "Shareholder Loan", "Owner's Funds": an owner's own line, naming no one. */
const OWNER_ROLE_LINE = /\b(shareholders?|owners?|proprietors?)\b/i

/**
 * Whose loan account a line is: a person's own account lines (rule 2), else a director, then any
 * other related party the line names (rule 3), else, for a line naming only the role ("Loan -
 * Director", "Owner A Drawings"), the sole director or owner on record. Null: nobody can be told.
 */
export function loanLinePerson(
  line: Pick<SidedLoanLine, 'label' | 'parts'>,
  { directors = [], parties = [], owners = [] }: { directors?: readonly string[]; parties?: readonly string[]; owners?: readonly string[] },
): string | null {
  const own = personAccount(line.parts?.[0]?.label ?? line.label)
  // A person's own account: the director's name when it is a director's ("Michael" for "Michael Gray").
  if (own) return directors.find((d) => namesDirector(own.name, [d])) ?? own.name
  const label = line.label.trim()
  const director = directors.find((d) => namesDirector(label, [d]))
  if (director) return director
  const party = parties.find((p) => namesParty(label, [p]))
  if (party) return directors.find((d) => namesDirector(party, [d])) ?? party
  if (DIRECTOR_ROLE_LINE.test(label) && directors.length === 1) return directors[0]
  if ((OWNER_A_LINE.test(label) || OWNER_ROLE_LINE.test(label)) && owners.length === 1) return owners[0]
  // The name printed last: "Drawings - Keith", "Loan - Keith" (never "Loan - 2025" or "Loan - Director").
  const named = NAME_LAST.exec(label)
  if (named && /[a-z]{2,}/i.test(named[2]) && !DIRECTOR_ROLE_LINE.test(named[2]) && !OWNER_ROLE_LINE.test(named[2]) && !/\b(19|20)\d{2}\b/.test(named[2])) return named[2].trim()
  return null
}

/**
 * An account line with the name printed last: "Drawings - Keith", "Loan - Keith Example", "Share of Profit - Jo
 * Example". The same kinds as a person's own account lines (PERSON_ACCOUNT), so a beneficiary's share of profit offsets
 * their own drawings (1 Dec 2026: a trust's "Share of Profit - <name>" was nobody's, so it never offset that person's
 * "Drawings - <name>").
 */
const NAME_LAST =
  /^(drawings?|loans?(?: account)?|funds introduced|capital introduced|current account|share of (?:profits?|loss(?:es)?|profit\s*\/\s*loss)|distributions?(?: payable)?|beneficiary account)\s+[-–]\s+(.+)$/i

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * The director loan owed to the company, NET PER PERSON (the user, 30 Nov 2026): each person's Debit
 * less that same person's Credit; the positive results added up. One person's or entity's balance is
 * never netted against another's: a director's own accounts offset each other (Debit $130,167.87 less
 * Credit $40,667.15 = $89,500.72), another party's Credit never reduces what a director owes. A line
 * naming nobody is its own account. Pure.
 */
export function netPerPerson(
  debit: readonly SidedLoanLine[],
  credit: readonly SidedLoanLine[],
  who: (line: SidedLoanLine) => string | null,
): { amount: number; persons: PersonLoan[] } {
  const persons = new Map<string, PersonLoan>()
  let unnamed = 0
  const add = (line: SidedLoanLine, side: 'debit' | 'credit') => {
    const name = who(line)
    const key = name ? personKey(name) : `#${unnamed++}`
    const p = persons.get(key) ?? { name, debit: 0, credit: 0, net: 0, debitLines: [], creditLines: [] }
    p[side] = round2(p[side] + Math.max(0, line.value))
    ;(side === 'debit' ? p.debitLines : p.creditLines).push(line.label.trim())
    persons.set(key, p)
  }
  debit.forEach((l) => add(l, 'debit'))
  credit.forEach((l) => add(l, 'credit'))
  const list = [...persons.values()].map((p) => ({ ...p, net: round2(p.debit - p.credit) }))
  return { amount: round2(list.reduce((s, p) => s + Math.max(0, p.net), 0)), persons: list }
}
