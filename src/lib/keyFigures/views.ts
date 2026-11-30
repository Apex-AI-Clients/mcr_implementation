import type { Meaning } from '@/lib/printed/meanings'
import type { MappedLine, MappingEntry } from '@/lib/printed/mapping'
import { HEADLINE_ROWS, type HeadlineCell, type HeadlineRow, type IcaHeadline } from '@/lib/printed/headline'
import type { PossibleLine } from '@/lib/printed/autoMapping'
import type { FigureLine, KeyFigures } from './engine'

/**
 * The key-figures result (engine.ts) as each page shows it. Pure. Every figure, line, note and status
 * comes from the result: nothing here reads a printed line or works a figure out (Stage 3, the
 * user's root-cause plan, 28 Nov 2026). The choices staff can change (mapping) are passed beside it
 * for the "Change" controls only.
 */

/** A figure's line as the ⓘ panels read it (sources.ts printedLinesSource). */
export function mappedLine(l: FigureLine): MappedLine {
  return {
    label: l.label,
    value: l.value,
    printed: l.printed,
    source: l.source,
    rule: l.hint,
    ...(l.side ? { side: l.side } : {}),
    ...(l.note ? { note: l.note } : {}),
    ...(l.parts ? { parts: l.parts.map(mappedLine) } : {}),
  }
}

/** The comparison page's headline rows (cards, table, Excel), from the result. */
export function headlineRowsFrom(kf: KeyFigures, mapping: MappingEntry[], ica: IcaHeadline): HeadlineRow[] {
  return HEADLINE_ROWS.map((row): HeadlineRow => {
    if (row.kind === 'ica') {
      const cells = kf.periods.map((_, i): HeadlineCell => {
        if (ica.status === 'none') return { kind: 'blank', why: 'No ATO account on file' }
        if (ica.status === 'held') return { kind: 'held', reasons: ['The ATO account is not verified against its own balance yet'] }
        const c = ica.cells[i]
        return c && 'cell' in c ? { kind: 'ica', cell: c.cell } : { kind: 'blank', why: c?.none ?? null }
      })
      return { key: 'ica', label: row.label, meaning: null, status: null, notPrinted: false, entries: [], cells }
    }
    const figure = kf.figures[row.meaning]
    const entries = mapping.filter((e) => e.meaning === row.meaning)
    // The two loan sides are one reading (rulebook rule 1): lines chosen for either side answer both rows.
    const loanRow = row.meaning === 'loan_receivable' || row.meaning === 'loan_payable'
    const answered = loanRow ? mapping.some((e) => e.meaning === 'loan_receivable' || e.meaning === 'loan_payable') : entries.length > 0
    const cells = kf.periods.map((p): HeadlineCell => {
      const cell = figure?.cells[p.key]
      if (!cell) return { kind: 'blank', why: null }
      if (cell.status === 'being_prepared') return { kind: 'held', reasons: cell.reasons ?? [] }
      if (cell.value === null) return { kind: 'blank', why: null }
      return { kind: 'value', value: cell.value, lines: cell.lines.map(mappedLine), ...(cell.note ? { note: cell.note } : {}) }
    })
    const anyValue = cells.some((c) => c.kind === 'value')
    const current = kf.periods.at(-1)
    const currentCell = current ? figure?.cells[current.key] : undefined
    return {
      key: row.meaning,
      label: row.label,
      meaning: row.meaning,
      status: answered ? 'confirmed' : anyValue ? 'suggested' : 'not_found',
      notPrinted: entries.length > 0 && entries.every((e) => e.nonePrinted),
      entries,
      cells,
      needsAction: !!currentCell && currentCell.value === null && currentCell.status !== 'being_prepared' && (figure?.possible.length ?? 0) > 0,
      notCounted: figure?.notCounted ?? [],
    }
  })
}

/**
 * The possible lines per figure, without the ones staff turned down ("Not a loan account"). The director
 * loan (Debit) also carries the ones the SBR prediction offers (its director loan input), so the viewer
 * and the prediction page show the same lines; a line both offer shows once.
 */
export function possibleFrom(kf: KeyFigures): Partial<Record<Meaning, PossibleLine[]>> {
  const out: Partial<Record<Meaning, PossibleLine[]>> = {}
  for (const figure of Object.values(kf.figures)) if (figure && figure.possible.length) out[figure.meaning] = [...figure.possible]
  const offered = kf.prediction.directorLoanReceivable.possible
  if (offered.length) {
    const have = new Set((out.loan_receivable ?? []).map((p) => p.rowKey))
    const extra = offered.filter((p) => !have.has(p.rowKey)).map((p): PossibleLine => ({ rowKey: p.rowKey, label: p.label, value: p.value, column: null, why: p.hint }))
    if (extra.length) out.loan_receivable = [...(out.loan_receivable ?? []), ...extra]
  }
  return out
}

/** One figure's value per period, as the "Confirm key figures" cards show it; null: no figure. */
export function yearValuesFrom(kf: KeyFigures, meaning: Meaning): { key: string; label: string; value: number | null; held: boolean }[] {
  return kf.periods.map((p) => {
    const cell = kf.figures[meaning]?.cells[p.key]
    return { key: p.key, label: p.label, value: cell?.value ?? null, held: cell?.status === 'being_prepared' }
  })
}

/** The CVL forms' balance sheet lines: each meaning's figure in the latest balance sheet column. */
export function latestBalanceSheetFrom(kf: KeyFigures, meanings: readonly Meaning[]): Partial<Record<Meaning, { amount: number; lines: MappedLine[]; statement: string }>> {
  const latest = kf.detail.financials.balanceSheet
  if (!latest) return {}
  const out: Partial<Record<Meaning, { amount: number; lines: MappedLine[]; statement: string }>> = {}
  for (const meaning of meanings) {
    const cell = kf.figures[meaning]?.cells[latest.column.key]
    if (!cell || cell.value === null) continue
    out[meaning] = { amount: Math.round(cell.value * 100) / 100, lines: cell.lines.map(mappedLine), statement: latest.label }
  }
  return out
}

/** The director loan accounts per period, for the CVL director-risk panel (cvl/directorRisk.ts directorLoanHistory). */
export function loanResolverFrom(kf: KeyFigures) {
  return (meaning: 'loan_receivable' | 'loan_payable') => {
    const figure = kf.figures[meaning]
    const years = kf.periods.map((p) => {
      const cell = figure?.cells[p.key]
      return { column: { key: p.key, kind: p.kind, periodEnd: p.periodEnd }, value: cell?.value ?? null, lines: (cell?.lines ?? []).map(mappedLine) }
    })
    return { status: years.some((y) => y.value !== null) ? 'mapped' : 'not_identified', years }
  }
}

/** When a figure's choice last changed (who chose it, when): the latest of its origins. */
export function choiceChangedAt(kf: KeyFigures, meaning: Meaning): string | null {
  const whens = (kf.figures[meaning]?.origin ?? []).map((o) => o.when).filter((w): w is string => !!w)
  return whens.length ? whens.sort().at(-1)! : null
}
