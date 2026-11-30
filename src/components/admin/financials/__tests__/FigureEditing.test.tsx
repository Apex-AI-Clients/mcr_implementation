import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildPrintedComparison, type ComparisonDocument, type PrintedComparison } from '@/lib/printed/compare'
import type { MappingEntry } from '@/lib/printed/mapping'
import type { PrintedColumn, PrintedRow, PrintedStatement } from '@/lib/printed/types'
import type { PossibleLine } from '@/lib/printed/autoMapping'
import type { Meaning } from '@/lib/printed/meanings'
import type { IcaHeadline } from '@/lib/printed/headline'
import { suggestMapping } from '@/lib/printed/dictionary'
import { resolveKeyFigures } from '@/lib/keyFigures/engine'
import { headlineRowsFrom, possibleFrom } from '@/lib/keyFigures/views'
import { changedFigures } from '@/lib/keyFigures/store'
import type { ViewerPdf } from '@/lib/pdf/viewerPdf'
import { SourcedAmount } from '@/components/ui/SourcedAmount'
import { unsourcedAmounts } from '@/test/sourcedAmounts'

/**
 * Checking AND fixing a key figure in the source viewer, end to end: the real engine plays the server
 * (the fetch stub works the new figures out from the saved choice, as the route does), so the viewer
 * shows what the server answered without a reload. Synthetic statements only.
 */

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }))

const load = vi.fn<(id: string) => Promise<ViewerPdf>>()
vi.mock('@/lib/pdf/viewerPdf', () => ({ loadViewerPdf: (id: string) => load(id) }))

const { HeadlineFiguresTable } = await import('../HeadlineFiguresTable')

const fy = (y: number): PrintedColumn => ({ header: String(y), periodStart: `${y - 1}-07-01`, periodEnd: `${y}-06-30`, kind: 'annual', financialYear: y })
const current: PrintedColumn = { header: '30 Sep 2025', periodStart: '2025-07-01', periodEnd: '2025-09-30', kind: 'current_period', financialYear: 2026 }
const r = (path: string[], label: string, style: PrintedRow['style'], amount: number | null): PrintedRow => ({ page: 1, path, label, style, amounts: [amount], text: `${label} ${amount ?? '-'}` })
const sheet = (col: PrintedColumn): PrintedStatement => ({
  kind: 'balance_sheet',
  title: 'Balance Sheet',
  pages: [1],
  columns: [col],
  wholeDollars: true,
  rows: [
    r([], 'Assets', 'heading', null),
    r(['Assets', 'Current Assets'], 'Cash at Bank', 'line', 1000),
    r(['Assets', 'Current Assets'], 'Loan - Director', 'line', 50),
    r(['Assets', 'Current Assets'], 'Drawings - Keith', 'line', 20),
    r(['Assets', 'Current Assets'], 'Total Current Assets', 'subtotal', 1070),
    r(['Assets', 'Non-Current Assets'], 'Plant and Equipment', 'line', 400),
    r(['Assets', 'Non-Current Assets'], 'Total Non-Current Assets', 'subtotal', 400),
    r(['Assets'], 'Total Assets', 'subtotal', 1470),
  ],
})
const doc = (id: string, col: PrintedColumn): ComparisonDocument => ({ documentId: id, filename: `${id}.pdf`, uploadedAt: id, read: { status: 'read', pageCount: 1, statements: [sheet(col)], issues: [] } })

/** The PDF of a document: each printed line as a label and its amount, on one page. */
function fakePdf(id: string): ViewerPdf {
  const col = { fy2024: fy(2024), fy2025: fy(2025), sep2025: current }[id as 'fy2024' | 'fy2025' | 'sep2025']
  const st = sheet(col)
  const items = [{ str: col.header, x: 300, y: 60, width: 40, height: 10 }]
  st.rows.forEach((row, i) => {
    if (row.amounts[0] === null) return
    items.push({ str: row.label, x: 40, y: 100 + i * 20, width: row.label.length * 5, height: 10 })
    items.push({ str: String(row.amounts[0]), x: 320, y: 100 + i * 20, width: 30, height: 10 })
  })
  return { numPages: 1, page: async (n) => ({ number: n, width: 600, height: 800, items, render: vi.fn(async () => {}) }), destroy: vi.fn() }
}

