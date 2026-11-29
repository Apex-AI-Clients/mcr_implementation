import * as fs from 'node:fs'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import path from 'node:path'
import { creditorDebt, daysSinceLastPayment, type IcaRow } from '@/lib/sbr/creditorDebt'
import { buildPrintedComparison, type ComparisonDocument } from '@/lib/printed/compare'
import { suggestMappingWithRules } from '@/lib/printed/dictionary'
import type { MappingEntry } from '@/lib/printed/mapping'
import { MEANINGS } from '@/lib/printed/meanings'
import { resolveKeyFigures, type KeyFigures } from '@/lib/keyFigures/engine'
import { checkInvariants, holdFailures, type InvariantReport } from '@/lib/keyFigures/invariants'
import type { PrintedComparison } from '@/lib/printed/compare'
import { LATE_LODGEMENT_SCOPE } from '@/lib/analysis/config'
import { computeLateLodgement, reanalyseStoredRows } from '@/lib/analysis/computeLateLodgement'
import type { LateLodgementScope } from '@/lib/analysis/config'
import { reconciliationGap } from '@/lib/analysis/debtReconciliation'
import { parseActivityStatementCsv } from '@/lib/analysis/parseActivityStatement'
import type { LodgementAnalysisResult } from '@/lib/analysis/types'
import type { NoticeRow } from '@/lib/dpn/stored'
import { buildDpnPanel } from '@/lib/dpn/view'
import { summariseNotices } from '@/lib/dpn/summary'
import type { AtoAccountAnalysis } from '@/lib/analysis/atoAccount'

/**
 * Shared by the snapshot and check scripts. Nothing here prints a client's
 * name: clients are known by the alias given in verified-figures/clients.json,
 * and only keys and figures are printed.
 *
 * The financial statements are checked by `npm run printed:check`
 * (scripts/printed), from the PDFs as printed; these scripts check the
 * lodgement analysis, the ATO debt the prediction uses, and the DPN totals.
 */

export const DIR = path.resolve(process.cwd(), 'verified-figures')

export interface ClientEntry {
  /** A neutral name, never the client's ("client-a", "trust-test"). */
  alias: string
  /** Null for a client deleted from the database whose PDFs are kept locally (scripts/printed). */
  clientId: string | null
}

export interface Snapshot {
  takenAt: string
  /** The ATO account rows the prediction reads (re-read from the CSV when the stored analysis has no balance). */
  icaRows?: IcaRow[] | null
  /** Director penalty notices: the documents and the stored notices. */
  dpn?: { documents: { id: string; originalFilename: string }[]; noticeRows: NoticeRow[] }
  /** What the SBR prediction's inputs are worked out from (printed/mapping.ts, sbr/directorLoan.ts). */
  prediction?: PredictionSnapshot
}

export interface PredictionSnapshot {
  /** The financial statement PDFs as read (the stored read, or read in memory by the snapshot). */
  documents: ComparisonDocument[]
  /** The line mapping staff confirmed; empty when none is. */
  mapping: MappingEntry[]
  directors: string[]
  /** The DPN answer from the client file: notices on file (Yes), "none issued" (No), else null. */
  dpnOnFile: boolean | null
  /** Staff's own answer, saved with the last prediction (used when nothing is on file). */
  savedDpn: boolean | null
}

/** What the prediction page would use as the ATO debt from the ATO account (the balance sheet lines need the confirmed mapping). */
export function predictionDebt(snapshot: Snapshot): { amount: number | null; asOf: string | null; source: string | null } {
  const debt = creditorDebt({ icaRows: snapshot.icaRows ?? null, mappedAto: null })
  return { amount: debt.amount, asOf: debt.asOf, source: debt.source }
}

export function ensureDir() {
  if (!existsSync(DIR)) mkdirSync(DIR)
}

