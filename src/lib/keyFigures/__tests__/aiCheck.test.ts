import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildPrintedComparison, type ComparisonDocument } from '@/lib/printed/compare'
import { autoMapping } from '@/lib/printed/autoMapping'
import type { PrintedColumn, PrintedRow } from '@/lib/printed/types'

/** The independent AI check (Stage 5): Claude's two answers against the engine. Synthetic statements; Claude mocked. */

const ask = vi.fn()
vi.mock('@/lib/ai/openrouterClient', () => ({
  askClaude: (...a: unknown[]) => ask(...a),
  keyFigureCheckEnabled: () => process.env.KEY_FIGURE_AI_CHECK !== 'off',
  aiSummariesEnabled: () => false,
}))
vi.mock('@/lib/alerts/developerAlert', () => ({ raiseDeveloperAlert: vi.fn(async () => 'sent') }))
vi.mock('@/lib/printed/mappingStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/printed/mappingStore')>()),
  loadMaskRecords: vi.fn(async () => ({ client: ['Example Trading Pty Ltd'], directors: ['Pat Example'], relatedCompanies: [], beneficiaries: [] })),
}))
const { raiseDeveloperAlert } = await import('@/lib/alerts/developerAlert')
const { keyFiguresFor } = await import('../store')
const { keyFigureCheckPrompt, parseCheckAnswer, CHECKED_FIGURES } = await import('@/lib/ai/keyFigureCheck')
const { maskedLines } = await import('@/lib/ai/keyFigureChoice')
const { LabelMasker } = await import('@/lib/ai/maskLabels')

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const r = (path: string[], label: string, style: PrintedRow['style'], ...amounts: (number | null)[]): PrintedRow => ({ page: 1, path, label, style, amounts, text: label })

function sheet() {
  const doc: ComparisonDocument = {
    documentId: 'bs',
    filename: 'Example Trading balance sheet.pdf',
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
          rows: [
            r([], 'Assets', 'heading', null),
            r(['Assets'], 'Current Assets', 'heading', null),
            r(['Assets', 'Current Assets'], 'Cash at Bank', 'line', 1_000),
            r(['Assets', 'Current Assets'], 'Total Current Assets', 'subtotal', 1_000),
            r(['Assets'], 'Total Assets', 'subtotal', 1_000),
            r([], 'Liabilities', 'heading', null),
            r(['Liabilities'], 'Current Liabilities', 'heading', null),
            r(['Liabilities', 'Current Liabilities'], 'Loan - Pat Example', 'line', -300),
            r(['Liabilities', 'Current Liabilities'], 'Loan', 'line', -50),
          ],
        },
      ],
    },
  }
  return buildPrintedComparison([doc])
}

function inputs() {
  const c = sheet()
  const names = { directors: ['Pat Example'], parties: ['Example Trading Pty Ltd'] }
  const auto = autoMapping(c, [], names)
  return { loaded: { comparison: c, builtAt: null, unread: 0, documents: [] }, effective: { mapping: auto.entries, possible: auto.possible }, names, dismissed: new Set<string>() }
}

/** An answer as Claude would give it: the ids of the lines, with their contributions. */
function answer(debit: { id: number; amount: number }[]) {
  const c = sheet()
  const lines = maskedLines(c, new LabelMasker({ client: [], directors: ['Pat Example'], relatedCompanies: [], beneficiaries: [] }))
  const id = (label: string) => lines.find((l) => l.row.label === label)!.id
  const body: Record<string, Record<string, unknown>> = {}
  for (const m of CHECKED_FIGURES) body[m] = { FY2026: [] }
  body.loan_receivable.FY2026 = debit.map((d) => ({ id: d.id, amount: d.amount }))
  body.total_current_assets.FY2026 = [{ id: id('Total Current Assets'), amount: 1_000 }]
  body.total_assets.FY2026 = [{ id: id('Total Assets'), amount: 1_000 }]
  return { text: JSON.stringify(body), model: 'anthropic/claude-sonnet-5.5', generationId: 'gen' }
}
const lineId = (label: string) =>
  maskedLines(sheet(), new LabelMasker({ client: [], directors: ['Pat Example'], relatedCompanies: [], beneficiaries: [] })).find((l) => l.row.label === label)!.id

function fakeDb() {
  const rows: Record<string, unknown>[] = []
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows.find((x) => x.is_current) ?? null, error: null }) }
  return {
    rows,
    db: {
      from: () => ({
        select: () => q,
        insert: async (row: Record<string, unknown>) => (rows.push({ id: `s${rows.length}`, ...row }), { error: null }),
        update: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: [{ id: 's0' }], error: null }) }) }) }),
      }),
    } as never,
  }
}

beforeEach(() => {
  ask.mockReset()
  vi.mocked(raiseDeveloperAlert).mockClear()
  process.env.KEY_FIGURE_AI_CHECK = ''
})
afterEach(() => {
  delete process.env.KEY_FIGURE_AI_CHECK
})

