import type { PrintedComparison } from '@/lib/printed/compare'
import { formatPrinted } from '@/lib/printed/csv'
import { headlineCardsCsv, headlineCsv } from '@/lib/printed/headline'
import type { Meaning } from '@/lib/printed/meanings'
import type { FigureCell, FigureLine, KeyFigures } from './engine'
import { headlineRowsFrom } from './views'

/**
 * The consistency checks on a key-figures result (the user's root-cause plan, item 5). Pure. Run on
 * every result worked out (store.ts: after every upload and staff choice), in figures:check for every
 * verified client, and in printed:check. A check that fails holds the figures it covers: they show
 * "Being prepared" (never error wording), and the developer is alerted with ids and labels only.
 *
 *   prediction_debit  the prediction's director loan receivable = the comparison's latest Debit
 *   views_match       the cards = the table = the Excel exports (both CSVs) = the result
 *   asset_totals      current + non-current assets = total assets, each period, to the cent
 *   person_accounts   each person's account adds up to its own printed lines
 */

export type InvariantCheck = 'prediction_debit' | 'views_match' | 'asset_totals' | 'person_accounts'

export interface InvariantFailure {
  check: InvariantCheck
  /** The comparison column ("FY2025", "current"), when the check is per period. */
  period: string | null
  /** The figures it covers: held until the check passes. */
  figures: (Meaning | 'prediction')[]
  /** What differs, with figures and labels only (never a client name). */
  detail: string
}

export interface InvariantReport {
  checked: Record<InvariantCheck, number>
  failures: InvariantFailure[]
}

const cents = (v: number) => Math.round(v * 100)
const ASSETS: Meaning[] = ['total_current_assets', 'total_non_current_assets', 'total_assets']
const LOANS: Meaning[] = ['loan_receivable', 'loan_payable']

/** A minimal CSV reader for our own exports (quoted cells, doubled quotes). */
function csvRows(text: string): string[][] {
  return text.split(/\r?\n/).map((line) => {
    const cells: string[] = []
    let cell = ''
    let quoted = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (quoted && ch === '"' && line[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        quoted = !quoted
      } else if (ch === ',' && !quoted) {
        cells.push(cell)
        cell = ''
      } else {
        cell += ch
      }
    }
    cells.push(cell)
    return cells
  })
}

const shown = (cell: FigureCell | undefined) => (cell && cell.status !== 'being_prepared' && cell.value !== null ? formatPrinted(cell.value) : null)

