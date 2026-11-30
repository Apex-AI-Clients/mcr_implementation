/**
 * Server-only (askClaude). Genuinely unclear director-loan lines, decided by Claude (the user, 29 Nov
 * 2026): a loan naming nobody ("Loan", "Other Loan"), "Owner A" lines when the client has several owners,
 * drawings naming nobody, and lines that only read like a loan account. Staff do nothing: Claude decides,
 * asked twice; a line both answers count is counted ("Chosen by AI — change"); a line both leave out is
 * listed as not counted; any other answer leaves it uncounted, never blocking, and the developer is told.
 *
 * What is sent (as for the key-figure choice, CLAUDE.md rule 12): each line's label and headings with
 * every name masked by role (maskLabels.ts), and where it is printed and whether it is printed positive
 * or negative. Never an amount, an ABN / ACN, an address or a file name.
 */
import { askClaude } from './openrouterClient'
import { UNCLEAR_LINES_PROMPT_TEMPLATE } from './prompts'
import { LabelMasker, type MaskRecords } from './maskLabels'
import type { ComparisonRow, PrintedComparison } from '@/lib/printed/compare'
import { printedAs } from '@/lib/keyFigures/rulebook'
import { latestPrinted } from '@/lib/printed/autoMapping'

export type UnclearVerdict = { verdict: 'counted' | 'not_counted' | 'unclear'; reason: string }

interface Asked {
  id: number
  row: ComparisonRow
  text: string
}

function asked(comparison: PrintedComparison, rowKeys: string[], masker: LabelMasker): Asked[] {
  const rows = comparison.tables.flatMap((t) => t.rows)
  return rowKeys.flatMap((k, i) => {
    const row = rows.find((r) => r.key === k)
    if (!row) return []
    const value = latestPrinted(row, comparison.columns).value
    const headings = row.path.filter((p) => p.trim() !== '').map((p) => masker.mask(p.trim()))
    const where = typeof value === 'number' ? ` (printed as ${printedAs(row, value)})` : ''
    return [{ id: i + 1, row, text: `${[...headings, masker.mask(row.label.trim())].join(' › ')}${where}` }]
  })
}

export function unclearLinesPrompt(lines: Asked[]): string {
  return UNCLEAR_LINES_PROMPT_TEMPLATE.replaceAll('{lines}', lines.map((l) => `${l.id}: ${l.text}`).join('\n'))
}

/** One answer, checked: a verdict per line id; anything else is 'unclear'. Names restored on our side. */
export function parseUnclearAnswer(text: string, lines: Asked[], masker: LabelMasker): Map<string, UnclearVerdict> {
  const out = new Map<string, UnclearVerdict>()
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    parsed = null
  }
  for (const l of lines) {
    const a = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>)[String(l.id)] : undefined
    const item = (a ?? {}) as { verdict?: unknown; reason?: unknown }
    const verdict = item.verdict === 'counted' || item.verdict === 'not_counted' ? item.verdict : 'unclear'
    const reason = masker.restore(typeof item.reason === 'string' ? item.reason.replace(/\s+/g, ' ').trim().slice(0, 200) : '')
    out.set(l.row.key, { verdict, reason })
  }
  return out
}

/**
 * Claude's verdict on each unclear line, by row key: asked twice; a verdict both answers give stands,
 * anything else is 'unclear'. Throws when the AI is off or the call fails.
 */
export async function decideUnclearLines(comparison: PrintedComparison, records: MaskRecords, rowKeys: string[]): Promise<Map<string, UnclearVerdict>> {
  const masker = new LabelMasker(records)
  const lines = asked(comparison, rowKeys, masker)
  const prompt = unclearLinesPrompt(lines)
  const ask = () => askClaude({ purpose: 'labels', prompt, maxTokens: 1500, label: 'unclear-loan-lines' })
  const [a, b] = await Promise.all([ask(), ask()])
  const first = parseUnclearAnswer(a.text, lines, masker)
  const second = parseUnclearAnswer(b.text, lines, masker)
  const out = new Map<string, UnclearVerdict>()
  for (const l of lines) {
    const x = first.get(l.row.key)!
    const y = second.get(l.row.key)!
    out.set(l.row.key, x.verdict === y.verdict ? x : { verdict: 'unclear', reason: 'The two answers differ.' })
  }
  return out
}
