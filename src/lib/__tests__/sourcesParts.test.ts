import { describe, expect, it } from 'vitest'
import { printedLinesSource, printedParts } from '../sources'
import type { ComparisonRow } from '@/lib/printed/compare'
import type { PrintedAmount, PrintedRowStyle } from '@/lib/printed/types'

/** "Lines that make it up": the printed lines under a printed total, in one column. Synthetic data. */

const src = (label: string, page = 1, documentId = 'bs-1') => ({ documentId, filename: 'balance-sheet.pdf', page, text: `${label} …`, header: '30 JUNE 2022' })

function row(label: string, style: PrintedRowStyle, path: string[], value: PrintedAmount, { printed = true, page = 1, documentId = 'bs-1' } = {}): ComparisonRow {
  return {
    key: label,
    path,
    label,
    style,
    cells: [printed ? { printed: true, value, source: src(label, page, documentId), restated: [], check: null } : { printed: false, value: null, source: null, restated: [], check: null }],
  }
}

const CA = ['Assets', 'Current Assets']
const rows: ComparisonRow[] = [
  row('Assets', 'heading', [], null),
  row('Bank', 'heading', ['Assets'], null),
  row('Cheque Account', 'line', ['Assets', 'Bank'], 500),
  row('Total Bank', 'subtotal', ['Assets', 'Bank'], 500),
  row('Current Assets', 'heading', ['Assets'], null),
  row('Accounts Receivable', 'line', CA, null),
  row('Commission Flow', 'line', CA, 34783.22),
  row('Other Debtors', 'line', CA, null, { printed: false }),
  row('Loan To Related Co', 'line', CA, 137443.95, { page: 2 }),
  row('Rounding', 'line', CA, 0),
  row('Total Current Assets', 'subtotal', CA, 172227.17, { page: 2 }),
]

describe('printedParts', () => {
  it('the printed lines under the same heading that carry an amount, in order, with their pages, and the check', () => {
    const found = printedParts(rows, rows.length - 1, 0)!
    // "Accounts Receivable -" and "Rounding 0.00" add nothing to this column's total: left out.
    expect(found.parts.map((p) => [p.label, p.amount, p.source?.page])).toEqual([
      ['Commission Flow', 34783.22, 1],
      ['Loan To Related Co', 137443.95, 2],
    ])
    expect(found.check).toEqual({ sum: '34,783.22 + 137,443.95 = 172,227.17', ok: true, note: 'The lines add up to the printed total.' })
  })

  it('says plainly when the lines do not add up', () => {
    const off = rows.map((r) => (r.label === 'Total Current Assets' ? { ...r, cells: [{ ...r.cells[0], value: 172000 }] } : r))
    const found = printedParts(off, off.length - 1, 0)!
    expect(found.check!.ok).toBe(false)
    expect(found.check!.note).toMatch(/^These lines add up to 172,227.17, not the printed total/)
  })

  it('takes off a "Less" line printed positive, and stops at a section printed before', () => {
    const pl: ComparisonRow[] = [
      row('Total Bank', 'subtotal', ['Assets'], 10),
      row('Equipment', 'line', ['Assets'], 1000),
      row('Less Accumulated Depreciation', 'line', ['Assets'], 400),
      row('Total Fixed', 'subtotal', ['Assets'], 600),
    ]
    expect(printedParts(pl, 3, 0)!.check!.sum).toBe('1,000.00 − 400.00 = 600.00')
    expect(printedParts(pl, 3, 0)!.parts).toHaveLength(2)
  })

  it('nothing for a line, or a total with no lines directly under it', () => {
    expect(printedParts(rows, 6, 0)).toBeNull()
    const nested: ComparisonRow[] = [row('Cash', 'line', ['Assets', 'Bank'], 5), row('Total Assets', 'total', ['Assets'], 5)]
    expect(printedParts(nested, 1, 0)).toBeNull()
  })
})

describe('printedLinesSource: the printed lines for the source viewer', () => {
  it('lists each printed line with its source, and the statement as context', () => {
    const s = printedLinesSource('Total current assets', 'Balance sheet, FY2022', [{ label: 'Total Current Assets', value: 172227.17, printed: 172227.17, source: src('Total Current Assets'), rule: null }], 172227.17)
    expect(s.context).toBe('Balance sheet, FY2022')
    expect(s.printed).toEqual([{ label: 'Total Current Assets', amount: 172227.17, source: src('Total Current Assets') }])
  })
})