export function readClients(): ClientEntry[] {
  const file = path.join(DIR, 'clients.json')
  if (!existsSync(file)) {
    throw new Error(
      'verified-figures/clients.json is missing. Create it as [{ "alias": "client-a", "clientId": "<uuid>" }, …] — aliases, never client names.',
    )
  }
  return JSON.parse(readFileSync(file, 'utf8')) as ClientEntry[]
}

export function readJson<T>(name: string): T | null {
  const file = path.join(DIR, name)
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null
}

export function writeJson(name: string, value: unknown) {
  ensureDir()
  writeFileSync(path.join(DIR, name), `${JSON.stringify(value, null, 2)}
`)
}

export function snapshotAliases(): string[] {
  if (!existsSync(DIR)) return []
  return readdirSync(DIR)
    .filter((f) => f.endsWith('.snapshot.json'))
    .map((f) => f.slice(0, -'.snapshot.json'.length))
    .sort()
}

export function out(line = '') {
  process.stdout.write(`${line}
`)
}

// ── Lodgement analysis ──────────────────────────────────────────────────────

/** Lodgement figures, compared to the cent (amounts) or exactly (counts, dates). */
export type LodgementFigures = Record<string, number | string | null>

/** Clients whose ATO account comes from a CSV kept here: `<alias>.ica.csv`. */
export function icaCsvAliases(): string[] {
  if (!existsSync(DIR)) return []
  return readdirSync(DIR)
    .filter((f) => f.endsWith('.ica.csv'))
    .map((f) => f.slice(0, -'.ica.csv'.length))
    .sort()
}

/**
 * The lodgement analysis with the CURRENT code: from `<alias>.ica.csv` when
 * there is one, else from the rows stored with the snapshot's analysis.
 */
export function analyseLodgements(alias: string, snapshot: Snapshot | null, scope: LateLodgementScope): LodgementAnalysisResult | null {
  const csv = path.join(DIR, `${alias}.ica.csv`)
  if (existsSync(csv)) return computeLateLodgement(parseActivityStatementCsv(readFileSync(csv, 'utf8')), scope)
  return snapshot?.icaRows ? reanalyseStoredRows(snapshot.icaRows, scope) : null
}

export function lodgementFigures(r: LodgementAnalysisResult): LodgementFigures {
  const db = r.debtBreakdown
  return {
    // Rows whose dates could not be read: above 0 the analysis fails (a file re-saved in Excel).
    unparsedDateRows: r.unparsedDateRows,
    lateLodgements: r.summary.numberOfLateLodgements,
    cumulativeDaysLate: r.summary.cumulativeDaysLate,
    // Gross debt lodged > 90 days late over the whole export (as verified before 16 Nov 2026).
    dpnGrossOver90: r.dpnRisk.window?.grossLateAllHistory ?? r.dpnRisk.totalGrossLate,
    // The DPN estimate since the balance was last nil (computeDpnRisk, 16 Nov 2026).
    dpnWindowStart: r.dpnRisk.window?.start ?? null,
    dpnLateInWindow: r.dpnRisk.totalGrossLate,
    dpnPaymentsInWindow: r.dpnRisk.window?.payments ?? null,
    dpnEstimatedOwing: r.dpnRisk.totalNetAtRisk,
    payments: db.paymentsCount,
    paymentsTotal: db.paymentsReceived,
    firstPayment: db.firstPaymentDate,
    lastPayment: db.lastPaymentDate,
    refundsPaid: db.refundsPaid,
    balanceBroughtForward: db.openingBalance,
    atoBalance: db.atoBalance,
    atoBalanceDate: db.atoBalanceDate,
    unexplained: reconciliationGap(db) ?? 0,
  }
}

export function compareLodgement(expected: LodgementFigures, actual: LodgementFigures): string[] {
  const out: string[] = []
  for (const key of Object.keys(expected)) {
    const want = expected[key]
    const got = actual[key]
    const same = typeof want === 'number' ? typeof got === 'number' && Math.abs(got - want) < 0.005 : got === want
    if (!same) out.push(`lodgement  ${key}: verified ${want}, now ${got ?? 'missing'}`)
  }
  return out
}

