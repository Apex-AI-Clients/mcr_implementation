// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { amountHeadings, columnHeading, columnLabels, describeDaysLeft, describeDeadline, summariseNotices } from '../summary'
import { buildDpnCsv } from '../exportCsv'
import { buildDpnPdf, pdfSafe } from '../exportPdf'
import { readPdfPageLines } from '@/lib/pdf/pageLines'
import { dpnDeadline } from '../checks'
import type { DpnNoticeView } from '../view'
import type { StoredNotice } from '../stored'
import type { DpnRow, DpnType } from '../types'
import { SYNTHETIC } from './fixtures/notice'
import { proveNotice } from '@/lib/dpn/proof'

/**
 * The DPN summary rules and its exports. Synthetic names and figures only.
 */

function row(from: string, to: string, c2: number, c3: number, c4: number, c5: number): DpnRow {
  return { periodFrom: from, periodTo: to, column2: c2, column3: c3, column4: c4, column5: c5 }
}

const Q1 = (c3: number, c4: number) => row('2025-01-01', '2025-03-31', c3, c3, c4, c3 - c4)
const Q2 = (c3: number, c4: number) => row('2025-04-01', '2025-06-30', c3, c3, c4, c3 - c4)

let nextId = 1
function view(options: {
  type?: DpnType
  director?: string
  issuedOn?: string
  rows?: DpnRow[]
  source?: 'parsed' | 'manual'
  status?: StoredNotice['status']
  issues?: string[]
  read?: boolean
}): DpnNoticeView {
  const id = `doc-${nextId++}`
  const issuedOn = options.issuedOn ?? '2026-09-30'
  const notice: StoredNotice = {
    id: `n-${id}`,
    documentId: id,
    source: options.source ?? 'parsed',
    status: options.status ?? 'read',
    manualReason: options.status === 'needs_manual' ? 'table_unreadable' : null,
    reviewReasons: [],
    reference: `REF-${id}`,
    issuedOn,
    type: options.type ?? 'paygw',
    companyName: 'EXAMPLE TRADING PTY LTD',
    acn: '000000019',
    directorName: options.director ?? 'MR JANE Q SAMPLE',
    rows: options.rows ?? [Q1(1_000_00, 600_00)],
    tableLayout: 'five_column',
    totals: null,
    enteredBy: null,
    enteredAt: null,
  }
  return {
    documentId: id,
    filename: `${id}.pdf`,
    notice: options.read === false ? null : notice,
    issues: options.issues ?? [],
    deadline: options.read === false ? null : dpnDeadline(issuedOn),
    proof: options.read === false ? null : proveNotice(notice, null),
  }
}

const TODAY = '2026-10-17'

describe('summariseNotices — current and history', () => {
  it('makes the newest notice per director and type current, and totals only that', () => {
    const older = view({ issuedOn: '2026-03-01', rows: [Q1(5_000_00, 5_000_00)] })
    const newer = view({ issuedOn: '2026-09-30', rows: [Q1(1_000_00, 600_00)] })
    const summary = summariseNotices([older, newer], TODAY)

    expect(summary.notices.map((n) => [n.documentId, n.standing])).toEqual([
      [newer.documentId, 'current'],
      [older.documentId, 'history'],
    ])
    expect(summary.companyByType[0].totals.column3).toBe(1_000_00)
    expect(summary.directors[0].overall.column3).toBe(1_000_00)
  })

  it('treats differently printed names of one director as one person', () => {
    const summary = summariseNotices(
      [
        view({ director: 'MR JANE Q SAMPLE', issuedOn: '2026-09-30' }),
        view({ director: 'MS J SAMPLE', issuedOn: '2026-03-01' }),
      ],
      TODAY,
    )
    expect(summary.directors).toHaveLength(1)
    expect(summary.notices.map((n) => n.standing)).toEqual(['current', 'history'])
  })

  it('keeps PAYG withholding and GST apart, each with its own current notice', () => {
    const summary = summariseNotices([view({ type: 'paygw' }), view({ type: 'gst' })], TODAY)
    expect(summary.notices.every((n) => n.standing === 'current')).toBe(true)
    expect(summary.companyByType.map((t) => t.type)).toEqual(['paygw', 'gst'])
  })

  it('keeps an earlier notice current when it covers different periods than a newer notice of the same type', () => {
    const jan = view({ issuedOn: '2026-01-20', rows: [Q1(5_000_00, 5_000_00)] })
    const jun = view({ issuedOn: '2026-06-04', rows: [Q2(2_000_00, 2_000_00)] })
    const summary = summariseNotices([jan, jun], TODAY)

    expect(summary.notices.map((n) => [n.documentId, n.standing])).toEqual([
      [jun.documentId, 'current'],
      [jan.documentId, 'current'],
    ])
    expect(summary.companyByType[0].totals.column3).toBe(7_000_00)
    expect(summary.companyByType[0].periods).toBe(2)
    expect(summary.directors[0].overall.column3).toBe(7_000_00)
  })
})

