import { describe, it, expect } from 'vitest'
import { buildPrintedComparison, type ComparisonDocument } from '@/lib/printed/compare'
import type { PrintedColumn, PrintedRow } from '@/lib/printed/types'
import { autoMapping } from '@/lib/printed/autoMapping'
import { changedFigures, changedParts, fingerprint, keyFiguresFor, type KeyFigureInputs } from '../store'
import { diffSummaries, summarise } from '../summary'
import { possibleFrom } from '../views'
import { ENGINE_VERSION } from '../engine'

/** The stored key figures (migration 0068): worked out again only when an input changes. Synthetic. */

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const r = (path: string[], label: string, style: PrintedRow['style'], ...amounts: (number | null)[]): PrintedRow => ({ page: 1, path, label, style, amounts, text: label })

function inputs({ loan = -5_000, unread = 0, dismissed = [] as string[] } = {}): KeyFigureInputs {
  const doc: ComparisonDocument = {
    documentId: 'bs',
    filename: 'bs.pdf',
    uploadedAt: '',
    read: {
      status: 'read',
      pageCount: 1,
      issues: [],
      statements: [
        {
          kind: 'balance_sheet',
          title: 'Balance Sheet',
          pages: [1],
          columns: [fy(2026)],
          wholeDollars: false,
          rows: [r([], 'Liabilities', 'heading', null), r(['Liabilities'], 'Current Liabilities', 'heading', null), r(['Liabilities', 'Current Liabilities'], 'Loan - Director', 'line', loan)],
        },
      ],
    },
  }
  const comparison = buildPrintedComparison([doc])
  const auto = autoMapping(comparison, [], {})
  return {
    loaded: { comparison, builtAt: null, unread, documents: [doc] },
    effective: { mapping: auto.entries, possible: auto.possible },
    names: { directors: [], parties: [] },
    dismissed: new Set(dismissed),
  }
}

/** A key_figure_snapshots table in memory, with the calls the store makes. */
function fakeDb({ missing = false } = {}) {
  const rows: Record<string, unknown>[] = []
  const calls: string[] = []
  const query = (filters: [string, unknown][] = []) => {
    const match = (row: Record<string, unknown>) => filters.every(([k, v]) => row[k] === v)
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => query([...filters, [k, v]]),
      maybeSingle: async () => (missing ? { data: null, error: { code: '42P01' } } : { data: rows.find(match) ?? null, error: null }),
    }
    return q
  }
  const db = {
    from: () => ({
      select: () => query(),
      update: (patch: Record<string, unknown>) => {
        const run = (filters: [string, unknown][]) => ({
          eq: (k: string, v: unknown) => run([...filters, [k, v]]),
          select: async () => {
            calls.push('update')
            const hit = rows.filter((row) => filters.every(([k, v]) => row[k] === v))
            hit.forEach((row) => Object.assign(row, patch))
            return { data: hit.map((row) => ({ id: row.id })), error: null }
          },
        })
        return run([])
      },
      insert: async (row: Record<string, unknown>) => {
        calls.push('insert')
        rows.push({ id: `s${rows.length + 1}`, ...row })
        return { error: null }
      },
    }),
  }
  return { db: db as never, rows, calls }
}

describe('fingerprint', () => {
  it('is the same for the same inputs, and says which part changed', () => {
    const a = fingerprint(inputs())
    expect(fingerprint(inputs()).hash).toBe(a.hash)
    expect(a.parts.engine).toBe(ENGINE_VERSION)
    expect(changedParts(a.parts, fingerprint(inputs({ loan: -6_000 })).parts)).toBe('documents')
    expect(changedParts(a.parts, fingerprint(inputs({ dismissed: ['loan_receivable|x'] })).parts)).toBe('choices')
    expect(changedParts({ ...a.parts, engine: 'older' }, a.parts)).toBe('engine')
    expect(changedParts(null, a.parts)).toBe('first')
  })
})

describe('keyFiguresFor', () => {
  it('works the result out and stores it the first time, then uses it as stored', async () => {
    const { db, rows, calls } = fakeDb()
    const first = await keyFiguresFor(db, 'c1', inputs())
    expect(first).toMatchObject({ reason: 'first', stored: true })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ client_id: 'c1', engine_version: ENGINE_VERSION, is_current: true, reason: 'first' })
    const again = await keyFiguresFor(db, 'c1', inputs())
    expect(again).toMatchObject({ reason: 'stored', stored: true })
    expect(again.result.prediction.directorLoanReceivable.value).toBe(5_000)
    expect(calls).toEqual(['insert'])
  })

  it('a changed input: the old result is kept as history, the new one is current, with why', async () => {
    const { db, rows } = fakeDb()
    await keyFiguresFor(db, 'c1', inputs())
    const changed = await keyFiguresFor(db, 'c1', inputs({ loan: -6_000 }))
    expect(changed).toMatchObject({ reason: 'documents', stored: true })
    expect(rows.map((x) => [x.is_current, x.reason])).toEqual([
      [false, 'first'],
      [true, 'documents'],
    ])
    expect(changed.result.prediction.directorLoanReceivable.value).toBe(6_000)
  })

  it('never stores a result while statements are still being read, nor before migration 0068', async () => {
    const half = fakeDb()
    expect(await keyFiguresFor(half.db, 'c1', inputs({ unread: 1 }))).toMatchObject({ stored: false, reason: 'not stored (statements still being read)' })
    expect(half.rows).toHaveLength(0)
    const before = fakeDb({ missing: true })
    const r0 = await keyFiguresFor(before.db, 'c1', inputs())
    expect(r0).toMatchObject({ stored: false })
    expect(r0.result.prediction.directorLoanReceivable.value).toBe(5_000)
  })
})

