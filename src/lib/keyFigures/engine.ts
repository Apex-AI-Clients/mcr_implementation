import type { CellSource, PrintedComparison } from '@/lib/printed/compare'
import { MEANING, MEANINGS, type Meaning } from '@/lib/printed/meanings'
import { balanceSheetLabel, loanHistory, loanSidesAt, mappingConfirmed, predictionFinancials, resolveMeaning, type DismissedLines, type LoanYear, type MappedLine, type MappingEntry, type PossibleLoanLine, type PredictionFinancials } from '@/lib/printed/mapping'
import type { RelatedNames } from '@/lib/printed/dictionary'
import type { PossibleLine } from '@/lib/printed/autoMapping'
import { AUTO_BY } from '@/lib/printed/autoMapping'
import { directorLoanInput, type DirectorLoanInput } from '@/lib/sbr/directorLoan'
import { comparisonProof } from '@/lib/printed/proof'
import { overdrawnBankNote, NEGATIVE_LIABILITY_NOTE } from '@/lib/printed/headline'
import { loanLinePerson, ownersOnRecord, type LoanSide, type SidedLoanLine } from './rulebook'

/**
 * THE key-figures engine (the user's root-cause plan, 28 Nov 2026; Stage 1): one result for every
 * key figure × period, and the prediction inputs from that same result, so no page, export or
 * prediction works a figure out on its own. Pure: the statements as printed, the choices (staff,
 * rules, AI) already applied by the mapping, and the names on file in; the result out.
 *
 * The rules are the rulebook's (rulebook.ts). Stage 3 moves every consumer onto this result and adds
 * the guard test; until then the comparison page and the prediction still call the same functions
 * this engine is built from (mapping.ts), so they cannot disagree with it.
 */

/** Bumped whenever the engine's output can change for the same inputs (the release diff shows each change). */
export const ENGINE_VERSION = 'key-figures-2026-11-30.3'

export type FigureStatus = 'chosen' | 'possible' | 'not_printed' | 'being_prepared' | 'none'

export interface FigureLine {
  label: string
  /** The amount as the figure counts it (loan accounts: owed to / by the company, positive). */
  value: number
  /** The amount exactly as printed, sign included. */
  printed: number
  /** File, page and the printed line. */
  source: CellSource | null
  /** Loan lines: the side its section and sign put it on. */
  side?: LoanSide
  /** Why it is read the way it is, generated from its section and sign. */
  hint: string | null
  /** A choice made for the other side: said here, never applied. */
  note?: string | null
  /** One person's account: their own printed lines, netted (never across people). */
  parts?: FigureLine[]
}

export interface FigureCell {
  value: number | null
  status: FigureStatus
  lines: FigureLine[]
  /** Said beside the figure ("Printed as a negative liability", the overdrawn bank account). */
  note?: string | null
  /** Being prepared: why. */
  reasons?: string[]
}

export interface FigureOrigin {
  by: 'rule' | 'ai' | 'staff'
  who: string | null
  when: string | null
  reason: string | null
}

export interface KeyFigure {
  meaning: Meaning
  label: string
  /** How the lines were chosen: by the rules, the AI or staff (who, when, why). */
  origin: FigureOrigin[]
  /** Comparison column key ("FY2025", "current") → the figure for that period. */
  cells: Record<string, FigureCell>
  /** Lines staff may add ("Possible line — use it?"), with generated hints. Never counted until chosen. */
  possible: PossibleLine[]
  /**
   * Lines listed, neutrally, as not counted (the user, 29 Nov 2026): loans naming an outside person or
   * company, lines the AI or staff left out. "Other loans on the balance sheet (not counted)": no button,
   * no colour, never blocking.
   */
  notCounted: PossibleLine[]
}

export interface PredictionInput {
  value: number | null
  status: FigureStatus
  /** The balance sheet it is read from: "FY2025 balance sheet", "Current period to 16 Nov 2026". */
  from: string | null
  lines: FigureLine[]
  /** Not identified: why (a value is never invented). */
  message: string | null
  /** Lines staff may add: they block the input only when it has no value at all. */
  possible: PossibleLoanLine[]
}

