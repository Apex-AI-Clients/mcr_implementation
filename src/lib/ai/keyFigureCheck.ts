/**
 * Server-only (askClaude). The independent key-figure check (the user's root-cause plan, item 8;
 * approved verbally by Gabby, 16 Nov 2026): Claude works the key figures out from the printed
 * statement lines WITH their amounts, by the same written rules, never shown our answer. Asked twice;
 * only a figure both answers agree on is compared with the engine's (src/lib/keyFigures/aiCheck.ts).
 *
 * What is sent: each printed line's label and headings with every name masked by role
 * (maskLabels.ts: [client], [director n], [beneficiary n], [related company n], anyone else
 * [person n]), long digit strings and addresses masked, and its amount for each period; the staff
 * decisions as line ids. Never an ABN / ACN, an address, a file name or a document.
 *
 * The code, not the model, adds up: Claude names each line and its contribution (plus or minus the
 * printed amount); a contribution that is not the line's printed amount voids that answer.
 */
import { askClaude } from './openrouterClient'
import { KEY_FIGURE_CHECK_PROMPT_TEMPLATE } from './prompts'
import { LabelMasker, type MaskRecords } from './maskLabels'
import { maskedLines, type MaskedLine } from './keyFigureChoice'
import { MEANING, type Meaning } from '@/lib/printed/meanings'
import type { PrintedComparison } from '@/lib/printed/compare'
import type { MappingEntry } from '@/lib/printed/mapping'
import { AUTO_BY } from '@/lib/printed/autoMapping'

/** The key figures checked: the headline figures staff see, the prediction's director loan among them. */
export const CHECKED_FIGURES: Meaning[] = ['loan_receivable', 'loan_payable', 'net_profit', 'total_current_assets', 'total_non_current_assets', 'total_assets', 'income_tax_payable']

const STATEMENT: Record<string, 'profit_and_loss' | 'balance_sheet'> = { net_profit: 'profit_and_loss' }
const statementOf = (m: Meaning) => STATEMENT[m] ?? 'balance_sheet'

/** The rulebook (src/lib/keyFigures/rulebook.ts), in words. */
const RULES = [
  '1. SIDE: an amount under assets that is positive is owed TO the business (Debit). Under liabilities or equity a positive amount is owed BY the business (Credit). A negative amount flips the side.',
  '2. ONE ACCOUNT PER PERSON: a name printed with two or more of its own account lines ("<name> - Drawings", "- Share of Profit", "- Capital Introduced", "- Funds Introduced", "- Loan", "- Current Account", "- Distributions") is one account. Add up that person\'s printed lines; the total\'s side (rule 1) says whether the person owes the business (Debit) or is owed by it (Credit). Never net one person against another.',
  '3. RELATED ONLY: director loan figures count only accounts of [client], [director n], [shareholder n], [beneficiary n] and [related company n], and lines labelled as a director, shareholder, unitholder, related party, associate, owner or beneficiary account. A loan naming a [person n] is not counted. Bank, vehicle or equipment finance, credit cards, super, tax and trade creditors are never loans.',
  '4. NEVER COUNTED UNLESS STAFF CHOSE IT: a line naming nobody ("Loan", "Loans", "Loan 2019", "Loan - 2023", "Other Loan"), drawings naming nobody ("Drawings"), "Owner A" lines unless the business has one owner, and a suspense account.',
  '5. AS PRINTED: totals are the printed totals. Income tax payable keeps its printed sign (a negative amount stays negative).',
].join('\n')

const MEANINGS_TEXT: Record<string, string> = {
  loan_receivable: 'loan_receivable: the director loan account (Debit): everything related parties owe the business, by rules 1–4. Contributions are positive amounts owed to the business.',
  loan_payable: 'loan_payable: the loan account director (Credit): everything the business owes related parties, by rules 1–4. Contributions are positive amounts owed by the business.',
  net_profit: 'net_profit (profit and loss, one line): the net profit (or loss) line printed; where both are printed, the net profit after income tax. Taken as printed.',
  total_current_assets:
    'total_current_assets (balance sheet): the printed "Total Current Assets". When the assets are printed in several sections (for example "Bank" and "Current Assets", then "Fixed Assets" and "Non-current Assets") and all the section totals add up exactly to the printed "Total Assets", it is the current-type section totals added up (Bank + Current Assets).',
  total_non_current_assets:
    'total_non_current_assets (balance sheet): the printed "Total Non-current Assets"; with several sections that add up exactly to "Total Assets", the non-current-type section totals added up (Fixed Assets + Non-current Assets).',
  total_assets: 'total_assets (balance sheet, one line): the printed "Total Assets".',
  income_tax_payable: 'income_tax_payable (balance sheet): liability lines labelled income tax payable, provision for income tax, or taxation; as printed (rule 5).',
}

const cents = (v: number) => Math.round(v * 100)

/** One answer per figure and period: the value, or null for no line; 'invalid' when the answer cannot be used. */
export type AiCell = { value: number | null; lines: AiLine[] } | 'invalid'
/** A line Claude counted: the label as printed (stored on our side only) and as sent, masked (the only form an alert carries). */
export interface AiLine {
  id: number
  label: string
  masked: string
  amount: number
}
export type AiFigures = Partial<Record<Meaning, Record<string, AiCell>>>