describe('the release diff', () => {
  it('lists every figure and input that differs, before → after', () => {
    const { db } = fakeDb({ missing: true })
    return Promise.all([keyFiguresFor(db, 'c1', inputs()), keyFiguresFor(db, 'c1', inputs({ loan: -6_000 }))]).then(([a, b]) => {
      expect(diffSummaries(summarise(a.result), summarise(b.result))).toEqual([
        'loan_receivable FY2026: 5000 → 6000',
        'prediction directorLoanReceivable: 5000 → 6000',
      ])
      expect(diffSummaries(summarise(a.result), summarise(a.result))).toEqual([])
    })
  })
})

describe('changedFigures: what a save route answers with', () => {
  it('a loan line answers for both loan figures; another figure only for itself; the choices say what is chosen', async () => {
    const i = inputs()
    const { result } = await keyFiguresFor(fakeDb().db, 'c1', i)
    const loan = changedFigures(i, result, ['loan_receivable'])
    expect(Object.keys(loan.figures).sort()).toEqual(['loan_payable', 'loan_receivable'])
    expect(loan.figures.loan_receivable?.cells.FY2026.value).toBe(5_000)
    expect(loan.choices.loan_receivable).toMatchObject({ notPrinted: false, auto: true })
    expect(loan.choices.loan_receivable?.rowKeys).toHaveLength(1)
    expect(loan.periods.map((p) => p.key)).toEqual(['FY2026'])
    const other = changedFigures(i, result, ['net_profit'])
    expect(Object.keys(other.figures)).toEqual(['net_profit'])
  })

  it('a loan line also answers with the director loan of the prediction (net, with its lines), so its page shows the new figure at once; another figure does not', async () => {
    const i = inputs()
    const { result } = await keyFiguresFor(fakeDb().db, 'c1', i)
    expect(changedFigures(i, result, ['loan_payable']).directorLoan).toEqual(result.detail.directorLoan)
    expect(changedFigures(i, result, ['loan_receivable']).directorLoan?.basis).toBe('net')
    expect(changedFigures(i, result, ['net_profit'])).not.toHaveProperty('directorLoan')
  })

  it('the figures after a choice are stored before anything else runs: a changed choice is a new current result, with no AI check', async () => {
    const { db, rows } = fakeDb()
    await keyFiguresFor(db, 'c1', inputs())
    const base = inputs()
    const after = { ...base, effective: { ...base.effective, mapping: [] }, dismissed: new Set(['loan_receivable|x']) }
    const snapshot = await keyFiguresFor(db, 'c1', after)
    expect(snapshot).toMatchObject({ stored: true, reason: 'choices' })
    expect(rows.map((x) => [x.is_current, x.reason])).toEqual([
      [false, 'first'],
      [true, 'choices'],
    ])
    // Not run here: the check is left for after the answer (refreshKeyFigures), never worked out on the way.
    expect(snapshot.aiCheck.status).toBe('not_run')
  })
})

describe('possibleFrom: the lines the viewer offers', () => {
  it('the director loan lines the prediction offers join the key figure ones, a line both offer shows once, and the save answer carries them', async () => {
    const i = inputs()
    const { result } = await keyFiguresFor(fakeDb().db, 'c1', i)
    const line = (rowKey: string) => ({ rowKey, label: rowKey, value: 10, column: 'FY2026', why: 'Reads like a loan.' })
    const kf = structuredClone(result)
    kf.figures.loan_receivable!.possible = [line('a'), line('b')]
    kf.prediction.directorLoanReceivable.possible = [
      { rowKey: 'b', label: 'b', value: 10, hint: 'Printed as a negative amount.' },
      { rowKey: 'c', label: 'c', value: 88, hint: 'Printed as a negative amount.' },
    ]
    const offered = possibleFrom(kf)
    expect(offered.loan_receivable?.map((p) => p.rowKey)).toEqual(['a', 'b', 'c'])
    expect(offered.loan_receivable?.[2]).toMatchObject({ value: 88, why: 'Printed as a negative amount.' })
    expect(changedFigures(i, kf, ['loan_receivable']).possible.loan_receivable?.map((p) => p.rowKey)).toEqual(['a', 'b', 'c'])
  })
})
