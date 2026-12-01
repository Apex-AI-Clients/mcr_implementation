import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildPrintedComparison, type ComparisonDocument, type PrintedComparison } from '@/lib/printed/compare'
import type { MappingEntry } from '@/lib/printed/mapping'
import type { PrintedColumn, PrintedRow, PrintedStatement } from '@/lib/printed/types'
import type { Meaning } from '@/lib/printed/meanings'
import type { IcaHeadline } from '@/lib/printed/headline'
import { resolveKeyFigures } from '@/lib/keyFigures/engine'
import { headlineRowsFrom, possibleFrom } from '@/lib/keyFigures/views'
import { changedFigures } from '@/lib/keyFigures/store'
import type { ViewerPdf } from '@/lib/pdf/viewerPdf'

/**
 * The director loan's source viewer on the SBR prediction page, end to end: the real engine plays the server
 * (the fetch stub works the new figures out from the saved choice, as the save routes do), so the viewer and the
 * page show the recomputed NET figure (Debit less Credit) after each change. Synthetic statements only.
 */

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }))

const load = vi.fn<(id: string) => Promise<ViewerPdf>>()
vi.mock('@/lib/pdf/viewerPdf', () => ({ loadViewerPdf: (id: string) => load(id) }))

const { OutcomePredictionClient } = await import('../OutcomePredictionClient')

const FY2026: PrintedColumn = { header: '2026', periodStart: '2025-07-01', periodEnd: '2026-06-30', kind: 'annual', financialYear: 2026 }
const r = (path: string[], label: string, style: PrintedRow['style'], amount: number | null): PrintedRow => ({ page: 1, path, label, style, amounts: [amount], text: `${label} ${amount ?? '-'}` })
const sheet: PrintedStatement = {
  kind: 'balance_sheet',
  title: 'Balance Sheet',
  pages: [1],
  columns: [FY2026],
  wholeDollars: true,
  rows: [
    r([], 'Assets', 'heading', null),
    r(['Assets', 'Current Assets'], 'Cash at Bank', 'line', 1000),
    r(['Assets', 'Current Assets'], 'Current Account - Keith', 'line', 50),
    r(['Assets', 'Current Assets'], 'Drawings - Keith', 'line', 20),
    r(['Assets', 'Current Assets'], 'Total Current Assets', 'subtotal', 1070),
    r(['Assets'], 'Total Assets', 'subtotal', 1070),
    r([], 'Liabilities', 'heading', null),
    r(['Liabilities', 'Current Liabilities'], 'Funds Introduced - Keith', 'line', 30),
    r(['Liabilities', 'Current Liabilities'], 'Total Current Liabilities', 'subtotal', 30),
    r(['Liabilities'], 'Total Liabilities', 'subtotal', 30),
  ],
}
const comparison: PrintedComparison = buildPrintedComparison([{ documentId: 'fy2026', filename: 'fy2026.pdf', uploadedAt: '1', read: { status: 'read', pageCount: 1, statements: [sheet], issues: [] } } as ComparisonDocument])
const key = (label: string) => comparison.tables.flatMap((t) => t.rows).find((x) => x.label === label)!.key

const fakePdf = (): ViewerPdf => {
  const items = [{ str: FY2026.header, x: 300, y: 60, width: 40, height: 10 }]
  sheet.rows.forEach((row, i) => {
    if (row.amounts[0] === null) return
    items.push({ str: row.label, x: 40, y: 100 + i * 20, width: row.label.length * 5, height: 10 })
    items.push({ str: String(row.amounts[0]), x: 320, y: 100 + i * 20, width: 30, height: 10 })
  })
  return { numPages: 1, page: async (n) => ({ number: n, width: 600, height: 800, items, render: vi.fn(async () => {}) }), destroy: vi.fn() }
}

const staff = (meaning: Meaning, label: string): MappingEntry => ({ meaning, rowKey: key(label), label, nonePrinted: false, confirmedBy: 'Staff', confirmedAt: '2026-11-01T00:00:00Z' })
const NO_ICA: IcaHeadline = { status: 'none', cells: [] }
const NAMES = { directors: [], parties: [] }
const MAPPING_URL = '/clients/c1/financials-comparison/mapping'
const isLoan = (m: string | null) => m === 'loan_receivable' || m === 'loan_payable'

const AUTO = {
  cumulativeDaysLate: 450,
  numberOfLateLodgements: 9,
  daysSinceLastPayment: 120,
  creditorAmount: 250_000,
  creditorSource: 'ATO account statement',
  creditorMissing: null,
  latestFinancialYear: 2026,
  hasLodgement: true,
  hasFinancials: true,
  creditorHints: { creditCards: null, cashLoans: null, bankOverdraft: null, tradeSuppliers: null },
  savedCreditors: null,
}
const READY = { canPredict: true, waitingFor: [], dpn: true, dpnDetail: '' }