const staff = (meaning: Meaning, rowKey: string, label: string): MappingEntry => ({ meaning, rowKey, label, nonePrinted: false, confirmedBy: 'Staff', confirmedAt: '2026-11-01T00:00:00Z' })
const NO_ICA: IcaHeadline = { status: 'none', cells: [] }
const NAMES = { directors: [], parties: [] }

/** What the server holds for the client: the comparison, the choices, the dismissals. */
function server(comparison: PrintedComparison, initial: MappingEntry[], possible: Partial<Record<Meaning, PossibleLine[]>> = {}) {
  let mapping = initial
  const dismissed = new Set<string>()
  const calls: { url: string; method: string; body: unknown }[] = []
  const answer = (touched: Meaning[]) => {
    const result = resolveKeyFigures({ comparison, mapping, possible, names: NAMES, dismissed })
    return changedFigures({ loaded: { comparison } as never, effective: { mapping, possible }, names: { directors: [], parties: [] }, dismissed }, result, touched)
  }
  const fetchStub = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ url, method: init?.method ?? 'GET', body })
    if (url.endsWith('/line-mapping')) {
      const sel = body.selection as Record<string, { rowKeys: string[] } | { none: true }>
      const rows = new Map(comparison.tables.flatMap((t) => t.rows.map((x) => [x.key, x.label] as const)))
      mapping = [
        ...mapping.filter((e) => !sel[e.meaning]),
        ...Object.entries(sel).flatMap(([m, a]) =>
          'rowKeys' in a ? a.rowKeys.map((k) => staff(m as Meaning, k, rows.get(k) ?? k)) : [{ meaning: m as Meaning, rowKey: '', label: null, nonePrinted: true, confirmedBy: 'Staff', confirmedAt: '2026-11-02T00:00:00Z' }],
        ),
      ]
      return { ok: true, json: async () => ({ ok: true, saved: mapping.length, ...answer(Object.keys(sel) as Meaning[]) }) }
    }
    dismissed.add(`${body.meaning}|${body.rowKey}`)
    return { ok: true, json: async () => ({ ok: true, ...answer([body.meaning]) }) }
  })
  return { fetchStub, calls, get mapping() { return mapping } }
}

function renderPage(initial: MappingEntry[], possible: Partial<Record<Meaning, PossibleLine[]>> = {}) {
  const comparison = buildPrintedComparison([doc('fy2024', fy(2024)), doc('fy2025', fy(2025)), doc('sep2025', current)])
  const key = (label: string) => comparison.tables.flatMap((t) => t.rows).find((x) => x.label === label)!.key
  const entries = initial.map((e) => ({ ...e, rowKey: key(e.label ?? '') }))
  const srv = server(comparison, entries, possible)
  vi.stubGlobal('fetch', srv.fetchStub)
  // The page as the server renders it for these choices; `refresh` re-renders it with the choices as saved so far (router.refresh()).
  const page = (mapping: MappingEntry[]) => {
    const kf = resolveKeyFigures({ comparison, mapping, possible, names: NAMES })
    return <HeadlineFiguresTable clientId="client-1" view="table" comparison={comparison} rows={headlineRowsFrom(kf, mapping, NO_ICA)} mapping={mapping} suggestions={suggestMapping(comparison)} possible={possibleFrom(kf)} />
  }
  const { rerender } = render(page(entries))
  const refresh = () => rerender(page(srv.mapping))
  return { srv, key, comparison, refresh }
}

const loanRow = () => document.querySelector('tr[data-row="loan_receivable"]') as HTMLElement
/** The current period's ⓘ on the director loan row. */
async function openLoan(amount: string) {
  const buttons = within(loanRow()).getAllByRole('button', { name: `Where ${amount} comes from` })
  await userEvent.click(buttons[buttons.length - 1])
  return screen.getByRole('dialog', { name: `Where ${amount} comes from` })
}