describe('summariseNotices — directors and the company', () => {
  it('counts a period shared by two directors once for the company, from the newer notice', () => {
    const jane = view({ director: 'Jane Sample', issuedOn: '2026-09-30', rows: [Q1(1_000_00, 600_00), Q2(2_000_00, 0)] })
    // Raj's notice is older and shows Q1 before a payment.
    const raj = view({ director: 'Raj Example', issuedOn: '2026-08-01', rows: [Q1(1_500_00, 900_00)] })
    const summary = summariseNotices([jane, raj], TODAY)

    expect(summary.directors.map((d) => [d.directorName, d.overall.column3])).toEqual([
      ['Jane Sample', 3_000_00],
      ['Raj Example', 1_500_00],
    ])
    // Q1 from Jane's newer notice (1,000) + Q2 (2,000), not 4,500.
    expect(summary.companyByType[0]).toMatchObject({ periods: 2, totals: { column3: 3_000_00, column4: 600_00 } })
    expect(summary.company.column3).toBe(3_000_00)
  })

  it('gives each type its earliest current deadline', () => {
    const summary = summariseNotices(
      [
        view({ director: 'Jane Sample', issuedOn: '2026-09-30' }),
        view({ director: 'Raj Example', issuedOn: '2026-09-20' }),
      ],
      TODAY,
    )
    expect(summary.companyByType[0].earliestDeadline).toBe('2026-10-11')
  })

  it('leaves out notices that are unread or waiting for manual entry', () => {
    const waiting = [view({ read: false }), view({ status: 'needs_manual' })]
    const summary = summariseNotices([view({}), ...waiting], TODAY)
    expect(summary.waiting.map((w) => w.documentId)).toEqual(waiting.map((w) => w.documentId))
    expect(summary.notices).toHaveLength(1)
  })

  it('counts days left from today', () => {
    const [notice] = summariseNotices([view({ issuedOn: '2026-09-30' })], TODAY).notices
    expect(notice.daysLeft).toBe(4)
  })
})

describe('labels', () => {
  it('follows the notice wording, with the deadline in Column 4', () => {
    expect(columnLabels('paygw', '2026-10-21')).toEqual({
      column2: 'Amount withheld',
      column3: 'Unpaid',
      column4:
        'Removed if the company appoints an SBR practitioner, administrator or liquidator, or pays, by 21 Oct 2026',
      column5: 'Stays with the director unless paid',
    })
    expect(columnLabels('gst', null).column2).toBe('Net amount from the latest Business Activity Statement')
  })

  it("heads each column as the notice's second header row does", () => {
    expect(amountHeadings(['paygw'])).toEqual({
      column2: 'Amount withheld',
      column3: "Amount the Commissioner thinks is the unpaid amount of the company's liability",
      column4: "Unpaid amount of the company's liability notified on or before the end of 3 months after the due day",
      column5: "Unpaid amount of the company's liability not notified on or before the end of 3 months after the due day",
    })
    expect(columnHeading('column1', ['paygw'])).toBe('Particular withholding period')
    expect(columnHeading('column1', ['gst'])).toBe('Particular period')
    expect(columnHeading('column2', ['gst'])).toBe('Net amount from the latest Business Activity Statement')
  })

  it('gives both column 2 headings for a mix of types, and a plain one when the wording is not known', () => {
    expect(columnHeading('column2', ['paygw', 'gst', 'paygw'])).toBe(
      'Amount withheld / Net amount from the latest Business Activity Statement',
    )
    expect(columnHeading('column2', ['sgc'])).toBe('Amount of superannuation guarantee charge less late payment offset (if any)')
    expect(columnHeading('column2', [null])).toBe('Amount on the notice')
    expect(columnHeading('column2', [])).toBe('Amount on the notice')
    expect(columnHeading('column1', [])).toBe('Period')
  })

  it.each([
    [4, '4 days left'],
    [1, '1 day left'],
    [0, 'Due today'],
    [-1, '21-day deadline passed on 22 Oct 2026'],
    [-3, '21-day deadline passed on 22 Oct 2026'],
  ])('says %i days as "%s"', (days, text) => {
    expect(describeDaysLeft(days, '2026-10-22')).toBe(text)
  })

  it('names a passed deadline by its date, never as days left', () => {
    expect(describeDeadline(-25, '2026-10-22')).toBe('21-day deadline passed on 22 Oct 2026')
    expect(describeDeadline(4, '2026-10-22')).toBe('Deadline 22 Oct 2026 · 4 days left')
  })
})

