import { describe, expect, it } from 'vitest'
import { comparisonDocuments, printedCandidates, printedLinesSource, rowKeyOfSource } from '../sources'
import type { CellSource, ComparisonRow } from '@/lib/printed/compare'
import type { PrintedRowStyle } from '@/lib/printed/types'
import { figureBlankSource, figureSourceFrom } from '@/lib/keyFigures/figureSource'
import type { KeyFigure } from '@/lib/keyFigures/engine'

/** Fixing a key figure in the viewer: which row a printed line is, which files, which rows a PDF page prints. Synthetic data. */

const place = (documentId: string, page: number, text: string, header = '2025'): CellSource => ({ documentId, filename: `${documentId}.pdf`, page, text, header })

function row(key: string, label: string, style: PrintedRowStyle, cells: { value: number; source: CellSource; restated?: CellSource[] }[]): ComparisonRow {
  return {
    key,
    path: ['Assets'],
    label,
    style,
    cells: cells.map((c) => ({ printed: true, value: c.value, source: c.source, restated: (c.restated ?? []).map((s) => ({ value: c.value, report: 'the FY2026 report', source: s })), check: null })),
  }
}

const rows: ComparisonRow[] = [
  { key: 'h', path: [], label: 'Assets', style: 'heading', cells: [] },
  row('bs|loan', 'Loan - Director', 'line', [{ value: 50, source: place('d25', 2, 'Loan - Director 50'), restated: [place('d26', 3, 'Loan - Director 50', '2025')] }, { value: 60, source: place('d26', 3, 'Loan - Director 60', '2026') }]),
  row('bs|draw', 'Drawings - Keith', 'line', [{ value: 20, source: place('d25', 2, 'Drawings - Keith 20') }]),
  row('bs|total', 'Total Assets', 'total', [{ value: 70, source: place('d25', 2, 'Total Assets 70') }]),
]
const tables = [{ kind: 'balance_sheet' as const, title: 'Balance Sheet', rows }]
const pl = { kind: 'profit_and_loss' as const, title: 'Profit and Loss', rows: [row('pl|net', 'Net Profit', 'total', [{ value: 9, source: place('p25', 1, 'Net Profit 9') }])] }

describe('rowKeyOfSource', () => {
  it('finds the comparison row a printed line is, by file, page and the printed line', () => {
    expect(rowKeyOfSource(tables, place('d25', 2, 'Drawings - Keith 20'))).toBe('bs|draw')
    expect(rowKeyOfSource(tables, place('d26', 3, 'Loan - Director 60', '2026'))).toBe('bs|loan')
  })
  it('a line printed again in a later report (restated) is the same row', () => {
    expect(rowKeyOfSource(tables, place('d26', 3, 'Loan - Director 50', '2025'))).toBe('bs|loan')
  })
  it('null for a line that is not a row', () => {
    expect(rowKeyOfSource(tables, place('d25', 9, 'Nothing here 1'))).toBeNull()
  })
})

describe('comparisonDocuments', () => {
  it('lists each PDF the comparison reads once, in order of appearance, with its file name', () => {
    expect(comparisonDocuments({ tables: [...tables, pl] })).toEqual([
      { id: 'd25', filename: 'd25.pdf' },
      { id: 'd26', filename: 'd26.pdf' },
      { id: 'p25', filename: 'p25.pdf' },
    ])
  })
})

describe('printedCandidates', () => {
  it('every line of the statement the figure is on (headings are not lines), with each place it is printed', () => {
    const found = printedCandidates({ tables: [...tables, pl] }, 'balance_sheet')
    expect(found.map((c) => c.rowKey)).toEqual(['bs|loan', 'bs|draw', 'bs|total'])
    expect(found[0]).toEqual({
      rowKey: 'bs|loan',
      label: 'Loan - Director',
      at: [
        { documentId: 'd25', page: 2, text: 'Loan - Director 50', header: '2025' },
        { documentId: 'd26', page: 3, text: 'Loan - Director 50', header: '2025' },
        { documentId: 'd26', page: 3, text: 'Loan - Director 60', header: '2026' },
      ],
    })
    expect(printedCandidates({ tables: [...tables, pl] }, 'profit_and_loss').map((c) => c.rowKey)).toEqual(['pl|net'])
  })
})

