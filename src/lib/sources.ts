import type { CellSource, ComparisonRow, PrintedComparison } from '@/lib/printed/compare'
import type { MappedLine } from '@/lib/printed/mapping'
import type { Meaning } from '@/lib/printed/meanings'
import type { PrintedAmount, PrintedStatementKind } from '@/lib/printed/types'

/**
 * Where an amount on the SBR pages comes from, in plain English: the
 * document, statement, period, page and printed line; the reading rule
 * applied; the sum with the actual numbers for a calculated amount; and a way
 * to see it for yourself. Shown by the ⓘ beside every amount
 * (components/ui/SourcedAmount.tsx). Pure and serialisable.
 */
export interface AmountSource {
  /** What it is and where it is printed, one fact per line. */
  from: string[]
  /** The reading rule applied, when one was ("A negative figure under liabilities means …"). */
  rule?: string | null
  /** For a calculated amount: the sum with the actual numbers. */
  calculation?: string | null
  link?: SourceLink | null
  /** The printed line(s) exactly as printed, for "Copy this line" (to search the PDF or the ATO export). */
  copy?: string | null
  /** The statement and period, for the source viewer's header ("Balance sheet, FY2022"). */
  context?: string | null
  /** The printed line(s) the amount is read from, each findable in its PDF (the source viewer). */
  printed?: PrintedItem[]
  /** For a printed subtotal or total: the printed lines directly under it, in the same column. */
  parts?: PrintedItem[]
  /** Whether `parts` add up to the printed total. */
  check?: PartsCheck | null
  /** Said beside the figure ("Printed as a negative liability"); also the last of `from`. */
  note?: string | null
  /** A key figure staff can check and fix in the viewer (which figure, at which period). Read-only without it. */
  edit?: SourceEdit
}

/** The key figure behind an amount: which one, and the comparison column (period) shown. */
export interface SourceEdit {
  meaning: Meaning
  /** The comparison column key ("FY2025", "current"). */
  column: string
}

/** One printed line in one column. `amount` is as printed (null: printed "-"); `source` null when not printed there. */
export interface PrintedItem {
  label: string
  amount: number | null
  source: CellSource | null
  /** "Printed total", "Printed line". */
  kind?: string
  /** One person's account: "Matthew Trow — net $216,238.19", shown above that person's lines. */
  group?: string
}

export interface PartsCheck {
  /** "34,783.22 + 137,443.95 = 172,227.17". */
  sum: string
  ok: boolean
  /** "The lines add up to the printed total." */
  note: string
}

export type SourceLink =
  /** "Open PDF at this page": a signed link, made when clicked. */
  | { kind: 'pdf'; documentId: string; page: number | null; label?: string }
  | { kind: 'href'; href: string; label: string }

export const aud = (n: number, { cents = true }: { cents?: boolean } = {}) =>
  `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`

/** A printed figure as it appears on the page: brackets for a negative. */
const asPrinted = (n: number) => (n < 0 ? `(${Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2 })})` : n.toLocaleString('en-AU', { minimumFractionDigits: 2 }))

/** One printed line: "“Loan - Director” printed (130,167.87) — page 2 of statements.pdf, column “15 OCT 2026”". */
export function printedLineText(label: string, printed: number, source: CellSource | null): string {
  const where = source ? ` — page ${source.page} of ${source.filename}${source.header ? `, column “${source.header}”` : ''}` : ''
  return `“${label.trim() || '(no label)'}” printed ${asPrinted(printed)}${where}`
}

/**
 * The source of an amount made of mapped printed lines (printed/mapping.ts):
 * each line where it is printed, the rule applied to any of them, the sum
 * when there are several, and the PDF page of the first.
 */