// ── RBA ICA spreadsheets ────────────────────────────────────────────────────

/**
 * MCR's "RBA ICA" spreadsheets, kept in verified-figures/rba-ica/ (real
 * client data, gitignored). Each holds the ATO rows in columns A–F from row 9
 * and the client's own totals in H3 (late lodgements) and H4 (cumulative days
 * late); workbooks.json names each by alias with the figures as reported.
 */
export const RBA_ICA_DIR = path.join(DIR, 'rba-ica')

export interface RbaIcaWorkbook {
  alias: string
  file: string
  lateLodgements: number
  cumulativeDaysLate: number
}

export function readRbaIcaWorkbooks(): RbaIcaWorkbook[] {
  const file = path.join(RBA_ICA_DIR, 'workbooks.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as RbaIcaWorkbook[]) : []
}

const csvQuote = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

/**
 * A workbook's columns A–F fed through OUR analysis (as a CSV with the ATO
 * header: dates go in as the workbook holds them, Excel serials), and its own
 * H3 / H4.
 */
export function rbaIcaWorkbook(file: string, scope: LateLodgementScope): { result: LodgementAnalysisResult; h3: unknown; h4: unknown; rows: number } {
  XLSX.set_fs(fs)
  const wb = XLSX.readFile(path.join(RBA_ICA_DIR, file))
  const ws = wb.Sheets[wb.SheetNames[0]]
  // Row 9 onward (0-based 8), rows with a processed date.
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, range: 8, defval: null }).filter((r) => r[0] !== null && r[0] !== '')
  const csv =
    '"Activity statement (RBA ICA workbook)"\n"WORKBOOK"\nProcessed date,Effective date,Description,Debit (DR),Credit (CR),Balance\n' +
    rows.map((r) => [0, 1, 2, 3, 4, 5].map((c) => csvQuote(r[c])).join(',')).join('\n') +
    '\n'
  return { result: computeLateLodgement(parseActivityStatementCsv(csv), scope), h3: ws.H3?.v, h4: ws.H4?.v, rows: rows.length }
}

// ── Director penalty notices ─────────────────────────────────────────────────

/** The stored notices' company totals by type, columns 2–5 in dollars (current notices, each period once). */
export function noticeTotals(snapshot: Snapshot): Record<string, [number, number, number, number]> {
  if (!snapshot.dpn) return {}
  const today = snapshot.takenAt.slice(0, 10)
  const panel = buildDpnPanel({
    documents: snapshot.dpn.documents,
    noticeRows: snapshot.dpn.noticeRows,
    client: { no_dpn_confirmed_at: null, no_dpn_confirmed_by: null, no_dpn_cleared_note: null },
    file: { acn: null, directors: [] },
    todayIso: today,
  })
  const out: Record<string, [number, number, number, number]> = {}
  for (const t of summariseNotices(panel.notices, today).companyByType) {
    out[t.type] = [t.totals.column2, t.totals.column3, t.totals.column4, t.totals.column5].map((c) => c / 100) as [number, number, number, number]
  }
  return out
}

// ── ATO income tax and superannuation guarantee accounts ─────────────────────

/** verified-figures/ato-accounts/accounts.json: `[{ "alias": "it-001", "file": "<export>.csv" }]`. */
export interface AtoAccountEntry {
  alias: string
  file: string
}

export const ATO_ACCOUNTS_DIR = path.join(DIR, 'ato-accounts')