function amountsText(line: MaskedLine, comparison: PrintedComparison): string {
  return comparison.columns
    .map((c, i) => {
      const cell = line.row.cells[i]
      return `${c.key}: ${!cell?.printed ? '·' : typeof cell.value === 'number' ? cell.value.toFixed(2) : '-'}`
    })
    .join(' | ')
}

/** Staff's own decisions, by line id (never the rules' or the AI's: those are the answer being checked). */
function decisionsText(mapping: MappingEntry[], dismissed: ReadonlySet<string>, lines: MaskedLine[]): string {
  const id = (rowKey: string) => lines.find((l) => l.row.key === rowKey)?.id
  const out: string[] = []
  for (const e of mapping.filter((x) => x.confirmedBy !== AUTO_BY && CHECKED_FIGURES.includes(x.meaning))) {
    if (e.nonePrinted) out.push(`- ${e.meaning}: staff confirmed no such line is printed.`)
    else if (id(e.rowKey) !== undefined) {
      out.push(e.meaning === 'loan_receivable' || e.meaning === 'loan_payable' ? `- line ${id(e.rowKey)}: a director loan account line (staff chose it; its side follows rule 1).` : `- line ${id(e.rowKey)}: is ${e.meaning} (staff chose it).`)
    }
  }
  for (const d of dismissed) {
    const [, rowKey] = d.split('|')
    if (id(rowKey) !== undefined) out.push(`- line ${id(rowKey)}: not a loan account (staff said so).`)
  }
  return out.length ? [...new Set(out)].join('\n') : '- none'
}

export function keyFigureCheckPrompt(comparison: PrintedComparison, lines: MaskedLine[], mapping: MappingEntry[], dismissed: ReadonlySet<string>): string {
  return KEY_FIGURE_CHECK_PROMPT_TEMPLATE.replaceAll('{periods}', comparison.columns.map((c) => c.key).join(', '))
    .replaceAll('{rules}', RULES)
    .replaceAll('{meanings}', CHECKED_FIGURES.map((m) => `- ${MEANINGS_TEXT[m] ?? `${m}: ${MEANING[m].label}`}`).join('\n'))
    .replaceAll('{decisions}', decisionsText(mapping, dismissed, lines))
    .replaceAll('{lines}', lines.map((l) => `${l.id}: ${l.text} | ${amountsText(l, comparison)}`).join('\n'))
}

/** One answer, checked: every line offered, on the figure's statement, contributing exactly its printed amount. */
export function parseCheckAnswer(text: string, comparison: PrintedComparison, lines: MaskedLine[]): AiFigures {
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object') return {}
  const out: AiFigures = {}
  for (const m of CHECKED_FIGURES) {
    const byPeriod = (parsed as Record<string, unknown>)[m]
    if (!byPeriod || typeof byPeriod !== 'object') continue
    const cells: Record<string, AiCell> = {}
    comparison.columns.forEach((col, i) => {
      const items = (byPeriod as Record<string, unknown>)[col.key]
      if (!Array.isArray(items)) return void (cells[col.key] = 'invalid')
      const used: AiLine[] = []
      for (const item of items) {
        const { id, amount } = (item ?? {}) as { id?: unknown; amount?: unknown }
        const line = lines.find((l) => l.id === id && l.statement === statementOf(m))
        const printed = line?.row.cells[i]
        if (!line || typeof amount !== 'number' || !printed?.printed || typeof printed.value !== 'number' || Math.abs(cents(amount)) !== Math.abs(cents(printed.value))) {
          return void (cells[col.key] = 'invalid')
        }
        used.push({ id: line.id, label: line.row.label.trim(), masked: line.text, amount })
      }
      cells[col.key] = { value: used.length ? Math.round(used.reduce((s, x) => s + x.amount, 0) * 100) / 100 : null, lines: used }
    })
    out[m] = cells
  }
  return out
}

export interface KeyFigureCheckRun {
  /** Both answers, as parsed. */
  answers: [AiFigures, AiFigures]
  model: string
  generationIds: string[]
}

/** Claude's two independent answers. Throws when the check is off or the call fails. */
export async function runKeyFigureCheck(
  comparison: PrintedComparison,
  records: MaskRecords,
  mapping: MappingEntry[],
  dismissed: ReadonlySet<string>,
): Promise<KeyFigureCheckRun> {
  const masker = new LabelMasker(records)
  const lines = maskedLines(comparison, masker)
  const prompt = keyFigureCheckPrompt(comparison, lines, mapping, dismissed)
  const ask = () => askClaude({ purpose: 'check', prompt, maxTokens: 6000, label: 'key-figure-check', timeoutMs: 120_000 })
  const [a, b] = await Promise.all([ask(), ask()])
  return { answers: [parseCheckAnswer(a.text, comparison, lines), parseCheckAnswer(b.text, comparison, lines)], model: a.model, generationIds: [a.generationId, b.generationId] }
}