const META = { clientName: 'Example Trading', asAtIso: TODAY }

function sampleSummary() {
  return summariseNotices(
    [
      view({ type: 'paygw', director: SYNTHETIC.director, rows: [Q1(1_000_00, 600_00)], issues: ['Check, this "row"'] }),
      view({ type: 'gst', director: SYNTHETIC.director, source: 'manual', rows: [Q2(2_000_00, 500_00)] }),
      view({ read: false }),
    ],
    TODAY,
  )
}

describe('buildDpnCsv', () => {
  const csv = buildDpnCsv(sampleSummary(), META)

  it('carries the company totals with their plain-English labels', () => {
    expect(csv).toContain("PAYG withholding,Amount the Commissioner thinks is the unpaid amount of the company's liability,Unpaid,1000.00")
    expect(csv).toContain(
      `PAYG withholding,Unpaid amount of the company's liability notified on or before the end of 3 months after the due day,"Removed if the company appoints an SBR practitioner, administrator or liquidator, or pays, by 21 Oct 2026",600.00`,
    )
  })

  it(`heads its tables with the notices' own wording, never "Column 2"`, () => {
    expect(csv).not.toMatch(/\bCol(umn)? [1-5]\b/)
    // PAYG withholding and GST together: both column 2 headings.
    expect(csv).toContain('Amount withheld / Net amount from the latest Business Activity Statement')
  })

  it('marks how each notice was read, and escapes free text', () => {
    expect(csv).toContain('Read automatically,"Check, this ""row"""')
    expect(csv).toContain('Entered manually')
  })

  it('lists files not in the totals, and says where the figures come from', () => {
    expect(csv).toMatch(/Not in the totals/)
    expect(csv.trim().split('\r\n').pop()).toBe(
      '"Figures come from ATO director penalty notices supplied by the client, read automatically or entered manually as marked."',
    )
  })

  it('holds no address', () => {
    expect(csv).not.toContain(SYNTHETIC.street)
    expect(csv).not.toContain(SYNTHETIC.suburb)
  })
})

describe('buildDpnPdf', () => {
  it('is real text, with the source note and page number on every page', async () => {
    const bytes = await buildDpnPdf(sampleSummary(), META)
    const { pages } = await readPdfPageLines(bytes, 20)
    const text = pages.map((p) => p.join('\n'))

    expect(text[0]).toContain('Director penalty notices')
    expect(text[0]).toContain('What the company owes, by type')
    expect(text.join('\n')).toContain('$1,000.00')
    expect(text.join('\n')).toMatch(/or pays, by 21 Oct 2026/)
    text.forEach((page, i) => {
      expect(page).toContain(
        'Figures come from ATO director penalty notices supplied by the client, read automatically or entered manually as marked.',
      )
      expect(page).toContain(`Page ${i + 1} of ${text.length}`)
    })
    expect(text.join('\n')).not.toContain(SYNTHETIC.street)
  })

  it("heads its tables with the notices' own wording, never a column number", async () => {
    const { pages } = await readPdfPageLines(await buildDpnPdf(sampleSummary(), META), 20)
    const text = pages.map((p) => p.join(' ')).join(' ').replace(/\s+/g, ' ')
    expect(text).not.toMatch(/\bCol(umn)? [1-5]\b/)
    // Wrapped headings read back line by line across columns, so look for
    // pieces of them rather than whole phrases.
    expect(text).toContain('Commissioner')
    expect(text).toContain('thinks is the unpaid')
    expect(text).toContain('liability not notified')
    expect(text).toContain('Amount withheld')
  })

  it('runs onto more pages when there are many notices', async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      view({ director: `Director ${String.fromCharCode(65 + (i % 26))}${i} Example`, issuedOn: '2026-09-30' }),
    )
    const { pages } = await readPdfPageLines(await buildDpnPdf(summariseNotices(many, TODAY), META), 20)
    expect(pages.length).toBeGreaterThan(1)
  })

  it('folds characters the PDF font cannot draw rather than failing', () => {
    expect(pdfSafe('Zoë Ngụyễn — “Ltd”')).toBe('Zoe Nguyen - "Ltd"')
    expect(pdfSafe('李')).toBe('?')
  })
})