describe('what Claude is sent', () => {
  it('masked names, the amounts per period, the staff decisions; never a file name', () => {
    const c = sheet()
    const lines = maskedLines(c, new LabelMasker({ client: ['Example Trading Pty Ltd'], directors: ['Pat Example'], relatedCompanies: [], beneficiaries: [] }))
    const prompt = keyFigureCheckPrompt(c, lines, [], new Set())
    expect(prompt).toContain('Loan - [director 1] | FY2026: -300.00')
    expect(prompt).not.toContain('Pat Example')
    expect(prompt).not.toContain('Example Trading')
    expect(prompt).not.toContain('balance sheet.pdf')
    expect(prompt).toContain('NEVER COUNTED UNLESS STAFF CHOSE IT')
  })
})

describe('reading the answer', () => {
  it('a contribution that is not the line\'s printed amount voids that figure', () => {
    const c = sheet()
    const lines = maskedLines(c, new LabelMasker({ client: [], directors: [], relatedCompanies: [], beneficiaries: [] }))
    const good = parseCheckAnswer(JSON.stringify({ loan_receivable: { FY2026: [{ id: lineId('Loan - Pat Example'), amount: 300 }] } }), c, lines)
    expect(good.loan_receivable?.FY2026).toMatchObject({ value: 300 })
    const bad = parseCheckAnswer(JSON.stringify({ loan_receivable: { FY2026: [{ id: lineId('Loan - Pat Example'), amount: 299 }] } }), c, lines)
    expect(bad.loan_receivable?.FY2026).toBe('invalid')
  })
})

describe('the check after a change', () => {
  it('both answers agree with the engine: shown, the check stored as agreed', async () => {
    ask.mockResolvedValue(answer([{ id: lineId('Loan - Pat Example'), amount: 300 }]))
    const { db, rows } = fakeDb()
    const snap = await keyFiguresFor(db, 'c1', inputs(), { aiCheck: true })
    expect(ask).toHaveBeenCalledTimes(2)
    expect(snap.aiCheck.status).toBe('agreed')
    expect(snap.result.figures.loan_receivable?.cells.FY2026.value).toBe(300)
    expect((rows[0].ai_check as { status: string }).status).toBe('agreed')
    expect(raiseDeveloperAlert).not.toHaveBeenCalled()
  })

  it('both answers disagree with the engine: "Being prepared", the prediction waits, one alert with masked labels', async () => {
    // Claude counts the unnamed "Loan" too: 350, the engine 300.
    ask.mockResolvedValue(answer([{ id: lineId('Loan - Pat Example'), amount: 300 }, { id: lineId('Loan'), amount: 50 }]))
    const { db } = fakeDb()
    const snap = await keyFiguresFor(db, 'c1', inputs(), { aiCheck: true })
    expect(snap.aiCheck.status).toBe('disagreed')
    expect(snap.result.figures.loan_receivable?.cells.FY2026).toMatchObject({ value: null, status: 'being_prepared' })
    expect(snap.result.prediction.directorLoanReceivable.value).toBeNull()
    const alert = vi.mocked(raiseDeveloperAlert).mock.calls[0][1]
    expect(alert.lines.join('\n')).toContain('loan_receivable FY2026: engine 300, AI 350')
    expect(alert.lines.join('\n')).not.toContain('Pat Example')
  })

  it('the two answers differ from each other: unsure, the engine stands', async () => {
    ask.mockResolvedValueOnce(answer([{ id: lineId('Loan - Pat Example'), amount: 300 }])).mockResolvedValueOnce(answer([{ id: lineId('Loan'), amount: 50 }]))
    const { db } = fakeDb()
    const snap = await keyFiguresFor(db, 'c1', inputs(), { aiCheck: true })
    expect(snap.aiCheck.cells.loan_receivable?.FY2026).toBe('unsure')
    expect(snap.result.figures.loan_receivable?.cells.FY2026.value).toBe(300)
  })

  it('Claude unavailable: the engine stands, the alert log says the check did not run', async () => {
    ask.mockRejectedValue(Object.assign(new Error('down'), { name: 'AiUnavailableError' }))
    const { db } = fakeDb()
    const snap = await keyFiguresFor(db, 'c1', inputs(), { aiCheck: true })
    expect(snap.aiCheck).toMatchObject({ status: 'not_run', reason: 'failed: AiUnavailableError' })
    expect(snap.result.figures.loan_receivable?.cells.FY2026.value).toBe(300)
    expect(vi.mocked(raiseDeveloperAlert).mock.calls[0][1].subject).toContain('did not run')
  })

  it('off with the kill switch: not asked, the engine stands', async () => {
    process.env.KEY_FIGURE_AI_CHECK = 'off'
    const { db } = fakeDb()
    const snap = await keyFiguresFor(db, 'c1', inputs(), { aiCheck: true })
    expect(ask).not.toHaveBeenCalled()
    expect(snap.aiCheck.status).toBe('not_run')
  })

  it('a page load never asks Claude', async () => {
    const { db } = fakeDb()
    const snap = await keyFiguresFor(db, 'c1', inputs())
    expect(ask).not.toHaveBeenCalled()
    expect(snap.aiCheck.reason).toContain('page load')
  })
})