beforeEach(() => {
  refresh.mockReset()
  load.mockReset()
  load.mockImplementation(async (id) => fakePdf(id))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A row's ⓘ for one period: the cell of that column. */
const cellButton = (row: string, name: string) => {
  const buttons = within(document.querySelector(`tr[data-row="${row}"]`) as HTMLElement).getAllByRole('button', { name })
  return buttons[buttons.length - 1]
}

describe('the viewer stays open until staff close it', () => {
  it('removing the last line: the page reloads with the figure blank, the pop-up stays, says no line is used, and "+ Add" still works', async () => {
    const { srv, key, refresh } = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Loan - Director from Director loan account (Debit)' }))
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    expect(srv.calls[0].body).toEqual({ selection: { loan_receivable: { none: true } } })

    // The refreshed page: that figure's cells are blanks now, the ⓘ that opened the pop-up is gone.
    refresh()
    expect(within(loanRow()).queryByRole('button', { name: 'Where 50 comes from' })).toBeNull()
    const now = screen.getByRole('dialog')
    expect(within(now).getByTestId('no-lines').textContent).toBe('No line is used for this figure now. Point at a line in the PDF to add it.')
    expect(within(now).queryByRole('button', { name: /^Remove / })).toBeNull()

    // Still the PDF, and "+ Add" still saves and shows the new figure.
    await userEvent.click(await within(now).findByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Where 20 comes from' })).toBeTruthy())
    expect(srv.calls[1].body).toEqual({ selection: { loan_receivable: { rowKeys: [key('Drawings - Keith')] } } })
    refresh()
    expect(screen.getByRole('dialog', { name: 'Where 20 comes from' })).toBeTruthy()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove Drawings - Keith from Director loan account (Debit)' })).toBeTruthy()
    expect(within(screen.getByRole('dialog')).queryByTestId('no-lines')).toBeNull()
  })

  it.each([
    ['Close', async () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Escape', async () => userEvent.keyboard('{Escape}')],
    ['the backdrop', async () => userEvent.click(screen.getByTestId('source-viewer-backdrop'))],
  ])('closes only on %s, and focus goes to the figure ⓘ that is on the page now', async (_name, close) => {
    const { srv, refresh } = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Loan - Director from Director loan account (Debit)' }))
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    refresh()
    refresh()
    expect(screen.getByRole('dialog')).toBeTruthy()
    await close()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The ⓘ that opened it was replaced by the blank cell's; focus is on that one.
    expect(document.activeElement).toBe(cellButton('loan_receivable', 'Where — comes from'))
  })

  it('focus goes back to the ⓘ that opened it while that ⓘ is still on the page', async () => {
    renderPage([staff('loan_receivable', '', 'Loan - Director')])
    await openLoan('50')
    const opener = cellButton('loan_receivable', 'Where 50 comes from')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(opener)
  })
})

describe('a blank cell of a key figure', () => {
  it('has an ⓘ that opens the editable viewer for that period, with the PDF; the ATO balance dash and every amount stay sourced', async () => {
    renderPage([staff('loan_receivable', '', 'Loan - Director')])
    // The credit side prints nothing in any year: every cell is a dash with an ⓘ.
    const payable = document.querySelector('tr[data-row="loan_payable"]') as HTMLElement
    expect(payable.querySelectorAll('[data-sourced="yes"]')).toHaveLength(3)
    await userEvent.click(cellButton('loan_payable', 'Where — comes from'))
    const dialog = screen.getByRole('dialog', { name: 'Where — comes from' })
    expect(within(dialog).getByRole('heading', { level: 2, name: /Loan account director \(Credit\)/ })).toBeTruthy()
    expect(within(dialog).getByTestId('no-lines').textContent).toBe('No line is used for this figure now. Point at a line in the PDF to add it.')
    await waitFor(() => expect(load).toHaveBeenCalledWith('sep2025'))
    expect(await within(dialog).findByRole('button', { name: 'Add Drawings - Keith to Loan account director (Credit)' })).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: 'Download PDF' })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The ATO balance is not a key figure: its dash has no ⓘ. And no amount is shown without a source.
    expect(within(document.querySelector('tr[data-row="ica"]') as HTMLElement).queryByRole('button')).toBeNull()
    expect(unsourcedAmounts(document.body)).toEqual([])
  })

  it('in the cards view too: the dash in the latest line and in the year list each open it', async () => {
    const comparison = buildPrintedComparison([doc('fy2024', fy(2024)), doc('fy2025', fy(2025)), doc('sep2025', current)])
    const entries = [staff('loan_receivable', comparison.tables.flatMap((t) => t.rows).find((x) => x.label === 'Loan - Director')!.key, 'Loan - Director')]
    const kf = resolveKeyFigures({ comparison, mapping: entries, possible: {}, names: NAMES })
    vi.stubGlobal('fetch', vi.fn())
    render(<HeadlineFiguresTable clientId="client-1" view="cards" comparison={comparison} rows={headlineRowsFrom(kf, entries, NO_ICA)} mapping={entries} suggestions={suggestMapping(comparison)} possible={possibleFrom(kf)} />)
    const card = document.querySelector('[data-card="loan_payable"]') as HTMLElement
    const buttons = within(card).getAllByRole('button', { name: 'Where — comes from' })
    expect(buttons).toHaveLength(4)
    await userEvent.click(buttons[0])
    expect(within(screen.getByRole('dialog')).getByTestId('no-lines')).toBeTruthy()
  })

  it('an ⓘ with an editable figure but no page to save it stays a read-only pop-up of its own', async () => {
    const source = { from: ['Net profit', 'Profit and loss: no printed line.'], edit: { meaning: 'net_profit' as const, column: 'FY2025' } }
    render(<SourcedAmount value={null} source={source} />)
    await userEvent.click(screen.getByRole('button', { name: 'Where — comes from' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByTestId('no-lines')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('fixing a key figure in the source viewer', () => {
  it('the printed lines come first with a − each, the Details section is gone, and the order is lines, calculation, rule', async () => {
    renderPage([staff('loan_receivable', '', 'Loan - Director'), staff('loan_receivable', '', 'Drawings - Keith')])
    const dialog = await openLoan('70')
    const headings = within(dialog)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
    expect(headings).toEqual(['Where it\'s printed', 'The printed lines', 'Calculation', 'Rule'])
    expect(dialog.textContent).not.toContain('Details')
    expect(within(dialog).getByRole('button', { name: 'Remove Loan - Director from Director loan account (Debit)' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Remove Drawings - Keith from Director loan account (Debit)' })).toBeTruthy()
    expect(within(dialog).getByText('$50.00 + $20.00 = $70.00')).toBeTruthy()
  })

  it('− saves at once (no question), the remaining lines for every year, and shows the server\'s new figure at once', async () => {
    const { srv, key } = renderPage([staff('loan_receivable', '', 'Loan - Director'), staff('loan_receivable', '', 'Drawings - Keith')])
    const dialog = await openLoan('70')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Drawings - Keith from Director loan account (Debit)' }))
    expect(window.confirm).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Where 50 comes from' })).toBeTruthy())
    expect(srv.calls).toEqual([{ url: '/api/admin/clients/client-1/line-mapping', method: 'PUT', body: { selection: { loan_receivable: { rowKeys: [key('Loan - Director')] } } } }])
    const now = screen.getByRole('dialog', { name: 'Where 50 comes from' })
    // The lines, and no calculation, are the new figure's; the page reloads behind it.
    expect(within(now).queryByRole('button', { name: /Remove Drawings/ })).toBeNull()
    expect(within(now).queryByText('$50.00 + $20.00 = $70.00')).toBeNull()
    expect(refresh).toHaveBeenCalled()
  })

  it('the last line can be removed: the figure is saved as not printed and the PDF stays open to add the right line', async () => {
    const { srv } = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Loan - Director from Director loan account (Debit)' }))
    expect(window.confirm).not.toHaveBeenCalled()
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    expect(srv.calls[0].body).toEqual({ selection: { loan_receivable: { none: true } } })
    const now = screen.getByRole('dialog')
    expect(within(now).queryByRole('alert')).toBeNull()
    // The PDF is still there, with "+ Add" on its lines.
    expect(await within(now).findByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' })).toBeTruthy()
  })

  it('a server refusal is said inline and the figure stays as it was', async () => {
    const { srv } = renderPage([staff('loan_receivable', '', 'Loan - Director'), staff('loan_receivable', '', 'Drawings - Keith')])
    srv.fetchStub.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'That line is not on the balance sheet.' }) } as never)
    const dialog = await openLoan('70')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Drawings - Keith from Director loan account (Debit)' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe('That line is not on the balance sheet.')
    expect(screen.getByRole('dialog', { name: 'Where 70 comes from' })).toBeTruthy()
  })

  it('possible lines come after the printed lines; Not a loan account says so, and the line goes', async () => {
    const probe = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const drawings = probe.key('Drawings - Keith')
    cleanup()
    const { srv } = renderPage([staff('loan_receivable', '', 'Loan - Director')], {
      loan_receivable: [{ rowKey: drawings, label: 'Drawings - Keith', value: 20, column: 'current', why: 'Reads like a loan, director, related-party, beneficiary or trust account.' }],
    })
    const dialog = await openLoan('50')
    const list = within(dialog).getByTestId('possible-lines')
    expect(within(list).getByText('“Drawings - Keith”')).toBeTruthy()
    expect(within(list).getByText(/Reads like a loan/)).toBeTruthy()
    const headings = within(dialog)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
    expect(headings.indexOf('Possible lines')).toBeGreaterThan(headings.indexOf('The printed lines'))

    await userEvent.click(within(list).getByRole('button', { name: 'Not a loan account' }))
    await waitFor(() => expect(within(screen.getByRole('dialog')).queryByTestId('possible-lines')).toBeNull())
    expect(srv.calls).toEqual([{ url: '/api/admin/clients/client-1/line-dismissals', method: 'POST', body: { meaning: 'loan_receivable', rowKey: drawings } }])
  })

  it('Use it joins the confirmed lines and the figure and its calculation change at once', async () => {
    const probe = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const drawings = probe.key('Drawings - Keith')
    cleanup()
    const { srv } = renderPage([staff('loan_receivable', '', 'Loan - Director')], {
      loan_receivable: [{ rowKey: drawings, label: 'Drawings - Keith', value: 20, column: 'current', why: 'Reads like a loan account.' }],
    })
    const dialog = await openLoan('50')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use it' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Where 70 comes from' })).toBeTruthy())
    expect(srv.calls[0]).toMatchObject({ method: 'PUT', body: { selection: { loan_receivable: { rowKeys: [probe.key('Loan - Director'), drawings] } } } })
    const now = screen.getByRole('dialog', { name: 'Where 70 comes from' })
    expect(within(now).getByText('$50.00 + $20.00 = $70.00')).toBeTruthy()
    expect(within(now).queryByTestId('possible-lines')).toBeNull()
    expect(within(now).getByRole('button', { name: 'Remove Drawings - Keith from Director loan account (Debit)' })).toBeTruthy()
  })

  it('"+" on a printed line in the PDF adds it at once (no question) and the PDF then shows it as included', async () => {
    const { srv, key } = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    const add = await within(dialog).findByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' })
    // A line the figure already has offers "Included" and "−" instead.
    expect(within(dialog).getByRole('button', { name: 'Remove Loan - Director from Director loan account (Debit) (line in the PDF)' })).toBeTruthy()
    await userEvent.click(add)
    expect(window.confirm).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Where 70 comes from' })).toBeTruthy())
    expect(srv.calls[0].body).toEqual({ selection: { loan_receivable: { rowKeys: [key('Loan - Director'), key('Drawings - Keith')] } } })
    const now = screen.getByRole('dialog', { name: 'Where 70 comes from' })
    await waitFor(() => expect(within(now).getByRole('button', { name: 'Remove Drawings - Keith from Director loan account (Debit) (line in the PDF)' })).toBeTruthy())
    expect(within(now).queryByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' })).toBeNull()
  })

  it('a possible loan line offered to the SBR prediction also shows in the Debit pop-up (once), with the same actions', async () => {
    // No key-figure possible line is passed: the line comes from the prediction's director loan input.
    const probe = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const drawings = probe.key('Drawings - Keith')
    cleanup()
    const { srv, comparison } = renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const kf = resolveKeyFigures({ comparison, mapping: [staff('loan_receivable', probe.key('Loan - Director'), 'Loan - Director')], possible: {}, names: NAMES })
    expect(kf.prediction.directorLoanReceivable.possible.map((p) => p.rowKey)).toEqual([drawings])
    const dialog = await openLoan('50')
    const list = within(dialog).getByTestId('possible-lines')
    expect(within(list).getAllByRole('button', { name: 'Use it' })).toHaveLength(1)
    expect(within(list).getByText('“Drawings - Keith”')).toBeTruthy()
    expect(within(list).getByRole('button', { name: 'Not a loan account' })).toBeTruthy()
    await userEvent.click(within(list).getByRole('button', { name: 'Use it' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Where 70 comes from' })).toBeTruthy())
    expect(srv.calls[0].body).toEqual({ selection: { loan_receivable: { rowKeys: [probe.key('Loan - Director'), drawings] } } })
    expect(within(screen.getByRole('dialog')).queryByTestId('possible-lines')).toBeNull()
  })

  it('the pill that adds a PDF line sits beside its own row, centred on it, never above another row', async () => {
    renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    const add = await within(dialog).findByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' })
    const pill = add.parentElement!
    expect(pill.className).toContain('left-full')
    expect(pill.className).toContain('top-1/2')
    expect(pill.className).not.toContain('bottom-full')
  })

  it('the PDF rows are reachable by keyboard: one tab stop, the arrow keys between lines', async () => {
    renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    await within(dialog).findByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' })
    const actions = [...dialog.querySelectorAll<HTMLElement>('[data-row-action]')]
    expect(actions.length).toBeGreaterThan(3)
    expect(actions.filter((a) => a.tabIndex === 0)).toHaveLength(1)
    actions[0].focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(actions[1])
    expect(actions[1].tabIndex).toBe(0)
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(actions[actions.length - 1])
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(actions[0])
  })

  it('a single-line figure: "+" says it replaces the line, and saves that one line', async () => {
    const { srv, key } = renderPage([staff('total_current_assets', '', 'Total Current Assets')])
    const row = document.querySelector('tr[data-row="total_current_assets"]') as HTMLElement
    const buttons = within(row).getAllByRole('button', { name: /^Where 1,070 comes from$/ })
    await userEvent.click(buttons[buttons.length - 1])
    const dialog = screen.getByRole('dialog')
    const use = await within(dialog).findByRole('button', { name: 'Use Total Assets for Total current assets' })
    await userEvent.click(use)
    expect(window.confirm).not.toHaveBeenCalled()
    await waitFor(() => expect(srv.calls).toHaveLength(1))
    expect(srv.calls[0].body).toEqual({ selection: { total_current_assets: { rowKeys: [key('Total Assets')] } } })
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Where 1,470 comes from' })).toBeTruthy())
  })

  it('the document picker lists the statement PDFs and switches the PDF, by mouse and by keyboard', async () => {
    renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    await waitFor(() => expect(load).toHaveBeenCalledWith('sep2025'))
    const picker = within(dialog).getByRole('combobox', { name: 'Statement PDF' })
    expect(picker.textContent).toContain('sep2025.pdf')
    expect(picker.tagName).toBe('BUTTON')
    expect(dialog.querySelector('select')).toBeNull()
    await userEvent.click(picker)
    const options = within(screen.getByRole('listbox', { name: 'Statement PDF' })).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['fy2024.pdf', 'fy2025.pdf', 'sep2025.pdf'])
    await userEvent.click(options[0])
    await waitFor(() => expect(load).toHaveBeenCalledWith('fy2024'))
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Statement PDF' }).textContent).toContain('fy2024.pdf'))
    expect(within(dialog).getByRole('link', { name: 'Download PDF' }).getAttribute('href')).toBe('/api/admin/documents/fy2024/download?redirect=1')
    // Rows of that statement can be added too.
    await within(dialog).findByRole('button', { name: 'Add Drawings - Keith to Director loan account (Debit)' })

    within(dialog).getByRole('combobox', { name: 'Statement PDF' }).focus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await waitFor(() => expect(load).toHaveBeenCalledWith('fy2025'))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('Escape closes the picker without closing the viewer', async () => {
    renderPage([staff('loan_receivable', '', 'Loan - Director')])
    const dialog = await openLoan('50')
    const picker = within(dialog).getByRole('combobox', { name: 'Statement PDF' })
    await userEvent.click(picker)
    expect(screen.getByRole('listbox')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('every other amount stays read-only: no − or "+", no picker', async () => {
    // An amount that is not a key figure's: its source has no figure behind it.
    render(<SourcedAmount value={1500} source={{ from: ['Total bank'], link: { kind: 'pdf', documentId: 'sep2025', page: 1 }, printed: [{ label: 'Cash at Bank', amount: 1000, source: { documentId: 'sep2025', filename: 'sep2025.pdf', page: 1, text: 'Cash at Bank 1000', header: '30 Sep 2025' } }] }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Where $1,500 comes from' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: /^Remove / })).toBeNull()
    expect(within(dialog).queryByRole('combobox')).toBeNull()
    expect(within(dialog).queryByTestId('possible-lines')).toBeNull()
    expect(dialog.querySelector('[data-row-action]')).toBeNull()
  })
})