/** What the prediction page hands the client for these choices (page.tsx). */
function autoFor(mapping: MappingEntry[]) {
  const kf = resolveKeyFigures({ comparison, mapping, possible: {}, names: NAMES })
  const loan = kf.detail.directorLoan
  return {
    ...AUTO,
    directorLoanReceivableAmount: loan.amount,
    directorLoanAsOf: loan.asOf,
    directorLoanBalanceSheet: 'FY2026 balance sheet',
    directorLoan: loan,
    mappingUrl: MAPPING_URL,
    directorLoanEditing: {
      column: comparison.columns[0].key,
      comparison,
      rows: headlineRowsFrom(kf, mapping, NO_ICA).filter((row) => isLoan(row.meaning)),
      mapping: mapping.filter((e) => isLoan(e.meaning)),
      possible: { loan_receivable: possibleFrom(kf).loan_receivable ?? [] },
    },
  }
}

/** The server: holds the choices, answers a save with the figures it touched. */
function server(initial: MappingEntry[]) {
  let mapping = initial
  const calls: { url: string; body: unknown }[] = []
  const stub = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body))
    calls.push({ url, body })
    const sel = body.selection as Record<string, { rowKeys: string[] } | { none: true }>
    const rows = new Map(comparison.tables.flatMap((t) => t.rows.map((x) => [x.key, x.label] as const)))
    mapping = [
      ...mapping.filter((e) => !sel[e.meaning]),
      ...Object.entries(sel).flatMap(([m, a]) => ('rowKeys' in a ? a.rowKeys.map((k) => staff(m as Meaning, rows.get(k) ?? k)) : [])),
    ]
    const result = resolveKeyFigures({ comparison, mapping, possible: {}, names: NAMES })
    const changed = changedFigures({ loaded: { comparison } as never, effective: { mapping, possible: {} }, names: { directors: [], parties: [] }, dismissed: new Set() }, result, Object.keys(sel) as Meaning[])
    return { ok: true, json: async () => ({ ok: true, ...changed }) }
  })
  return { stub, calls, get mapping() { return mapping } }
}

function renderPage(mapping: MappingEntry[], { finalised = false } = {}) {
  const srv = server(mapping)
  vi.stubGlobal('fetch', srv.stub)
  const page = (m: MappingEntry[]) => (
    <OutcomePredictionClient
      clientId="c1"
      clientName="Example Trading"
      initialAuto={autoFor(m)}
      initialPrediction={null}
      initialFinalisation={finalised ? { finalised: true, finalisedAt: '2026-11-30T00:00:00Z', finalisedBy: 'Staff', unlockedAt: null, unlockedBy: null } : null}
      readiness={READY}
    />
  )
  const { rerender } = render(page(mapping))
  // router.refresh(): the server renders the page again with the choices as saved.
  return { srv, reload: () => rerender(page(srv.mapping)) }
}

const BOTH_SIDES = () => [staff('loan_receivable', 'Current Account - Keith'), staff('loan_receivable', 'Drawings - Keith'), staff('loan_payable', 'Funds Introduced - Keith')]

