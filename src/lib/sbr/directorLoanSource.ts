import type { MappedLine } from '@/lib/printed/mapping'
import { aud, printedLinesSource, type AmountSource, type PrintedItem, type SourceEdit, type SourceLink } from '@/lib/sources'
import type { DirectorLoanInput } from './directorLoan'

/**
 * The source of the SBR prediction's "Director loan receivable amount" (the ⓘ and the source viewer):
 * the Debit lines (owed TO the company) and, on the net basis, the Credit lines (owed BY it), each
 * where it is printed, with the "Debit less credit" calculation. Pure and serialisable: the prediction
 * page builds it from the director loan input, and the answer of a save rebuilds it after a change.
 */

const cents = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

type Side = 'debit' | 'credit'
const KIND: Record<Side, string> = { debit: 'Debit line (owed to the company)', credit: 'Credit line (owed by the company)' }

/** The printed lines behind one side, each tagged with the side its own sign puts it on (one person's lines may be on both). */
function itemsOf(lines: readonly MappedLine[], side: Side): PrintedItem[] {
  return lines.flatMap((l) =>
    (l.parts ?? [l])
      .filter((p) => p.source)
      .map((p): PrintedItem => ({ label: p.label.trim() || '(no label)', amount: p.printed, source: p.source, kind: KIND[p.side ?? side], ...(l.parts ? { group: `${l.label.trim()} — net ${aud(l.value)}` } : {}) })),
  )
}

interface Options {
  /** The key figure and period the viewer can edit. Left out, the viewer is read-only (a finalised prediction, the run's own table). */
  edit?: SourceEdit
  /** The statement's PDF, for a figure with no printed line to open the viewer on (so a line can be added from it). */
  pdf?: SourceLink | null
}

export function directorLoanSource(loan: DirectorLoanInput | undefined, amount: number, { edit, pdf = null }: Options = {}): AmountSource {
  const editable = edit ? { edit } : {}
  if (!loan) return { from: ['Director loan receivable amount', 'The loan lines confirmed on the latest balance sheet.'], ...editable }
  const statement = `${loan.source ?? 'Latest balance sheet'}`
  const net = loan.basis === 'net'
  if (loan.note && loan.receivableLines.length === 0) {
    return { from: ['Director loan receivable amount (owed to the company)', loan.note], ...(pdf ? { link: pdf } : {}), ...editable }
  }
  const debit = printedLinesSource(`Director loan receivable amount (${net ? 'Debit less Credit, per person' : 'owed to the company'})`, statement, loan.receivableLines, loan.receivable)
  // Gross: the Debit lines only. Net: the Credit lines too, each with its own "−" in the viewer.
  const credit = net ? printedLinesSource('', statement, loan.payableLines, loan.payable) : null
  const printed = [...itemsOf(loan.receivableLines, 'debit'), ...(credit ? itemsOf(loan.payableLines, 'credit') : [])]
  const rules = [...new Set([debit.rule, credit?.rule].filter((r): r is string => !!r))]
  const link = debit.link?.kind === 'pdf' ? debit.link : credit?.link?.kind === 'pdf' ? credit.link : pdf
  const source: AmountSource = {
    ...debit,
    ...(printed.length ? { printed } : {}),
    from: credit && loan.payableLines.length > 0 ? [...debit.from, 'Credit lines (owed by the company):', ...credit.from.slice(2)] : debit.from,
    rule: rules.length ? rules.join(' ') : null,
    copy: [debit.copy, credit?.copy].filter(Boolean).join('\n') || null,
    link,
    ...editable,
  }
  // Net per person (the user, 30 Nov 2026): each person's Debit less their own Credit, never across people (loan.info says who owes what).
  return net
    ? { ...source, calculation: loan.info ?? `Debit ${cents(loan.receivable)} less credit ${cents(loan.payable)} = ${cents(amount)}` }
    : source
}
