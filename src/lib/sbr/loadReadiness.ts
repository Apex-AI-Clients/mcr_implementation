import type { getSupabaseServerClient } from '@/lib/supabase/server'
import { DOCUMENT_CATEGORIES, FINANCIAL_STATEMENT_CATEGORIES } from '@/lib/constants'
import { readDirectors } from '@/lib/clients/companyDetails'
import { loadPrintedComparison } from '@/lib/printed/store'
import { printedExportsLocked, printedHardChecks } from '@/lib/printed/review'
import { balanceSheetColumns } from '@/lib/printed/mapping'
import { keyFiguresFor, loadKeyFigureInputs } from '@/lib/keyFigures/store'
import { findLiveComparisonJob } from '@/lib/financials/jobLiveness'
import { findActivityStatementCsv } from '@/lib/analysis/lodgementStore'
import { buildDpnPanel, sydneyToday } from '@/lib/dpn/view'
import { computeReadiness, type Readiness } from './readiness'
import { loadNoticeAccount } from '@/lib/dpn/noticeAccount'
import { comparisonProof } from '@/lib/printed/proof'

/**
 * Server-only. Everything computeReadiness needs, read for one client.
 *
 * Reads only what is stored, except in one case: when the newest CSV in the
 * account category has no analysis, it is opened to see whether it is an
 * activity statement export (found by content, not filename).
 */

type ServerClient = ReturnType<typeof getSupabaseServerClient>

export async function loadReadiness(supabase: ServerClient, clientId: string): Promise<Readiness> {
  const [
    { data: client },
    { data: docs },
    { data: analyses },
    { data: noticeRows },
    { data: company },
    { data: figuresChecked },
    liveJob,
  ] = await Promise.all([
    supabase
      .from('clients')
      .select('no_dpn_confirmed_at, no_dpn_confirmed_by, no_dpn_cleared_note')
      .eq('id', clientId)
      .maybeSingle(),
    supabase
      .from('documents')
      .select('id, doc_category, original_filename, uploaded_at, file_type')
      .eq('client_id', clientId)
      .order('uploaded_at', { ascending: false }),
    supabase
      .from('lodgement_analyses')
      .select('id, document_id, analysed_at, unparsed_date_rows, ica_status')
      .eq('client_id', clientId)
      .order('analysed_at', { ascending: false }),
    supabase.from('director_penalty_notices').select('*').eq('client_id', clientId),
    supabase.from('company_details').select('acn_number, directors').eq('client_id', clientId).maybeSingle(),
    supabase
      .from('sbr_readiness_reviews')
      .select('fingerprint, reviewed_by, reviewed_at')
      .eq('client_id', clientId)
      .eq('item', 'financials')
      .maybeSingle(),
    findLiveComparisonJob(supabase, clientId).catch(() => null),
  ])
  // The as-printed comparison, from the stored reads only: reading PDFs is the page's or the run's job.
  const printed = await loadPrintedComparison(supabase, clientId)
  // Whether every key figure is answered, from the stored key-figures result (key_figure_snapshots, 0068).
  const keyFigures = (await keyFiguresFor(supabase, clientId, await loadKeyFigureInputs(supabase, clientId, { loaded: printed }))).result

  const all = docs ?? []
  const isFinancial = (c: string) => (FINANCIAL_STATEMENT_CATEGORIES as readonly string[]).includes(c)

  // ── Financial statements ────────────────────────────────────────────────
  const financialFileCount = all.filter((d) => isFinancial(d.doc_category)).length

  // A printed total that does not add up and nobody has ticked: the same rule as the export lock.
  const unreviewedFailures = printedExportsLocked(
    printed.comparison,
    printed.builtAt,
    figuresChecked ? { fingerprint: figuresChecked.fingerprint, by: figuresChecked.reviewed_by, at: figuresChecked.reviewed_at } : null,
  )
    ? printedHardChecks(printed.comparison).length
    : 0

  // ── ATO activity statement ──────────────────────────────────────────────
  const csvs = all.filter(
    (d) =>
      d.doc_category === DOCUMENT_CATEGORIES.INTEGRATED_CLIENT_ACCOUNT &&
      (d.file_type === 'text/csv' || /\.(csv|xlsx)$/i.test(d.original_filename)),
  )
  const latest = analyses?.[0] ?? null
  let lodgementOutOfDate = false
  let noExportFound = false
  // Settled without opening anything when the newest CSV is the one analysed.
  if (csvs.length > 0 && csvs[0].id !== latest?.document_id) {
    const found = await findActivityStatementCsv(supabase, clientId).catch(() => null)
    if (found) lodgementOutOfDate = !(analyses ?? []).some((a) => a.document_id === found.doc.id)
    else noExportFound = !latest
  }

  // ── Director penalty notices ────────────────────────────────────────────
  const panel = buildDpnPanel({
    documents: all
      .filter((d) => d.doc_category === DOCUMENT_CATEGORIES.DIRECTOR_PENALTY_NOTICES)
      .map((d) => ({ id: d.id, originalFilename: d.original_filename })),
    noticeRows: noticeRows ?? [],
    client: client ?? { no_dpn_confirmed_at: null, no_dpn_confirmed_by: null, no_dpn_cleared_note: null },
    file: { acn: company?.acn_number ?? null, directors: readDirectors(company?.directors) },
    todayIso: sydneyToday(),
    account: await loadNoticeAccount(supabase, clientId).catch(() => null),
  })

  return computeReadiness({
    clientId,
    jobRunning: liveJob !== null,
    financials: {
      fileCount: financialFileCount,
      // Two years printed side by side is a comparison (as before); fewer is Ready with a note, nothing read is Failed.
      comparison: printed.comparison.annualYears >= 2 && printed.builtAt ? { generatedAt: printed.builtAt, staleSince: null } : null,
      read: {
        annualYears: printed.comparison.columns.filter((c) => c.kind === 'annual').map((c) => c.key),
        currentPeriod: printed.comparison.columns.some((c) => c.kind === 'current_period'),
        balanceSheet: printed.comparison.tables.some((t) => t.kind === 'balance_sheet'),
      },
      // PDFs not yet read by the current reader. A file that could not be
      // read is a read too (with why): not waiting work.
      outOfDate: printed.unread > 0,
      scanning: printed.comparison.documents.filter((d) => d.status === 'scan_pending').length,
      unreviewedFailures,
      mappingConfirmed: keyFigures.confirmed,
      // The latest balance sheet's year (the prediction's figures) must be proven (printed/proof.ts).
      heldReasons: (() => {
        const latest = balanceSheetColumns(printed.comparison).pop()
        const proof = latest === undefined ? null : comparisonProof(printed.comparison)[latest]
        return proof?.status === 'held' ? proof.reasons : []
      })(),
    },
    lodgement: {
      csvCount: csvs.length,
      analysis: latest ? { id: latest.id, analysedAt: latest.analysed_at, unparsedDateRows: latest.unparsed_date_rows, icaStatus: latest.ica_status } : null,
      outOfDate: lodgementOutOfDate,
      noExportFound,
    },
    dpn: { notices: panel.notices, noneIssued: panel.noneIssued },
  })
}