export interface KeyFigures {
  engineVersion: string
  /** Every key figure answered: lines chosen, or confirmed as not printed (readiness). */
  confirmed: boolean
  periods: { key: string; label: string; kind: 'annual' | 'current_period'; periodEnd: string; proof: 'proven' | 'printed_error' | 'held' }[]
  figures: Partial<Record<Meaning, KeyFigure>>
  prediction: {
    balanceSheet: string | null
    directorLoanReceivable: PredictionInput
    directorLoanPayable: PredictionInput
    atoDebt: PredictionInput
    creditCards: PredictionInput
    cashLoans: PredictionInput
    bankOverdraft: PredictionInput
    tradeSuppliers: PredictionInput
  }
  /**
   * The prediction page's and route's detail, from the same reading (Stage 3: they read it, never work
   * it out): the latest balance sheet's figures with their lines, the director loan input as the route
   * sends it, and the loan accounts for every balance sheet on file.
   */
  detail: { financials: PredictionFinancials; directorLoan: DirectorLoanInput; loanYears: LoanYear[] }
}

export interface EngineInput {
  comparison: PrintedComparison
  /** Staff choices and the rules' / AI's decisions, as applied (mappingStore.applyAutoMapping). */
  mapping: MappingEntry[]
  possible: Partial<Record<Meaning, PossibleLine[]>>
  names: RelatedNames
  dismissed?: DismissedLines
}

const LOAN_MEANINGS: Meaning[] = ['loan_receivable', 'loan_payable']

const line = (l: MappedLine): FigureLine => ({
  label: l.label.trim(),
  value: l.value,
  printed: l.printed,
  source: l.source,
  ...(l.side ? { side: l.side } : {}),
  hint: l.rule,
  ...(l.note ? { note: l.note } : {}),
  ...(l.parts ? { parts: l.parts.map(line) } : {}),
})

function origin(entries: MappingEntry[]): FigureOrigin[] {
  const seen = new Map<string, FigureOrigin>()
  for (const e of entries) {
    const by: FigureOrigin['by'] = e.confirmedBy !== AUTO_BY ? 'staff' : (e.autoRule ?? '').startsWith('Chosen by AI') ? 'ai' : 'rule'
    const o: FigureOrigin = { by, who: by === 'staff' ? e.confirmedBy : null, when: e.confirmedAt || null, reason: e.autoRule ?? e.updatedNote ?? null }
    seen.set(`${o.by}|${o.who}|${o.reason}`, o)
  }
  return [...seen.values()]
}

/**
 * One figure for every period, from the choices as they stand (or as staff are about to make them:
 * the "Confirm key figures" preview runs this same step). Pure.
 */
export function figureCells(
  comparison: PrintedComparison,
  mapping: MappingEntry[],
  meaning: Meaning,
  hasPossible = false,
  proofs: ReturnType<typeof comparisonProof> = comparisonProof(comparison),
): Record<string, FigureCell> {
  const resolved = resolveMeaning(comparison, mapping, meaning)
  const cells: Record<string, FigureCell> = {}
  comparison.columns.forEach((column, i) => {
    if (proofs[i]?.status === 'held') return void (cells[column.key] = { value: null, status: 'being_prepared', lines: [], reasons: proofs[i].reasons })
    if (LOAN_MEANINGS.includes(meaning)) {
      // Both loan sides from one reading (rulebook rules 1 and 2): each line on the side its section and
      // sign say, whichever side it was chosen for, a person's own lines netted; a side with no line has
      // no figure ("—", never $0). A line chosen for the other side counts here even when staff said
      // this side prints none of its own.
      const sides = loanSidesAt(comparison, mapping.filter((e) => LOAN_MEANINGS.includes(e.meaning)), i)
      const side = meaning === 'loan_receivable' ? sides.to : sides.by
      if (side && side.lines.length > 0) return void (cells[column.key] = { value: side.amount, status: 'chosen', lines: side.lines.map(line) })
      if (resolved.status === 'none') return void (cells[column.key] = { value: null, status: 'not_printed', lines: [] })
      return void (cells[column.key] = { value: null, status: hasPossible ? 'possible' : 'none', lines: [] })
    }
    if (resolved.status === 'none') return void (cells[column.key] = { value: null, status: 'not_printed', lines: [] })
    const year = resolved.years[i]
    if (resolved.status !== 'mapped' || !year || year.value === null) return void (cells[column.key] = { value: null, status: hasPossible ? 'possible' : 'none', lines: [] })
    const note =
      meaning === 'total_current_assets'
        ? overdrawnBankNote(comparison, i)
        : meaning === 'income_tax_payable' && year.lines.some((l) => l.printed < 0)
          ? NEGATIVE_LIABILITY_NOTE
          : null
    cells[column.key] = { value: year.value, status: 'chosen', lines: year.lines.map(line), ...(note ? { note } : {}) }
  })
  return cells
}