export function printedLinesSource(
  what: string,
  statement: string,
  lines: readonly MappedLine[],
  total: number,
  { confirmUrl }: { confirmUrl?: string } = {},
): AmountSource {
  if (lines.length === 0) {
    return {
      from: [what, `${statement}: no printed line (confirmed as not printed, or printed as “-”).`],
      link: confirmUrl ? { kind: 'href', href: confirmUrl, label: 'Confirm key figures' } : null,
    }
  }
  const rules = [...new Set(lines.map((l) => l.rule).filter((r): r is string => !!r))]
  const first = lines.find((l) => l.source)?.source ?? null
  // One person's account (mapping.ts groupPersons): the person's own printed lines, each where printed.
  const printedLines = lines.flatMap((l) => l.parts ?? [l])
  const printed: PrintedItem[] = lines.flatMap((l) =>
    (l.parts ?? [l])
      .filter((p) => p.source)
      .map((p) => ({ label: p.label.trim() || '(no label)', amount: p.printed, source: p.source, ...(l.parts ? { group: `${l.label.trim()} — net ${aud(l.value)}` } : {}) })),
  )
  return {
    context: statement,
    ...(printed.length ? { printed } : {}),
    from: [
      what,
      statement,
      ...lines.flatMap((l) =>
        l.parts ? [`${l.label} — net ${aud(l.value)}:`, ...l.parts.map((p) => `  ${printedLineText(p.label, p.printed, p.source)}`)] : [printedLineText(l.label, l.printed, l.source)],
      ),
    ],
    rule: rules.length ? rules.join(' ') : null,
    calculation: lines.length > 1 ? `${lines.map((l) => aud(l.value)).join(' + ').replace(/\+ −/g, '− ')} = ${aud(total)}` : null,
    link: first ? { kind: 'pdf', documentId: first.documentId, page: first.page } : confirmUrl ? { kind: 'href', href: confirmUrl, label: 'Confirm key figures' } : null,
    copy: printedLines.map((l) => l.source?.text ?? `${l.label} ${asPrinted(l.printed)}`).join('\n'),
  }
}

const amountOf = (v: PrintedAmount): number | null => (typeof v === 'number' ? v : null)
const plain = (n: number) => Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** A label printed "Less …" (or closing stock) and positive is taken off its total (printed/verify.ts). */
const SUBTRACTED = (label: string) => /^less\b/i.test(label) || /^(less:?\s*)?closing (stock|inventory)\b/i.test(label)

/**
 * "Lines that make it up" for a printed subtotal or total: the printed lines directly under the
 * same heading (same path, nested sections skipped) above it, in the same column and document,
 * and whether they add up to it. Null when it is not a total or no lines are printed under it.
 */
export function printedParts(rows: readonly ComparisonRow[], rowIndex: number, column: number): { parts: PrintedItem[]; check: PartsCheck | null } | null {
  const total = rows[rowIndex]
  const cell = total?.cells[column]
  if (!total || !cell?.printed || !cell.source || (total.style !== 'subtotal' && total.style !== 'total')) return null
  const path = total.path.join('\u0000')
  const within = (r: ComparisonRow) => r.path.length >= total.path.length && r.path.slice(0, total.path.length).join('\u0000') === path
  const found: ComparisonRow[] = []
  for (let k = rowIndex - 1; k >= 0; k--) {
    const r = rows[k]
    const c = r.cells[column]
    if (!c?.printed || c.source?.documentId !== cell.source.documentId) continue
    if (!within(r)) break
    if (r.path.length > total.path.length) continue
    if (r.style === 'subtotal' || r.style === 'total') break
    // Only lines with an amount in this column: a "-" or 0.00 line adds nothing to the total.
    if (r.style === 'line' && (amountOf(c.value) ?? 0) !== 0) found.unshift(r)
  }
  if (found.length === 0) return null
  const parts: PrintedItem[] = found.map((r) => ({ label: r.label.trim() || '(no label)', amount: amountOf(r.cells[column].value), source: r.cells[column].source, kind: 'Printed line' }))
  const printedTotal = amountOf(cell.value)
  if (printedTotal === null) return { parts, check: null }
  const terms = found
    .map((r, i) => {
      const v = parts[i].amount ?? 0
      return SUBTRACTED(r.label) && v > 0 ? -v : v
    })
    .filter((v) => v !== 0)
  const added = terms.reduce((s, v) => s + v, 0)
  const ok = Math.abs(added - printedTotal) < 0.005
  const sum = `${terms.length ? terms.map((v, i) => (i === 0 ? `${v < 0 ? '−' : ''}${plain(v)}` : `${v < 0 ? '−' : '+'} ${plain(v)}`)).join(' ') : '0.00'} = ${asPrinted(printedTotal)}`
  return {
    parts,
    check: {
      sum: ok ? sum : sum.replace(/ = .*$/, ` = ${plain(added)}`),
      ok,
      note: ok ? 'The lines add up to the printed total.' : `These lines add up to ${asPrinted(Math.round(added * 100) / 100)}, not the printed total. Another line or rounding may make up the difference.`,
    },
  }
}