export function checkInvariants(kf: KeyFigures, comparison?: PrintedComparison): InvariantReport {
  const failures: InvariantFailure[] = []
  const checked: InvariantReport['checked'] = { prediction_debit: 0, views_match: 0, asset_totals: 0, person_accounts: 0 }

  // 1. The prediction's director loan receivable is the comparison's latest Debit; on the net basis, net per person
  // (rulebook rule 5): the people's Debits and Credits add up to the comparison's Debit and Credit, and the prediction
  // is each person's Debit less their own Credit, the positive results added up (a side with no line is $0 there).
  const latest = kf.detail.financials.balanceSheet?.column.key ?? null
  const predicted = kf.prediction.directorLoanReceivable.value
  const page = latest ? kf.figures.loan_receivable?.cells[latest] : undefined
  const credit = latest ? kf.figures.loan_payable?.cells[latest] : undefined
  const net = kf.detail.directorLoan.basis === 'net'
  if (latest && predicted !== null && page && page.status !== 'being_prepared' && !(net && credit?.status === 'being_prepared')) {
    checked.prediction_debit++
    const debit = page.value ?? 0
    const persons = kf.detail.directorLoan.persons ?? []
    const sum = (f: (p: (typeof persons)[number]) => number) => Math.round(persons.reduce((s, p) => s + f(p), 0) * 100) / 100
    const expected = net ? sum((p) => Math.max(0, p.net)) : debit
    const covered = !net || (cents(sum((p) => p.debit)) === cents(debit) && cents(sum((p) => p.credit)) === cents(credit?.value ?? 0))
    if (cents(predicted) !== cents(expected) || !covered) {
      failures.push({
        check: 'prediction_debit',
        period: latest,
        figures: net ? ['prediction', 'loan_receivable', 'loan_payable'] : ['prediction', 'loan_receivable'],
        detail: net
          ? `prediction ${predicted} ≠ net per person ${expected}, or the people's Debit ${sum((p) => p.debit)} / Credit ${sum((p) => p.credit)} ≠ comparison Debit ${page.value ?? '—'} / Credit ${credit?.value ?? '—'} (${latest})`
          : `prediction ${predicted} ≠ comparison Debit ${page.value ?? '—'} (${latest})`,
      })
    }
  }

  // 2. Cards, table and both Excel exports show exactly the result's figures.
  const rows = headlineRowsFrom(kf, [], { status: 'none', cells: [] })
  const exports = comparison ? [csvRows(headlineCsv({ clientName: '', comparison, rows })), csvRows(headlineCardsCsv({ clientName: '', comparison, rows }))] : []
  for (const row of rows) {
    if (!row.meaning) continue
    const figure = kf.figures[row.meaning]
    kf.periods.forEach((p, i) => {
      checked.views_match++
      const want = shown(figure?.cells[p.key])
      const cell = row.cells[i]
      const inRow = cell?.kind === 'value' ? formatPrinted(cell.value) : null
      const inTable = exports[0]?.find((r) => r[0] === row.label)?.[i + 1]
      const cardStart = exports[1]?.findIndex((r) => r[0] === row.label.toUpperCase()) ?? -1
      const inCards = cardStart >= 0 ? exports[1][cardStart + 1 + i]?.[1] : undefined
      const bad = [
        inRow !== want ? `cards/table ${inRow ?? '—'}` : null,
        inTable !== undefined && (inTable || null) !== want && !(cell?.kind === 'held') ? `Excel table ${inTable || '—'}` : null,
        inCards !== undefined && (inCards || null) !== want && !(cell?.kind === 'held') ? `Excel cards ${inCards || '—'}` : null,
      ].filter(Boolean)
      if (bad.length) failures.push({ check: 'views_match', period: p.key, figures: [row.meaning!], detail: `${row.meaning} ${p.key}: result ${want ?? '—'}, ${bad.join(', ')}` })
    })
  }

  // 3. Current + non-current assets = total assets, each period where all three are shown.
  for (const p of kf.periods) {
    const [cur, non, total] = ASSETS.map((m) => kf.figures[m]?.cells[p.key])
    if (![cur, non, total].every((c) => c && c.value !== null && c.status !== 'being_prepared')) continue
    checked.asset_totals++
    // A whole-dollar statement rounds each printed total: $1 apart is its rounding, as its own totals allow (verify.ts).
    const whole = [cur, non, total].every((c) => Number.isInteger(c!.value))
    if (Math.abs(cents(cur!.value!) + cents(non!.value!) - cents(total!.value!)) > (whole ? 100 : 0)) {
      failures.push({ check: 'asset_totals', period: p.key, figures: ASSETS, detail: `current ${cur!.value} + non-current ${non!.value} ≠ total ${total!.value} (${p.key})` })
    }
  }

  // 4. Each person's account adds up to its own printed lines (netted within the person only).
  const personLines = (lines: FigureLine[]) => lines.filter((l) => l.parts && l.parts.length > 0)
  for (const m of LOANS) {
    for (const p of kf.periods) {
      for (const l of personLines(kf.figures[m]?.cells[p.key]?.lines ?? [])) {
        checked.person_accounts++
        const printed = l.parts!.reduce((s, x) => s + cents(x.printed), 0)
        const owed = l.parts!.reduce((s, x) => s + (x.side === 'credit' ? -cents(x.value) : cents(x.value)), 0)
        if (printed !== cents(l.printed) || Math.abs(owed) !== cents(l.value)) {
          failures.push({ check: 'person_accounts', period: p.key, figures: [m], detail: `${m} ${p.key} “${l.label}”: ${l.value} from ${l.parts!.map((x) => `“${x.label}” ${x.printed}`).join(' + ')}` })
        }
      }
    }
  }
  return { checked, failures }
}

/** Said beside a figure a check holds: neutral, never an error. */
export const BEING_CHECKED = 'Being prepared: the figures are checked against each other before they are shown.'

/** The result with every figure a failed check covers held ("Being prepared"); the prediction waits. Pure. */
export function holdFailures(kf: KeyFigures, failures: InvariantFailure[]): KeyFigures {
  if (failures.length === 0) return kf
  const held: KeyFigures = JSON.parse(JSON.stringify(kf))
  for (const f of failures) {
    for (const target of f.figures) {
      if (target === 'prediction') {
        held.prediction.directorLoanReceivable = { ...held.prediction.directorLoanReceivable, value: null, status: 'being_prepared', message: BEING_CHECKED, lines: [] }
        held.detail.directorLoan = { ...held.detail.directorLoan, notIdentified: { message: BEING_CHECKED, candidates: [] } }
        continue
      }
      const figure = held.figures[target]
      if (!figure) continue
      for (const key of f.period ? [f.period] : Object.keys(figure.cells)) {
        if (figure.cells[key]) figure.cells[key] = { value: null, status: 'being_prepared', lines: [], reasons: [BEING_CHECKED] }
      }
    }
  }
  return held
}