export function readAtoAccounts(): AtoAccountEntry[] {
  const file = path.join(ATO_ACCOUNTS_DIR, 'accounts.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as AtoAccountEntry[]) : []
}

/** The figures of an income tax or super guarantee analysis, flat, for checking by hand and by `figures:check`. */
export function atoAccountFigures(a: AtoAccountAnalysis): LodgementFigures {
  const f: LodgementFigures = {
    atoBalance: a.balance,
    atoBalanceDate: a.balanceDate,
    balanceBroughtForward: a.openingBalance,
    unexplained: a.unexplainedDifference,
    payments: a.payments.count,
    paymentsTotal: a.payments.total,
    firstPayment: a.payments.first,
    lastPayment: a.payments.last,
    gicCharged: a.summary.gic.charged,
    gicRemittedOrAmended: a.summary.gic.remitted,
    gicNet: a.summary.gic.net,
  }
  if (a.kind === 'income_tax') {
    f.assessedTotal = a.summary.assessedTotal
    for (const x of a.summary.assessments) {
      const key = `assessment ${x.period ? `${x.period.from}..${x.period.to}` : x.rowIndex}`
      f[`${key} amount`] = x.amount
      f[`${key} assessedOn`] = x.assessedOn
      f[`${key} paymentDue`] = x.paymentDue
      f[`${key} unpaid`] = x.unpaid
      f[`${key} daysUnpaidPastDue`] = x.daysUnpaidPastDue
    }
  } else {
    const s = a.summary
    f.sgShortfall = s.totals.shortfall
    f.sgNominalInterest = s.totals.nominalInterest
    f.sgAdminFee = s.totals.adminFee
    f.sgTotal = s.totals.total
    f.part7Charged = s.part7.charged
    f.part7Remitted = s.part7.remitted
    f.part7Net = s.part7.net
    f.quarters = s.quarters.length
    for (const [kind, n] of Object.entries(s.quartersRaisedBy)) f[`quarters with ${kind}`] = n
    f.unattributedRows = s.unattributed
    for (const q of s.quarters) {
      const key = `quarter ${q.period.from}..${q.period.to}`
      f[`${key} shortfall`] = q.shortfall
      f[`${key} nominalInterest`] = q.nominalInterest
      f[`${key} adminFee`] = q.adminFee
      f[`${key} total`] = q.total
      f[`${key} headline`] = q.headline?.kind ?? null
      f[`${key} events`] = q.events.map((e) => e.kind).join(',')
    }
  }
  return f
}

// ── The SBR prediction's inputs ──────────────────────────────────────────────

/**
 * Every input the prediction route works out, from the snapshot with the
 * CURRENT code: the director loan (gross; or "not identified"), the tick it
 * implies, the ATO debt and its source, the lodgement counts, days since the
 * last payment and the DPN answer. With no confirmed mapping, the suggested
 * one is used and `mappingBasis` says so. Flat, for checking by hand and by
 * `figures:check` ("prediction" key).
 */
/**
 * The key-figures engine on a verified client's statements and choices (the suggested ones when none
 * were confirmed), with its consistency checks (keyFigures/invariants.ts): what the app shows and the
 * prediction reads. Null without statements.
 */
export function keyFiguresOf(alias: string, snapshot: Snapshot | null): { kf: KeyFigures; comparison: PrintedComparison; checks: InvariantReport } | null {
  const p = snapshot?.prediction ?? localPrediction(alias, snapshot)
  if (!p) return null
  const comparison = buildPrintedComparison(p.documents)
  // The suggested lines with the rule that matched each (as the app keeps them), so asset sections proven
  // to add up together are counted together (dictionary.ts assetSectionTotals).
  const suggested = suggestMappingWithRules(comparison, { directors: p.directors })
  const mapping: MappingEntry[] = p.mapping.length
    ? p.mapping
    : MEANINGS.flatMap((m): MappingEntry[] => {
        const lines = suggested[m.key].filter((l) => !l.possibleOnly)
        return lines.length
          ? lines.map((l) => ({ meaning: m.key, rowKey: l.rowKey, label: null, nonePrinted: false, confirmedBy: 'suggested', confirmedAt: '', autoRule: l.rule }))
          : [{ meaning: m.key, rowKey: '', label: null, nonePrinted: true, confirmedBy: 'suggested', confirmedAt: '' }]
      })
  const raw = resolveKeyFigures({ comparison, mapping, possible: {}, names: { directors: p.directors } })
  const checks = checkInvariants(raw, comparison)
  return { kf: holdFailures(raw, checks.failures), comparison, checks }
}

export function predictionInputs(alias: string, snapshot: Snapshot | null): LodgementFigures | null {
  const p = snapshot?.prediction ?? localPrediction(alias, snapshot)
  const engine = keyFiguresOf(alias, snapshot)
  if (!p || !engine) return null
  // The prediction's inputs from the key-figures result, as the predict route reads them.
  const f = engine.kf.detail.financials
  const loan = engine.kf.detail.directorLoan
  const debt = creditorDebt({
    icaRows: snapshot?.icaRows ?? null,
    mappedAto: f.atoDebt ? { amount: f.atoDebt.amount, lines: f.atoDebt.lines.map((l) => l.label) } : null,
    balanceSheetDate: f.balanceSheet?.column.periodEnd ?? null,
    balanceSheetLabel: f.balanceSheet?.label ?? null,
  })
  const lodgement = snapshot || existsSync(path.join(DIR, `${alias}.ica.csv`)) ? analyseLodgements(alias, snapshot, LATE_LODGEMENT_SCOPE) : null
  const dpn = p.dpnOnFile ?? p.savedDpn ?? false
  return {
    mappingBasis: p.mapping.length ? 'confirmed' : 'suggested',
    balanceSheet: f.balanceSheet?.label ?? null,
    directorLoanReceivableAmount: loan.notIdentified ? 'not identified' : loan.amount,
    directorLoanAtAppointment: loan.notIdentified ? 'not identified' : loan.amount > 0 ? 'yes' : 'no',
    directorLoanPayable: loan.notIdentified ? null : loan.payable,
    directorLoanNet: loan.notIdentified ? null : loan.net,
    atoDebt: debt.amount,
    atoDebtSource: debt.source,
    atoDebtAsOf: debt.asOf,
    numberOfLateLodgements: lodgement?.summary.numberOfLateLodgements ?? null,
    cumulativeDaysLate: lodgement?.summary.cumulativeDaysLate ?? null,
    // To the day the snapshot was taken (the prediction uses today): the same figure every day.
    daysSinceLastPayment: snapshot?.icaRows ? daysSinceLastPayment(snapshot.icaRows, snapshot.takenAt) : null,
    dpn: dpn ? 'yes' : 'no',
  }
}

/** The verified statements of a client kept only locally (deleted from the database): verified-figures/printed/<alias>. */
export function printedAliases(): string[] {
  const dir = path.join(DIR, 'printed')
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((a) => readdirSync(path.join(dir, a)).some((f) => f.endsWith('.expected.json')))
}

/**
 * A client with no database snapshot: its statements from the verified
 * printed files (as printed, checked by hand), no confirmed mapping (so the
 * suggested one), and the notices in its old snapshot, if any.
 */
/** Comparisons built before the checks run (scanReplay.ts): clients with scanned statements. */
const replayed = new Map<string, ComparisonDocument[]>()
export function registerReplay(alias: string, documents: ComparisonDocument[]) {
  replayed.set(alias, documents)
}
export const replayedAliases = () => [...replayed.keys()]

function localPrediction(alias: string, snapshot: Snapshot | null): PredictionSnapshot | null {
  const replay = replayed.get(alias)
  if (replay) return { documents: replay, mapping: [], directors: [], dpnOnFile: null, savedDpn: null }
  const dir = path.join(DIR, 'printed', alias)
  if (!existsSync(dir)) return null
  const documents: ComparisonDocument[] = readdirSync(dir)
    .filter((f) => f.endsWith('.expected.json'))
    .map((f) => {
      const e = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { documentId: string; statements: unknown[] }
      return { documentId: e.documentId, filename: f, uploadedAt: '', read: { status: 'read' as const, pageCount: 1, issues: [], statements: e.statements as never } }
    })
  if (documents.length === 0) return null
  const notices = snapshot?.dpn?.noticeRows.length ?? 0
  return { documents, mapping: [], directors: [], dpnOnFile: notices > 0 ? true : null, savedDpn: null }
}

// ── Figures as printed, and what the mapping makes of them ─────────────────────

/**
 * `printedFigures` in an expected file: printed lines by their label in one
 * comparison column ("current", "FY2026"), and what the confirmed mapping
 * makes of that column — the loan accounts (with the sign rule) and the
 * ATO-related debt. Worked out with the CURRENT reader, comparison and mapping.
 */
export interface PrintedFiguresSpec {
  column: string
  /**
   * Label as printed -> figure (null: printed nil "-"). A label printed twice
   * takes its heading: "Chattel Mortgages - Current > Chattel Mortgages".
   */
  lines: Record<string, number | null>
  /** The column is only a later report's comparative ("Show earlier years"). */
  comparativeYears?: boolean
  derived?: Partial<Record<'loanReceivable' | 'loanPayable' | 'atoRelated', number>>
}

export function comparePrintedFigures(snapshot: Snapshot | null, alias: string, spec: PrintedFiguresSpec): string[] {
  const p = snapshot?.prediction ?? localPrediction(alias, snapshot)
  if (!p) return ['printed  no statements for this client']
  const comparison = buildPrintedComparison(p.documents, { comparativeYears: spec.comparativeYears ?? false })
  const index = comparison.columns.findIndex((c) => c.key === spec.column)
  if (index < 0) return [`printed  no "${spec.column}" column (columns: ${comparison.columns.map((c) => c.key).join(', ')})`]
  const rows = comparison.tables.flatMap((t) => t.rows)
  const differences: string[] = []
  const check = (key: string, want: number | null, got: number | null | undefined) => {
    const same = want === null ? got === null : typeof got === 'number' && Math.abs(got - want) < 0.005
    if (!same) differences.push(`printed  ${key}: verified ${want ?? '-'}, now ${got === null ? '-' : (got ?? 'missing')}`)
  }
  for (const [key, want] of Object.entries(spec.lines)) {
    // Rows merge across years: the label may carry another year's capitals.
    const [heading, label] = key.includes(' > ') ? (key.split(' > ') as [string, string]) : [null, key]
    const matches = rows.filter(
      (r) =>
        r.label.trim().toLowerCase() === label.toLowerCase() &&
        (heading === null || (r.path[r.path.length - 1] ?? '').toLowerCase() === heading.toLowerCase()) &&
        r.cells[index].printed,
    )
    if (matches.length !== 1) differences.push(`printed  "${key}": ${matches.length} printed lines with that label in ${spec.column}`)
    else check(`"${key}"`, want, matches[0].cells[index].value as number | null)
  }
  if (spec.derived) {
    // The prediction reads the latest balance sheet: the derived figures are that column's.
    const f = resolveKeyFigures({ comparison, mapping: p.mapping, possible: {}, names: { directors: p.directors } }).detail.financials
    if (f.balanceSheet?.column.key !== spec.column) differences.push(`printed  derived figures are for ${f.balanceSheet?.column.key ?? 'no column'}, not ${spec.column}`)
    if (spec.derived.loanReceivable !== undefined) check('loan owed to the company', spec.derived.loanReceivable, f.loanReceivable?.amount)
    if (spec.derived.loanPayable !== undefined) check('loan owed by the company', spec.derived.loanPayable, f.loanPayable?.amount)
    if (spec.derived.atoRelated !== undefined) check('ATO-related debt (mapped lines)', spec.derived.atoRelated, f.atoDebt?.amount)
  }
  return differences
}
