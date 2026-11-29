/**
 * Finds a printed line, and its amount in one column, among a PDF page's text
 * items. Pure: the source viewer (components/ui/SourceViewer.tsx) gives it the
 * items pdf.js read in the browser and draws the boxes it returns.
 *
 * Boxes are in page units at scale 1, origin top-left (y grows down).
 * Returns null when not confident: no line with these words, or several.
 */

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface TextBox extends Box {
  str: string
}

export interface LineLocation {
  /** The whole printed line. */
  row: Box
  /** The amount under the column header; null when it can't be told apart. */
  cell: Box | null
}

export interface LineQuery {
  /** The printed line, verbatim ("Commission Flow 4,483.22 - 34,783.22"). */
  text: string
  /** The column header as printed ("30 JUNE 2022"). */
  header?: string | null
  /** The amount as printed, sign included; null or 0 for "-". */
  amount?: number | null
}

const AMOUNT = /^\(?[-−]?\$?\d[\d,]*(\.\d+)?\)?-?$/
const DASH = /^[-–—]$/

/** An amount or a nil dash, as printed. */
export function isAmountToken(s: string): boolean {
  const t = s.trim()
  return AMOUNT.test(t) || DASH.test(t)
}

/** "(1,234.56)" → -1234.56; "-" → 0; anything else → null. */
export function parseAmountToken(s: string): number | null {
  const t = s.trim()
  if (DASH.test(t)) return 0
  if (!AMOUNT.test(t)) return null
  const negative = /^\(.*\)$/.test(t) || /[-−]/.test(t)
  const n = Number(t.replace(/[^\d.]/g, ''))
  if (!Number.isFinite(n)) return null
  return negative ? -n : n
}

/** Letters and digits only, lower case: spacing and punctuation don't matter. */
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The line's label (its words before the amounts) and its amounts. */
export function splitLine(text: string): { label: string; amounts: number[] } {
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  let end = tokens.length
  while (end > 0 && isAmountToken(tokens[end - 1])) end--
  const amounts = tokens.slice(end).map((t) => parseAmountToken(t) ?? 0)
  return { label: key(tokens.slice(0, end).join(' ')), amounts }
}

/**
 * A pdf.js text item's box: its transform through the page viewport's
 * transform (scale 1). `fontHeight` is the glyph height from the matrix.
 */
export function itemBox(transform: number[], width: number, viewport: number[]): Box {
  const [a, b, c, d, e, f] = viewport
  const [ta, tb, tc, td, te, tf] = transform
  // Util.transform(viewport, item.transform)
  const m = [a * ta + c * tb, b * ta + d * tb, a * tc + c * td, b * tc + d * td, a * te + c * tf + e, b * te + d * tf + f]
  const fontHeight = Math.hypot(m[2], m[3]) || Math.hypot(tc, td) || 10
  const scale = Math.hypot(a, b) || 1
  return { x: m[4], y: m[5] - fontHeight, width: width * scale, height: fontHeight }
}

/** Items sharing a baseline, left to right, top to bottom. */
function baselines(items: readonly TextBox[]): TextBox[][] {
  const words = items.filter((i) => i.str.trim() !== '')
  const heights = words.map((w) => w.height).sort((p, q) => p - q)
  const tol = Math.max(1, (heights[Math.floor(heights.length / 2)] ?? 10) * 0.4)
  const bottom = (i: TextBox) => i.y + i.height
  const sorted = [...words].sort((p, q) => bottom(p) - bottom(q) || p.x - q.x)
  const rows: TextBox[][] = []
  for (const item of sorted) {
    const row = rows[rows.length - 1]
    if (row && Math.abs(bottom(row[0]) - bottom(item)) <= tol) row.push(item)
    else rows.push([item])
  }
  for (const row of rows) row.sort((p, q) => p.x - q.x)
  return rows
}

function union(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  const right = Math.max(...boxes.map((b) => b.x + b.width))
  const bottom = Math.max(...boxes.map((b) => b.y + b.height))
  return { x, y, width: right - x, height: bottom - y }
}

/** A row's items split into label and amounts; an item may hold several words or figures. */
function readRow(row: TextBox[]): { label: string; amounts: { value: number; box: TextBox }[] } {
  const figuresOnly = (item: TextBox) => item.str.trim().split(/\s+/).every(isAmountToken)
  // The figures are the items after the last word ("Loan - Director" keeps its dash).
  let end = row.length
  while (end > 0 && figuresOnly(row[end - 1])) end--
  const amounts = row.slice(end).flatMap((item) => item.str.trim().split(/\s+/).map((p) => ({ value: parseAmountToken(p) ?? 0, box: item })))
  return { label: key(row.slice(0, end).map((i) => i.str).join(' ')), amounts }
}

const sameAmounts = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.005)

/** The header's items on one baseline, as one box; several when it is printed more than once. */
function headerBoxes(rows: TextBox[][], header: string): Box[] {
  const want = key(header)
  if (!want) return []
  const out: Box[] = []
  for (const row of rows) {
    for (let start = 0; start < row.length; start++) {
      let text = ''
      for (let end = start; end < row.length; end++) {
        text += key(row[end].str)
        if (text === want) {
          out.push(union(row.slice(start, end + 1)))
          break
        }
        if (!want.startsWith(text)) break
      }
    }
  }
  return out
}

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))

export function locateLine(items: readonly TextBox[], query: LineQuery): LineLocation | null {
  const rows = baselines(items)
  const want = splitLine(query.text)
  const read = rows.map((row) => ({ row, ...readRow(row) }))

  // The whole line first: a label ending in a number ("… 30th June 2026") would
  // otherwise lose that number to the amounts.
  const whole = key(query.text)
  let candidates = whole ? read.filter((r) => key(r.row.map((i) => i.str).join(' ')) === whole) : []
  if (candidates.length === 0) {
    candidates = want.label
      ? read.filter((r) => r.label === want.label)
      : // A line printing figures only: match its figures.
        read.filter((r) => r.label === '' && want.amounts.length > 0 && sameAmounts(r.amounts.map((a) => a.value), want.amounts))
  }
  if (candidates.length > 1 && want.amounts.length > 0) {
    const exact = candidates.filter((r) => sameAmounts(r.amounts.map((a) => a.value), want.amounts))
    if (exact.length > 0) candidates = exact
  }
  if (candidates.length !== 1) return null
  const found = candidates[0]
  const rowBox = union(found.row)

  // The cell: the figure under the column header (the header nearest above the row).
  let cell: Box | null = null
  const headers = query.header ? headerBoxes(rows, query.header).filter((h) => h.y < rowBox.y) : []
  if (headers.length > 0) {
    const header = headers.reduce((best, h) => (h.y > best.y ? h : best))
    const under = found.amounts.filter((a) => overlap(a.box, header) > 0)
    if (under.length === 1) cell = under[0].box
    else if (under.length > 1) cell = under.reduce((best, a) => (overlap(a.box, header) > overlap(best.box, header) ? a : best)).box
  }
  if (!cell && query.amount !== undefined) {
    const amount = query.amount ?? 0
    const same = found.amounts.filter((a) => Math.abs(a.value - amount) < 0.005)
    if (same.length === 1) cell = same[0].box
  }
  return { row: rowBox, cell }
}
