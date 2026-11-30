import type { CellSource, PrintedComparison } from '@/lib/printed/compare'
import { columnTitle } from '@/lib/printed/csv'
import { HEADLINE_ROWS } from '@/lib/printed/headline'
import type { MappedLine } from '@/lib/printed/mapping'
import { MEANING, type Meaning } from '@/lib/printed/meanings'
import { STATEMENT_NAME } from '@/lib/printed/picker'
import { printedLinesSource, printedPartsOf, rowKeyOfSource, type AmountSource } from '@/lib/sources'
import type { KeyFigure } from './engine'
import { mappedLine } from './views'

/**
 * A key figure's source (the ⓘ and the source viewer), built from the engine's result: its printed
 * lines, any note, and, for one printed total, the lines under it. Pure. The comparison page builds
 * every figure's source with it; so does the save route's answer, so the viewer shows the new
 * figure at once.
 */

/** The wording the headline figures use for a meaning. */
export const headlineLabel = (meaning: Meaning): string => HEADLINE_ROWS.find((r) => r.kind === 'meaning' && r.meaning === meaning)?.label ?? MEANING[meaning].label

/** A figure that is one printed subtotal or total: the printed lines under it, and whether they add up. */
function totalParts(lines: MappedLine[], comparison: PrintedComparison, i: number): Pick<AmountSource, 'parts' | 'check' | 'printed'> {
  const line = lines.length === 1 && !lines[0].parts ? lines[0] : null
  const at = line?.source
  if (!line || !at) return {}
  const found = printedPartsOf(comparison.tables, i, at)
  if (!found) return {}
  return {
    printed: [{ label: line.label.trim() || '(no label)', amount: line.printed, source: at, kind: 'Printed total' }],
    parts: found.parts,
    check: found.check,
  }
}

export interface FigureCellInput {
  label: string
  meaning: Meaning
  /** The line is the suggested one, not confirmed yet. */
  suggested?: boolean
  /** The figure for this period, with its lines (the engine's FigureCell, lines read by views.mappedLine). */
  value: number
  lines: MappedLine[]
  note?: string | null
}

/** The source of one printed figure at comparison column `i`. */
export function figureCellSource(input: FigureCellInput, comparison: PrintedComparison, i: number, confirmUrl: string): AmountSource {
  const source = printedLinesSource(
    `${input.label}${input.suggested ? ' (suggested line, not confirmed yet)' : ''}`,
    `${STATEMENT_NAME[MEANING[input.meaning].statement]}, ${columnTitle(comparison.columns[i]).title}`,
    input.lines,
    input.value,
    { confirmUrl },
  )
  const withParts: AmountSource = { ...source, ...totalParts(input.lines, comparison, i), edit: { meaning: input.meaning, column: comparison.columns[i].key } }
  return input.note ? { ...withParts, note: input.note, from: [...withParts.from, input.note] } : withParts
}

/**
 * A figure's source at a period straight from the engine's result (the save route's answer): its lines,
 * or why there is no figure ("Being prepared", no printed line).
 */
export function figureSourceFrom(figure: KeyFigure, comparison: PrintedComparison, i: number, confirmUrl: string): AmountSource {
  const column = comparison.columns[i]
  const label = headlineLabel(figure.meaning)
  const cell = figure.cells[column.key]
  const statement = `${STATEMENT_NAME[MEANING[figure.meaning].statement]}, ${columnTitle(column).title}`
  if (cell && cell.value !== null) {
    return figureCellSource({ label, meaning: figure.meaning, value: cell.value, lines: cell.lines.map(mappedLine), note: cell.note }, comparison, i, confirmUrl)
  }
  const edit = { meaning: figure.meaning, column: column.key }
  if (cell?.status === 'being_prepared') return { from: [label, `${statement}: being prepared.`, ...(cell.reasons ?? [])], edit }
  return { ...printedLinesSource(label, statement, [], 0, { confirmUrl }), edit }
}

/**
 * The source of a key figure's cell that shows "—" (no line used, or nothing printed that year): no lines, the
 * statement's PDF for that column when there is one (so "+ Add" can pick a line from it), and the figure it can
 * be edited as. Lets staff add a line to a figure that is not printed.
 */
export function figureBlankSource(meaning: Meaning, comparison: PrintedComparison, i: number, confirmUrl: string): AmountSource {
  const column = comparison.columns[i]
  const statement = `${STATEMENT_NAME[MEANING[meaning].statement]}, ${columnTitle(column).title}`
  const base = printedLinesSource(headlineLabel(meaning), statement, [], 0, { confirmUrl })
  const pdf = comparison.periodSources?.[i]?.statements.find((s) => s.statement === MEANING[meaning].statement)?.source
  return { ...base, ...(pdf ? { link: { kind: 'pdf' as const, documentId: pdf.documentId, page: null } } : {}), edit: { meaning, column: column.key } }
}

interface LineSet {
  lines: { source: CellSource | null; parts?: { source: CellSource | null }[] }[]
}

/** The comparison rows (their keys) a figure's cells are made of, a person's account by its own lines. */
export function lineKeysOf(comparison: PrintedComparison, cells: Iterable<LineSet>): string[] {
  const found = new Set<string>()
  for (const cell of cells)
    for (const l of cell.lines)
      for (const p of l.parts ?? [l]) {
        const key = p.source ? rowKeyOfSource(comparison.tables, p.source) : null
        if (key) found.add(key)
      }
  return [...found]
}

/** A figure's value at one comparison column; null: none. */
export const valueAt = (figure: KeyFigure, column: string): number | null => figure.cells[column]?.value ?? null