/**
 * A choice staff are about to make, previewed by the engine itself: the figure per period if the
 * meaning's lines were `rowKeys` (the other choices as they stand). Null where it has no figure.
 */
export function previewFigure(comparison: PrintedComparison, mapping: MappingEntry[], meaning: Meaning, rowKeys: string[]): (number | null)[] {
  const proposed: MappingEntry[] = [
    ...mapping.filter((e) => e.meaning !== meaning),
    ...rowKeys.map((rowKey) => ({ meaning, rowKey, label: null, nonePrinted: false, confirmedBy: 'preview', confirmedAt: '' })),
  ]
  const cells = figureCells(comparison, proposed, meaning)
  return comparison.columns.map((c) => cells[c.key]?.value ?? null)
}

export function resolveKeyFigures({ comparison, mapping, possible, names, dismissed = new Set() }: EngineInput): KeyFigures {
  const proofs = comparisonProof(comparison)
  const periods = comparison.columns.map((c, i) => ({
    key: c.key,
    label: c.kind === 'annual' ? `FY${c.financialYear}` : balanceSheetLabel(c),
    kind: c.kind,
    periodEnd: c.periodEnd,
    proof: proofs[i]?.status ?? 'proven',
  }))

  const figures: KeyFigures['figures'] = {}
  // Every meaning: the SBR key figures and the CVL forms' balance sheet lines.
  for (const { key: meaning } of MEANINGS) {
    const lines = possible[meaning] ?? []
    // A line staff said is not a loan account (migration 0062) is listed as not counted, never offered again.
    const outOf = (p: PossibleLine) => p.notCounted || dismissed.has(`${meaning}|${p.rowKey}`)
    const offered = lines.filter((p) => !outOf(p))
    const notCounted = lines.filter(outOf).map((p) => (p.notCounted ? p : { ...p, notCounted: true as const, why: 'Staff said it is not a loan account.' }))
    const cells = figureCells(comparison, mapping, meaning, offered.length > 0, proofs)
    figures[meaning] = { meaning, label: MEANING[meaning].label, origin: origin(mapping.filter((e) => e.meaning === meaning)), cells, possible: offered, notCounted }
  }

  // The prediction's inputs: the latest balance sheet's figures, from the same reading as the periods above.
  const f = predictionFinancials(comparison, mapping, names, dismissed)
  // Whose account each loan line is, for the director loan net per person (rulebook rule 5, the user, 30 Nov 2026).
  const balanceSheetLabels = comparison.tables.filter((t) => t.kind === 'balance_sheet').flatMap((t) => t.rows.map((r) => r.label))
  const people = { directors: names.directors ?? [], parties: names.parties ?? [], owners: ownersOnRecord(names.directors ?? [], balanceSheetLabels) }
  const personOf = (l: SidedLoanLine) => loanLinePerson(l, people)
  const loan = directorLoanInput(f, undefined, personOf)
  const from = f.balanceSheet?.label ?? null
  const input = (figure: { amount: number; lines: MappedLine[] } | null, message: string | null = null, offered: PossibleLoanLine[] = []): PredictionInput => ({
    value: figure ? figure.amount : null,
    status: figure ? 'chosen' : offered.length ? 'possible' : 'none',
    from,
    lines: (figure?.lines ?? []).map(line),
    message,
    possible: offered,
  })
  const receivable: PredictionInput = loan.notIdentified
    ? { value: null, status: loan.notIdentified.possible?.length ? 'possible' : 'none', from, lines: [], message: loan.notIdentified.message, possible: loan.notIdentified.possible ?? [] }
    : { value: loan.amount, status: 'chosen', from, lines: loan.receivableLines.map(line), message: loan.note ?? null, possible: loan.possible?.lines ?? [] }
  return {
    engineVersion: ENGINE_VERSION,
    confirmed: mappingConfirmed(mapping),
    periods,
    figures,
    prediction: {
      balanceSheet: from,
      directorLoanReceivable: receivable,
      directorLoanPayable: input(f.loanPayable),
      atoDebt: input(f.atoDebt, f.notIdentified.atoDebt?.message ?? null),
      creditCards: input(f.creditCards),
      cashLoans: input(f.cashLoans),
      bankOverdraft: input(f.bankOverdraft),
      tradeSuppliers: input(f.tradeSuppliers),
    },
    detail: { financials: f, directorLoan: loan, loanYears: loanHistory(comparison, mapping, personOf) },
  }
}