beforeEach(() => {
  refresh.mockReset()
  load.mockReset()
  load.mockImplementation(async () => fakePdf())
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the prediction page: the director loan ⓘ opens the viewer with the PDF', () => {
  it('shows the PDF, lists the lines of both sides each with a −, and the net calculation; a click finds the line in the PDF', async () => {
    renderPage(BOTH_SIDES())
    // Debit 70 less credit 30 = $40.
    await userEvent.click(screen.getByRole('button', { name: 'Where $40 comes from' }))
    const dialog = screen.getByRole('dialog', { name: 'Where $40 comes from' })
    await waitFor(() => expect(load).toHaveBeenCalledWith('fy2026'))
    expect(within(dialog).getByRole('link', { name: 'Download PDF' })).toBeTruthy()
    for (const label of ['Current Account - Keith', 'Drawings - Keith', 'Funds Introduced - Keith']) {
      expect(within(dialog).getByRole('button', { name: `Remove ${label} from Director loan account (Debit)` })).toBeTruthy()
    }
    expect(within(dialog).getByText('Credit line (owed by the company) · page 1')).toBeTruthy()
    expect(dialog.textContent).toContain('Keith $70.00 less $30.00 = $40.00')
    // Clicking a printed line selects it (the PDF scrolls to it and marks it).
    const credit = within(dialog).getByRole('button', { name: /^Funds Introduced - Keith/ })
    await userEvent.click(credit)
    expect(credit.getAttribute('aria-pressed')).toBe('true')
  })

  it('− on a Credit line saves it on its own side, and the viewer and the page show the new net; the pop-up stays open', async () => {
    const { srv, reload } = renderPage(BOTH_SIDES())
    await userEvent.click(screen.getByRole('button', { name: 'Where $40 comes from' }))
    const dialog = screen.getByRole('dialog', { name: 'Where $40 comes from' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Funds Introduced - Keith from Director loan account (Debit)' }))
    // No confirm; the Credit side is emptied (it holds that line), the Debit side is left alone.
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    expect(srv.calls[0].body).toEqual({ selection: { loan_payable: { none: true } } })
    // The viewer shows the recomputed NET: $70, no credit line.
    const now = await screen.findByRole('dialog', { name: 'Where $70 comes from' })
    expect(within(now).queryByRole('button', { name: /Remove Funds Introduced - Keith/ })).toBeNull()
    expect(within(now).getByRole('button', { name: 'Remove Current Account - Keith from Director loan account (Debit)' })).toBeTruthy()
    expect(refresh).toHaveBeenCalled()
    // The page reloads behind it with the new figure; the pop-up is still there.
    reload()
    expect(screen.getByRole('dialog', { name: 'Where $70 comes from' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Where $70 comes from' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Where $40 comes from' })).toBeNull()
  })

  it('− on a Debit line keeps the other Debit line and the Credit line', async () => {
    const { srv } = renderPage(BOTH_SIDES())
    await userEvent.click(screen.getByRole('button', { name: 'Where $40 comes from' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove Drawings - Keith from Director loan account (Debit)' }))
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    expect(srv.calls[0].body).toEqual({ selection: { loan_receivable: { rowKeys: [key('Current Account - Keith')] } } })
    // 50 less 30 = $20, both sides still listed.
    const now = await screen.findByRole('dialog', { name: 'Where $20 comes from' })
    expect(within(now).getByRole('button', { name: 'Remove Funds Introduced - Keith from Director loan account (Debit)' })).toBeTruthy()
  })

  it('the last line can be removed (the figure is then $0) and the pop-up stays open with the PDF', async () => {
    const { srv, reload } = renderPage([staff('loan_receivable', 'Current Account - Keith')])
    await userEvent.click(screen.getByRole('button', { name: 'Where $50 comes from' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove Current Account - Keith from Director loan account (Debit)' }))
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    expect(srv.calls[0].body).toEqual({ selection: { loan_receivable: { none: true } } })
    const now = await screen.findByRole('dialog', { name: 'Where $0 comes from' })
    reload()
    expect(screen.getByRole('dialog', { name: 'Where $0 comes from' })).toBe(now)
    expect(within(now).getByRole('link', { name: 'Download PDF' })).toBeTruthy()
  })

  it('"+ Add" on a PDF line adds it to the Debit side; a line already on the Credit side is not offered', async () => {
    const { srv } = renderPage([staff('loan_receivable', 'Current Account - Keith'), staff('loan_payable', 'Funds Introduced - Keith')])
    await userEvent.click(screen.getByRole('button', { name: 'Where $20 comes from' }))
    const dialog = screen.getByRole('dialog', { name: 'Where $20 comes from' })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' }))
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    expect(srv.calls[0].body).toEqual({ selection: { loan_receivable: { rowKeys: [key('Current Account - Keith'), key('Drawings - Keith')] } } })
    // 70 less 30 = $40.
    expect(await screen.findByRole('dialog', { name: 'Where $40 comes from' })).toBeTruthy()
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Add Funds Introduced - Keith to Director loan account (Debit)' })).toBeNull()
  })
})

describe('the prediction page: finalised', () => {
  it('opens the viewer with the PDF but read-only: no −, no + Add, no possible lines', async () => {
    renderPage(BOTH_SIDES(), { finalised: true })
    await userEvent.click(screen.getByRole('button', { name: 'Where $40 comes from' }))
    const dialog = screen.getByRole('dialog', { name: 'Where $40 comes from' })
    await waitFor(() => expect(load).toHaveBeenCalledWith('fy2026'))
    expect(within(dialog).getByRole('link', { name: 'Download PDF' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: /^Funds Introduced - Keith/ })).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(within(dialog).queryByRole('button', { name: /^Remove / })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /^Add / })).toBeNull()
    expect(within(dialog).queryByTestId('possible-lines')).toBeNull()
  })
})
