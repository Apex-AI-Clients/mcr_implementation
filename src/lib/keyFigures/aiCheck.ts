import type { Meaning } from '@/lib/printed/meanings'
import type { KeyFigures } from './engine'

/**
 * The independent AI check, compared with the engine (the user's root-cause plan, item 8). Pure.
 * Claude's two answers (src/lib/ai/keyFigureCheck.ts) are used only where they agree with each other;
 * there, the engine's figure and Claude's must be the same to the cent:
 *
 *   agree      the figure is shown with its proofs
 *   disagree   the figure shows "Being prepared" (no error wording); the developer is alerted with
 *              both answers and the lines involved (ids and masked labels only)
 *   unsure     Claude's two answers differ, or one cannot be used: the engine's figure stands
 *
 * The check unavailable (off, failing): the engine's figures stand on their own proofs, and the alert
 * log says the check did not run.
 */

export interface AiLineUsed {
  id: number
  /** As printed (our side only). */
  label: string
  /** As sent to Claude, every name masked by role: the only form an alert carries. */
  masked: string
  amount: number
}

export type AiAnswerCell = { value: number | null; lines: AiLineUsed[] } | 'invalid'
export type AiAnswer = Partial<Record<Meaning, Record<string, AiAnswerCell>>>

export type AiCellOutcome = 'agree' | 'disagree' | 'unsure' | 'not_compared'

export interface AiDisagreement {
  meaning: Meaning
  period: string
  engine: number | null
  ai: number | null
  aiLines: AiLineUsed[]
  engineLines: string[]
}

export interface AiCheckReport {
  status: 'agreed' | 'disagreed' | 'not_run'
  /** Why it did not run, when it did not ("off", "failed: AiUnavailableError", "worked out on a page load"). */
  reason: string | null
  ranAt: string | null
  model: string | null
  generationIds: string[]
  /** meaning → period → the outcome. */
  cells: Partial<Record<Meaning, Record<string, AiCellOutcome>>>
  disagreements: AiDisagreement[]
  counts: Record<AiCellOutcome, number>
  /** Claude's agreed value per figure and period ('unsure' where its two answers differ): compared again, without asking, while the inputs stand. */
  aiValues: Partial<Record<Meaning, Record<string, number | null | 'unsure'>>>
  /** The fingerprints of the documents and choices Claude was shown: the check stands while they do. */
  inputs: { documents: string; choices: string } | null
}

const cents = (v: number | null) => (v === null ? null : Math.round(v * 100))

export function notRun(reason: string): AiCheckReport {
  return { status: 'not_run', reason, ranAt: null, model: null, generationIds: [], cells: {}, disagreements: [], counts: { agree: 0, disagree: 0, unsure: 0, not_compared: 0 }, aiValues: {}, inputs: null }
}

/** The engine's figures against Claude's two answers. */
export function compareWithEngine(
  kf: KeyFigures,
  answers: [AiAnswer, AiAnswer],
  meta: { ranAt: string; model: string; generationIds: string[]; inputs: { documents: string; choices: string } },
  figures: readonly Meaning[],
): AiCheckReport {
  const cells: AiCheckReport['cells'] = {}
  const disagreements: AiDisagreement[] = []
  const counts: AiCheckReport['counts'] = { agree: 0, disagree: 0, unsure: 0, not_compared: 0 }
  const aiValues: AiCheckReport['aiValues'] = {}
  for (const meaning of figures) {
    const out: Record<string, AiCellOutcome> = {}
    const values: Record<string, number | null | 'unsure'> = {}
    for (const p of kf.periods) {
      const engine = kf.figures[meaning]?.cells[p.key]
      const [a, b] = answers.map((x) => x[meaning]?.[p.key]) as [AiAnswerCell | undefined, AiAnswerCell | undefined]
      values[p.key] = a && b && a !== 'invalid' && b !== 'invalid' && cents(a.value) === cents(b.value) ? a.value : 'unsure'
      let outcome: AiCellOutcome
      // A figure already held (a period being prepared, a failed consistency check) is not compared.
      if (!engine || engine.status === 'being_prepared') outcome = 'not_compared'
      else if (!a || !b || a === 'invalid' || b === 'invalid' || cents(a.value) !== cents(b.value)) outcome = 'unsure'
      else if (cents(a.value) === cents(engine.value)) outcome = 'agree'
      else {
        outcome = 'disagree'
        disagreements.push({ meaning, period: p.key, engine: engine.value, ai: a.value, aiLines: a.lines, engineLines: engine.lines.map((l) => l.label) })
      }
      out[p.key] = outcome
      counts[outcome]++
    }
    cells[meaning] = out
    aiValues[meaning] = values
  }
  return { status: disagreements.length ? 'disagreed' : 'agreed', reason: null, ranAt: meta.ranAt, model: meta.model, generationIds: meta.generationIds, cells, disagreements, counts, aiValues, inputs: meta.inputs }
}

/**
 * A stored check compared again with a result worked out anew from the SAME documents and choices
 * (a new engine version, the names on file): Claude's agreed values as they were, never asked again.
 */
export function compareAgain(kf: KeyFigures, stored: AiCheckReport, figures: readonly Meaning[]): AiCheckReport {
  if (stored.status === 'not_run' || !stored.inputs || !stored.ranAt) return stored
  const answer: AiAnswer = Object.fromEntries(
    Object.entries(stored.aiValues).map(([m, byPeriod]) => [
      m,
      Object.fromEntries(Object.entries(byPeriod ?? {}).map(([p, v]) => [p, v === 'unsure' ? ('invalid' as const) : { value: v, lines: stored.disagreements.find((d) => d.meaning === m && d.period === p)?.aiLines ?? [] }])),
    ]),
  )
  return compareWithEngine(kf, [answer, answer], { ranAt: stored.ranAt, model: stored.model ?? '', generationIds: stored.generationIds, inputs: stored.inputs }, figures)
}

/** Said beside a figure the check holds: neutral, never an error. */
export const BEING_CHECKED_INDEPENDENTLY = 'Being prepared: the figure is being checked independently before it is shown.'

/** The result with every figure Claude's agreed answer contradicts held ("Being prepared"); the prediction waits when its Debit is held. Pure. */
export function holdDisagreements(kf: KeyFigures, report: AiCheckReport): KeyFigures {
  if (report.disagreements.length === 0) return kf
  const held: KeyFigures = JSON.parse(JSON.stringify(kf))
  const latest = held.detail.financials.balanceSheet?.column.key ?? null
  for (const d of report.disagreements) {
    const figure = held.figures[d.meaning]
    if (figure?.cells[d.period]) figure.cells[d.period] = { value: null, status: 'being_prepared', lines: [], reasons: [BEING_CHECKED_INDEPENDENTLY] }
    if (d.meaning === 'loan_receivable' && d.period === latest) {
      held.prediction.directorLoanReceivable = { ...held.prediction.directorLoanReceivable, value: null, status: 'being_prepared', message: BEING_CHECKED_INDEPENDENTLY, lines: [] }
      held.detail.directorLoan = { ...held.detail.directorLoan, notIdentified: { message: BEING_CHECKED_INDEPENDENTLY, candidates: [] } }
    }
  }
  return held
}