/** printedParts for the printed total at `source` (its document, page and line), in column `column` of any table. */
export function printedPartsOf(tables: readonly { rows: readonly ComparisonRow[] }[], column: number, source: CellSource): ReturnType<typeof printedParts> {
  for (const table of tables) {
    const k = table.rows.findIndex((r) => {
      const s = r.cells[column]?.source
      return !!s && s.documentId === source.documentId && s.page === source.page && s.text === source.text
    })
    if (k >= 0) return printedParts(table.rows, k, column)
  }
  return null
}

/** An amount from the ATO account rows: what it adds up, and where to see the rows. */
export function atoRowsSource(what: string, account: string, rowCount: number, href?: string, extra: Partial<AmountSource> = {}): AmountSource {
  return {
    from: [what, `${account}: ${rowCount === 1 ? '1 row' : `${rowCount} rows`} of the ATO account, as printed in its CSV.`],
    link: href ? { kind: 'href', href, label: 'Show the ATO rows' } : null,
    ...extra,
  }
}

/** A calculated amount: the sum with its actual numbers. */
export function calculated(what: string, calculation: string, extra: Partial<AmountSource> = {}): AmountSource {
  return { from: [what], calculation, ...extra }
}

/** An amount staff typed. */
export function enteredByStaff(what: string, note?: string): AmountSource {
  return { from: [what, note ?? 'Entered by staff on this page.'] }
}

// ─── Printed rows, for fixing a key figure in the viewer ──────────────────────
// As-printed lookups (never a figure shown): which comparison row a printed line is, which files
// the comparison reads, and every row a PDF page prints, so a line can be added from the PDF.

const sameCell = (a: CellSource | null | undefined, b: CellSource) => !!a && a.documentId === b.documentId && a.page === b.page && a.text === b.text

/** The comparison row key a printed line (its source) is, or null. */
export function rowKeyOfSource(tables: readonly { rows: readonly ComparisonRow[] }[], source: CellSource): string | null {
  let loose: string | null = null
  for (const table of tables) {
    for (const r of table.rows) {
      for (const c of r.cells) {
        const places = [c.source, ...c.restated.map((x) => x.source)]
        if (places.some((p) => sameCell(p, source) && p?.header === source.header)) return r.key
        if (loose === null && places.some((p) => sameCell(p, source))) loose = r.key
      }
    }
  }
  return loose
}

export interface PrintedDocument {
  id: string
  filename: string
}

/** The PDFs the comparison reads, in the order they first appear. */
export function comparisonDocuments(comparison: Pick<PrintedComparison, 'tables'>): PrintedDocument[] {
  const found = new Map<string, string>()
  for (const t of comparison.tables)
    for (const r of t.rows)
      for (const c of r.cells) for (const s of [c.source, ...c.restated.map((x) => x.source)]) if (s && !found.has(s.documentId)) found.set(s.documentId, s.filename)
  return [...found].map(([id, filename]) => ({ id, filename }))
}

/** A printed line the app has read, and everywhere it is printed (the PDF side of the viewer adds it from there). */
export interface PrintedCandidate {
  rowKey: string
  label: string
  at: { documentId: string; page: number; text: string; header: string }[]
}

/** Every line of one statement the app has read, with where each is printed (headings are not lines). */
export function printedCandidates(comparison: Pick<PrintedComparison, 'tables'>, statement: PrintedStatementKind): PrintedCandidate[] {
  const out: PrintedCandidate[] = []
  for (const t of comparison.tables) {
    if (t.kind !== statement) continue
    for (const r of t.rows) {
      if (r.style === 'heading') continue
      const at: PrintedCandidate['at'] = []
      for (const c of r.cells) {
        for (const s of [c.source, ...c.restated.map((x) => x.source)]) {
          if (s && !at.some((a) => a.documentId === s.documentId && a.page === s.page && a.text === s.text)) at.push({ documentId: s.documentId, page: s.page, text: s.text, header: s.header })
        }
      }
      if (at.length) out.push({ rowKey: r.key, label: r.label.trim() || '(no label)', at })
    }
  }
  return out
}
