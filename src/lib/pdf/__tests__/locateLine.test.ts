import { describe, expect, it } from 'vitest'
import { itemBox, locateLine, parseAmountToken, splitLine, type TextBox } from '../locateLine'

/** A synthetic balance sheet page: labels at x=40, five right-aligned columns of 90 wide. Synthetic data. */

const COLS = [300, 390, 480, 570, 660]
const HEADERS = ['30 JUNE 2026', '30 JUNE 2025', '30 JUNE 2024', '30 JUNE 2023', '30 JUNE 2022']
const H = 10

const t = (str: string, x: number, y: number, width = str.length * 5): TextBox => ({ str, x, y, width, height: H })
/** A figure right-aligned to its column's right edge (column x + 80). */
const fig = (str: string, col: number, y: number) => t(str, COLS[col] + 80 - str.length * 5, y)

function row(y: number, label: string | string[], figures: string[]): TextBox[] {
  const labels = Array.isArray(label) ? label : [label]
  let x = 40
  const out = labels.map((l) => {
    const item = t(l, x, y)
    x += item.width + 4
    return item
  })
  return [...out, ...figures.map((f, i) => fig(f, i, y))]
}

const header = HEADERS.flatMap((h, i) => {
  // Printed as two items on one baseline: "30 JUNE" and "2026".
  const [a, b, c] = h.split(' ')
  return [t(`${a} ${b}`, COLS[i] + 20, 80, 35), t(c, COLS[i] + 58, 80, 22)]
})

const page: TextBox[] = [
  t('Balance Sheet', 40, 40),
  ...header,
  t('Current Assets', 40, 110),
  ...row(125, 'Accounts Receivable', ['-', '100.00', '-', '-', '-']),
  ...row(140, 'Commission Flow', ['4,483.22', '4,483.22', '4,483.22', '4,483.22', '34,783.22']),
  ...row(155, ['Loan To New', 'Paragon Pty Ltd'], ['20,655.36', '20,655.36', '16,943.95', '16,943.95', '137,443.95']),
  ...row(170, 'Rounding', ['(0.05)', '-', '3,711.41', '3,711.43', '-']),
  ...row(185, 'Total Current Assets', ['315,138.53', '315,238.58', '25,138.58', '25,138.60', '172,227.17']),
  ...row(300, 'Card Trade', ['-', '-', '4,075.99', '7,750.67', '-']),
  ...row(400, 'Card Trade', ['32,301.19', '10,559.22', '-', '-', '-']),
]

describe('locateLine: a printed line and its amount on the page', () => {
  it('finds the row by its label and the cell under the column header', () => {
    const at = locateLine(page, { text: 'Commission Flow 4,483.22 4,483.22 4,483.22 4,483.22 34,783.22', header: '30 JUNE 2022', amount: 34783.22 })
    expect(at).not.toBeNull()
    expect(at!.row.y).toBe(140)
    expect(at!.row.x).toBe(40)
    expect(at!.cell).toMatchObject({ x: COLS[4] + 80 - 9 * 5, y: 140 })
  })

  it('tells apart columns printing the same figure', () => {
    const at = locateLine(page, { text: 'Commission Flow 4,483.22 4,483.22 4,483.22 4,483.22 34,783.22', header: '30 JUNE 2024', amount: 4483.22 })
    expect(at!.cell!.x).toBe(COLS[2] + 80 - 8 * 5)
  })

  it('reads brackets as a negative and a dash as nil', () => {
    const neg = locateLine(page, { text: 'Rounding (0.05) - 3,711.41 3,711.43 -', header: '30 JUNE 2026', amount: -0.05 })
    expect(neg!.cell!.x).toBe(COLS[0] + 80 - 6 * 5)
    const nil = locateLine(page, { text: 'Rounding (0.05) - 3,711.41 3,711.43 -', header: '30 JUNE 2025', amount: null })
    expect(nil!.cell!.x).toBe(COLS[1] + 80 - 5)
  })

  it('matches a label split into two items, whatever the spacing', () => {
    const at = locateLine(page, { text: 'Loan  To New Paragon Pty Ltd 20,655.36 20,655.36 16,943.95 16,943.95 137,443.95', header: '30 JUNE 2022', amount: 137443.95 })
    expect(at!.row.y).toBe(155)
    expect(at!.cell!.x).toBe(COLS[4] + 80 - 10 * 5)
  })

  it('falls back to the amount on the row when the header is not found', () => {
    const at = locateLine(page, { text: 'Total Current Assets 315,138.53 315,238.58 25,138.58 25,138.60 172,227.17', header: 'FY2022', amount: 172227.17 })
    expect(at!.cell!.x).toBe(COLS[4] + 80 - 10 * 5)
    // The same figure twice on the row, no header: the row only.
    const twice = locateLine(page, { text: 'Commission Flow 4,483.22 4,483.22 4,483.22 4,483.22 34,783.22', header: null, amount: 4483.22 })
    expect(twice!.row.y).toBe(140)
    expect(twice!.cell).toBeNull()
  })

  it('a label printed twice: the one whose figures match', () => {
    const at = locateLine(page, { text: 'Card Trade 32,301.19 10,559.22 - - -', header: '30 JUNE 2026', amount: 32301.19 })
    expect(at!.row.y).toBe(400)
  })

  it('a label ending in a number ("… 30th June 2026") still matches its line', () => {
    const items = [...header, ...row(120, 'Loan - Director up to 30th June 2026', ['(73,599.71)', '(55,752.18)', '130,374.28', '38,933.77', '46,778.94'])]
    const found = locateLine(items, { text: 'Loan - Director up to 30th June 2026 (73,599.71) (55,752.18) 130,374.28 38,933.77 46,778.94', header: '30 JUNE 2025', amount: -55752.18 })
    expect(found).not.toBeNull()
    expect(found!.cell!.x).toBe(COLS[1] + 80 - '(55,752.18)'.length * 5)
  })

  it('returns null when nothing matches or it cannot tell which', () => {
    expect(locateLine(page, { text: 'Motor Vehicle 1,000.00', header: '30 JUNE 2022', amount: 1000 })).toBeNull()
    expect(locateLine(page, { text: 'Card Trade 1.00 2.00', header: null, amount: 1 })).toBeNull()
    expect(locateLine([], { text: 'Commission Flow 34,783.22' })).toBeNull()
  })
})

describe('locateLine helpers', () => {
  it('parses printed amounts', () => {
    expect(parseAmountToken('(1,234.56)')).toBe(-1234.56)
    expect(parseAmountToken('-')).toBe(0)
    expect(parseAmountToken('$1,000')).toBe(1000)
    expect(parseAmountToken('Loan')).toBeNull()
  })

  it('splits a printed line into label and figures, keeping a dash inside the label', () => {
    expect(splitLine('Loan - Director (130,167.87) -')).toEqual({ label: 'loandirector', amounts: [-130167.87, 0] })
  })

  it('converts a pdf.js item through the viewport (origin top-left)', () => {
    // A 600 x 800 page at scale 1: viewport transform [1, 0, 0, -1, 0, 800].
    const box = itemBox([10, 0, 0, 10, 40, 700], 50, [1, 0, 0, -1, 0, 800])
    expect(box).toEqual({ x: 40, y: 90, width: 50, height: 10 })
  })
})