describe('printedLinesSource: one person\'s account', () => {
  it('flattens the person\'s own lines and names the person and the net above them', () => {
    const line = (label: string, printed: number) => ({ label, value: printed, printed, source: place('d25', 2, `${label} ${printed}`), rule: null })
    const s = printedLinesSource(
      'Director loan account (Debit)',
      'Balance sheet, FY2025',
      [{ ...line('Matthew Trow', 216238.19), label: 'Matthew Trow', value: 216238.19, parts: [line('Loan - Matthew Trow', 300000), line('Drawings - Matthew Trow', -83761.81)] }, line('Loan - Other', 10)],
      226248.19,
    )
    expect(s.printed?.map((p) => [p.label, p.group])).toEqual([
      ['Loan - Matthew Trow', 'Matthew Trow — net $216,238.19'],
      ['Drawings - Matthew Trow', 'Matthew Trow — net $216,238.19'],
      ['Loan - Other', undefined],
    ])
  })
})

describe('figureSourceFrom: a figure as the save route answers with it', () => {
  const comparison = { columns: [{ key: 'FY2025', kind: 'annual' as const, financialYear: 2025, periodStart: '2024-07-01', periodEnd: '2025-06-30' }], tables } as never
  const figure = (cell: KeyFigure['cells'][string]): KeyFigure => ({ meaning: 'loan_receivable', label: 'Director loan account (Debit)', origin: [], cells: { FY2025: cell }, possible: [], notCounted: [] })

  it('a figure with lines: the lines, the calculation, and the figure it can be edited as', () => {
    const line = (label: string, v: number) => ({ label, value: v, printed: v, source: place('d25', 2, `${label} ${v}`), hint: null })
    const s = figureSourceFrom(figure({ value: 70, status: 'chosen', lines: [line('Loan - Director', 50), line('Drawings - Keith', 20)] }), comparison, 0, '/mapping')
    expect(s.edit).toEqual({ meaning: 'loan_receivable', column: 'FY2025' })
    expect(s.printed?.map((p) => p.label)).toEqual(['Loan - Director', 'Drawings - Keith'])
    expect(s.calculation).toBe('$50.00 + $20.00 = $70.00')
    expect(s.link).toEqual({ kind: 'pdf', documentId: 'd25', page: 2 })
  })

  it('a figure being prepared says why; one with no value points to Confirm key figures; both stay editable', () => {
    const held = figureSourceFrom(figure({ value: null, status: 'being_prepared', lines: [], reasons: ['The balance sheet does not add up'] }), comparison, 0, '/mapping')
    expect(held.from).toContain('The balance sheet does not add up')
    expect(held.edit?.meaning).toBe('loan_receivable')
    const none = figureSourceFrom(figure({ value: null, status: 'none', lines: [] }), comparison, 0, '/mapping')
    expect(none.link).toEqual({ kind: 'href', href: '/mapping', label: 'Confirm key figures' })
    expect(none.edit?.column).toBe('FY2025')
  })
})

describe('figureBlankSource: a key figure cell that shows a dash', () => {
  const columns = [{ key: 'FY2025', kind: 'annual' as const, financialYear: 2025, periodStart: '2024-07-01', periodEnd: '2025-06-30' }]
  const statements = [{ statement: 'balance_sheet', source: { documentId: 'd25', filename: 'd25.pdf', uploadedAt: '', kind: 'annual', label: 'Annual', header: '2025' }, chosen: null, alsoIn: [] }]

  it('has no lines, can be edited as that figure and period, and carries the statement PDF so a line can be added', () => {
    const s = figureBlankSource('loan_receivable', { columns, tables, periodSources: [{ column: 'FY2025', statements, endsDiffer: null }] } as never, 0, '/mapping')
    expect(s.edit).toEqual({ meaning: 'loan_receivable', column: 'FY2025' })
    expect(s.printed).toBeUndefined()
    expect(s.link).toEqual({ kind: 'pdf', documentId: 'd25', page: null })
  })

  it('without a statement for the period: still editable, pointing to Confirm key figures', () => {
    const s = figureBlankSource('loan_receivable', { columns, tables, periodSources: [{ column: 'FY2025', statements: [{ ...statements[0], source: null }], endsDiffer: null }] } as never, 0, '/mapping')
    expect(s.edit?.column).toBe('FY2025')
    expect(s.link).toEqual({ kind: 'href', href: '/mapping', label: 'Confirm key figures' })
  })
})
