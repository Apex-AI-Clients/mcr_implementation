import type { KeyFigures } from './engine'

/**
 * A client's key figures and prediction inputs as staff see them, flat, for the release diff (the
 * user's plan, item 7): every key figure × period, and every prediction input. Pure.
 *
 *   number            the figure
 *   '—'               no figure (nothing chosen, or a side with no line)
 *   'not printed'     confirmed as not printed
 *   'being prepared'  the period is not proven yet
 *   'not identified: …'  a prediction input that waits for staff, with why
 */
export type Shown = number | string

export interface ClientSummary {
  periods: string[]
  figures: Record<string, Record<string, Shown>>
  prediction: Record<string, Shown>
}

const round = (v: number) => Math.round(v * 100) / 100

export function summarise(kf: KeyFigures): ClientSummary {
  const figures: ClientSummary['figures'] = {}
  for (const [meaning, f] of Object.entries(kf.figures)) {
    figures[meaning] = Object.fromEntries(
      Object.entries(f!.cells).map(([col, cell]) => [
        col,
        cell.value !== null ? round(cell.value) : cell.status === 'being_prepared' ? 'being prepared' : cell.status === 'not_printed' ? 'not printed' : '—',
      ]),
    )
  }
  const prediction: ClientSummary['prediction'] = { balanceSheet: kf.prediction.balanceSheet ?? '—' }
  for (const [k, v] of Object.entries(kf.prediction)) {
    if (k === 'balanceSheet') continue
    const input = v as { value: number | null; message: string | null }
    prediction[k] = input.value !== null ? round(input.value) : `not identified${input.message ? `: ${input.message}` : ''}`
  }
  return { periods: kf.periods.map((p) => p.key), figures, prediction }
}

/** Every figure or input that differs, "before → after", one line each. Pure. */
export function diffSummaries(before: ClientSummary, after: ClientSummary): string[] {
  const lines: string[] = []
  const periods = [...new Set([...before.periods, ...after.periods])]
  for (const m of [...new Set([...Object.keys(before.figures), ...Object.keys(after.figures)])]) {
    for (const col of periods) {
      const x = before.figures[m]?.[col]
      const y = after.figures[m]?.[col]
      if (JSON.stringify(x) !== JSON.stringify(y)) lines.push(`${m} ${col}: ${x ?? '(none)'} → ${y ?? '(none)'}`)
    }
  }
  for (const k of [...new Set([...Object.keys(before.prediction), ...Object.keys(after.prediction)])]) {
    if (JSON.stringify(before.prediction[k]) !== JSON.stringify(after.prediction[k])) lines.push(`prediction ${k}: ${before.prediction[k] ?? '(none)'} → ${after.prediction[k] ?? '(none)'}`)
  }
  return lines
}
