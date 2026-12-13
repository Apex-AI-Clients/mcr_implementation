import { columnLabels, type DpnSummary } from './summary'
import { directorNameMatches } from './checks'
import { DPN_TYPE_LABEL, type DpnType } from './types'

/**
 * The director penalty notices' own figures, in dollars, for the lodgement
 * report's DPN panel and its AI summary: the company's current notices,
 * each type + period counted once (summary.ts). Null when no notice on file
 * has figures, and the report falls back to its estimate from the ATO account.
 *
 *   unpaid             column 3: unpaid amount
 *   removable          column 4: removed if an SBR practitioner, administrator
 *                      or liquidator is appointed, or it is paid, by the deadline
 *   staysWithDirector  column 5: stays with the director unless paid
 */
export interface DpnNoticeFigures {
  unpaid: number
  removable: number
  staysWithDirector: number
  /** The earliest deadline among the current notices (ISO). */
  deadline: string
  /** Whole days from today to it; negative once passed. */
  daysLeft: number
  /** The latest issue date among the current notices (ISO). */
  issuedOn: string
  byType: { type: DpnType; label: string; unpaid: number; removable: number; staysWithDirector: number; deadline: string }[]
  notices: number
  /** Per-director totals from their own current notices (for separating multi-director liabilities). */
  directors?: { directorName: string; unpaid: number; removable: number; staysWithDirector: number; notices: number; heldBack: boolean }[]
  /** Each current notice, with its rows as printed (Columns 2–5, in dollars), newest first. */
  items: DpnNoticeItem[]
  /**
   * A current notice is not proven (proof.ts): its totals, and so "Unpaid", are held back
   * ("Being prepared"); its rows are shown as printed.
   */
  heldBack: boolean
  /** The badges every current notice has ("Notice adds up", "Matches the ATO account"). */
  badges: string[]
}

export interface DpnNoticeItem {
  documentId: string
  filename: string
  type: DpnType
  label: string
  /** Director named on this notice ("TO: ..."). */
  directorName?: string
  reference: string | null
  issuedOn: string
  deadline: string
  daysLeft: number
  /** The notice's column headings (summary.ts columnLabels). */
  headings: Record<'column2' | 'column3' | 'column4' | 'column5', string>
  rows: { periodFrom: string; periodTo: string; column2: number; column3: number; column4: number; column5: number }[]
  totals: { column2: number; column3: number; column4: number; column5: number }
  /** Its proof (proof.ts): unverified when it does not add up, or a period differs from the verified ATO account. */
  proof: {
    status: 'verified' | 'unverified'
    badges: string[]
    note: string | null
    rowsNotAddingUp: { periodFrom: string; periodTo: string }[]
    mismatches: { periodFrom: string; periodTo: string; notice: number; account: number; accountRows: string[] }[]
  }
}

const dollars = (cents: number) => Math.round(cents) / 100

export function dpnNoticeFigures(summary: DpnSummary): DpnNoticeFigures | null {
  const current = summary.notices.filter((n) => n.standing === 'current')
  if (summary.companyByType.length === 0 || current.length === 0) return null
  const deadline = [...current.map((n) => n.deadline)].sort()[0]
  const soonest = current.find((n) => n.deadline === deadline)!
  return {
    unpaid: dollars(summary.company.column3),
    removable: dollars(summary.company.column4),
    staysWithDirector: dollars(summary.company.column5),
    deadline,
    daysLeft: soonest.daysLeft,
    issuedOn: [...current.map((n) => n.issuedOn)].sort().at(-1)!,
    byType: summary.companyByType.map((t) => ({
      type: t.type,
      label: DPN_TYPE_LABEL[t.type],
      unpaid: dollars(t.totals.column3),
      removable: dollars(t.totals.column4),
      staysWithDirector: dollars(t.totals.column5),
      deadline: t.earliestDeadline,
    })),
    notices: current.length,
    directors: summary.directors.map((d) => {
      const mine = current.filter((n) => directorNameMatches(d.directorName, n.directorName))
      return {
        directorName: d.directorName,
        unpaid: dollars(d.overall.column3),
        removable: dollars(d.overall.column4),
        staysWithDirector: dollars(d.overall.column5),
        notices: mine.length,
        heldBack: mine.some((n) => n.proof?.status !== 'verified'),
      }
    }),
    items: current.map((n) => ({
      documentId: n.documentId,
      filename: n.filename,
      type: n.type,
      label: DPN_TYPE_LABEL[n.type],
      directorName: n.directorName,
      reference: n.reference,
      issuedOn: n.issuedOn,
      deadline: n.deadline,
      daysLeft: n.daysLeft,
      headings: columnLabels(n.type, n.deadline),
      rows: n.rows.map((r) => ({
        periodFrom: r.periodFrom,
        periodTo: r.periodTo,
        column2: dollars(r.column2),
        column3: dollars(r.column3),
        column4: dollars(r.column4),
        column5: dollars(r.column5),
      })),
      totals: { column2: dollars(n.totals.column2), column3: dollars(n.totals.column3), column4: dollars(n.totals.column4), column5: dollars(n.totals.column5) },
      proof: {
        status: n.proof?.status ?? 'unverified',
        badges: n.proof?.badges ?? [],
        note: n.proof?.note ?? null,
        rowsNotAddingUp: n.proof?.rowsNotAddingUp.map((r) => ({ periodFrom: r.periodFrom, periodTo: r.periodTo })) ?? [],
        mismatches: (n.proof?.account?.mismatches ?? []).map((m) => ({ ...m, notice: dollars(m.notice), account: dollars(m.account) })),
      },
    })),
    heldBack: current.some((n) => n.proof?.status !== 'verified'),
    badges: ['Notice adds up', 'Matches the ATO account'].filter((b) => current.every((n) => n.proof?.badges.includes(b))),
  }
}
