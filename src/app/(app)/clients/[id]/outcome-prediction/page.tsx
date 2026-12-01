import { notFound, redirect } from 'next/navigation'
import { getSupabaseServerClient } from '@/lib/supabase/server'
import { OutcomePredictionClient } from './OutcomePredictionClient'
import { loadReadiness } from '@/lib/sbr/loadReadiness'
import { loadPrintedComparison } from '@/lib/printed/store'
import { keyFiguresFor, loadKeyFigureInputs } from '@/lib/keyFigures/store'
import { choiceChangedAt, headlineRowsFrom, possibleFrom } from '@/lib/keyFigures/views'
import type { IcaHeadline } from '@/lib/printed/headline'
import { directorLoanYears } from '@/lib/sbr/directorLoan'
import { balanceSheetLabel } from '@/lib/printed/mapping'
import { creditorDebt, daysSinceLastPayment, describeDecision, icaDateRange, lastPaymentDate, longDate, type IcaRow } from '@/lib/sbr/creditorDebt'
import { loadIcaRows } from '@/lib/sbr/icaRows'
import { mappedCreditorHints, readSavedCreditors } from '@/lib/sbr/creditors'
import { storedLateLodgements, unparsedDateRows, unparsedDatesMessage } from '@/lib/analysis/config'
import { DEFAULT_PRACTITIONER_FEE_RATE } from '@/lib/sbr/fees'
import { applicableStaleReason, isPredictionStale, trainingDataChangedAt, type ImportChange } from '@/lib/sbr/staleness'
import { dpnNote, inputsChanged, latest, resolveAtoDebt } from '@/lib/sbr/inputPrecedence'
import type { Json } from '@/types/database'
import { loadAtoAccounts, loadFactorsSourceNote } from '@/lib/analysis/atoAccount/store'
import { ATO_ACCOUNT_CREDITOR_ROWS, atoAccountCreditorRows } from '@/lib/sbr/creditors'
import { badgeText } from '@/lib/ica/view'
import { loadDpnNoticeFigures } from '@/lib/dpn/loadNoticeFigures'
import { sydneyToday } from '@/lib/dpn/view'
import { finaliseState, isPredictionFinalised } from '@/lib/sbr/finalise'


export const dynamic = 'force-dynamic'

/** No ATO balance row: the prediction page shows only the two loan sides' rows. */
const NO_ICA: IcaHeadline = { status: 'none', cells: [] }

interface Props {
  params: Promise<{ id: string }>
}

export default async function OutcomePredictionPage({ params }: Props) {
  const { id } = await params
  const supabase = getSupabaseServerClient()

  // The reads run together (one after another, each waited a round trip to
  // the database); what is worked out from them is unchanged. A file that
  // belongs elsewhere is redirected once they are back.
  const [{ data: client }, lodgement, printed, cached, imports, readiness] = await Promise.all([
    supabase.from('clients').select('id, name, archived_at, workflow').eq('id', id).maybeSingle(),
    supabase
      .from('lodgement_analyses')
      .select('id, document_id, number_of_late_lodgements, cumulative_days_late, rows, analysed_at, statement_label, unparsed_date_rows, ica_status, ica_balance, ica_balance_date')
      .eq('client_id', id)
      .order('analysed_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    // The figures: the printed lines staff confirmed, and nothing else (printed/mapping.ts).
    loadPrintedComparison(supabase, id),
    supabase
      .from('sbr_outcome_predictions')
      .select('*')
      .eq('client_id', id)
      .maybeSingle(),
    // When the historical cases last changed: a saved prediction older than
    // that is stale (staleness.ts).
    supabase.from('sbr_case_imports').select('uploaded_at, undone_at, counts'),
    // What the prediction is waiting for, and its DPN factor (readiness.ts).
    loadReadiness(supabase, id),
  ])
  if (!client) notFound()
  // An archived file is viewed, read-only, in the Archive, and so is the SBR
  // record of a file moved to CVL (the prediction is SBR only).
  if (client.archived_at || client.workflow === 'cvl') redirect(`/sbr/archive/${client.id}`)
  const changedAt = trainingDataChangedAt((imports.data ?? []) as ImportChange[])

  // Three reads that need only the activity statement analysis, together:
  // the account rows behind the creditor debt (rows saved before the CSV fix
  // carry no balance and are re-read from the CSV, icaRows.ts), which account
  // the factors come from when there are two (001 and 002), and the other ATO
  // accounts (behind a setting, off until confirmed).
  const [ica, factorsSource, atoAccountRows] = await Promise.all([
    loadIcaRows(supabase, lodgement.data ?? null),
    loadFactorsSourceNote(supabase, id, lodgement.data?.statement_label ?? null),
    ATO_ACCOUNT_CREDITOR_ROWS
      ? loadAtoAccounts(supabase, id).then((o) => atoAccountCreditorRows(o.accounts, lodgement.data?.statement_label ?? null))
      : Promise.resolve([]),
  ])
  const dpnItem = readiness.items.find((i) => i.key === 'dpn')

  // The key figures from the stored result (key_figure_snapshots, 0068; the key-figures engine): the page
  // reads them and works nothing out itself. The same result the predict route reads.
  const keyFigureInputs = await loadKeyFigureInputs(supabase, id, { loaded: printed })
  const keyFigures = (await keyFiguresFor(supabase, id, keyFigureInputs)).result
  const financials = keyFigures.detail.financials
  // The loan account figures the predict route uses (sbr/directorLoan.ts): Debit less Credit per person (net), never below $0.
  const loanInput = keyFigures.detail.directorLoan
  const bsColumn = financials.balanceSheet?.column ?? null

  // The same creditor debt and payment gap the predict route uses (creditorDebt.ts).
  // Only an account verified against the ATO's own balance gives the ATO debt and the payment gap
  // (migration 0058); held back, the prediction waits (readiness, and the predict route refuses).
  const icaVerified = lodgement.data?.ica_status === 'verified'
  const icaRows = icaVerified ? ((ica.rows ?? lodgement.data?.rows ?? null) as unknown as IcaRow[] | null) : null
  const debt = creditorDebt({
    icaRows,
    mappedAto: financials.atoDebt ? { amount: financials.atoDebt.amount, lines: financials.atoDebt.lines.map((l) => l.label) } : null,
    balanceSheetDate: bsColumn?.periodEnd ?? null,
    balanceSheetLabel: financials.balanceSheet?.label ?? null,
  })
  console.log(`[creditor-debt] page client=${id} rowsFrom=${ica.from} ${describeDecision(debt)}`)

  // When each piece of evidence last changed: the lines confirmed for it, or
  // the statements read. A saved value older than that gives way (inputPrecedence.ts).
  const confirmedAt = (meaning: 'loan_receivable' | 'ato_debt') => choiceChangedAt(keyFigures, meaning)
  const savedRow = cached.data
  const savedFeatures = (savedRow?.input_features ?? {}) as Record<string, unknown>
  const savedCreditors = readSavedCreditors(savedRow?.creditors ?? null)

  // The amount owed to the company, from the loan lines staff confirmed on the
  // latest balance sheet. Director loan at appointment is worked out from it
  // (> 0 is Yes); no saved value or staff override is read. Not identified is
  // said so, never shown as $0 (mapping.ts notIdentified).
  const directorLoanValue = loanInput.amount
  const ato = resolveAtoDebt(savedCreditors, savedRow?.computed_at ?? null, {
    amount: debt.amount,
    description: debt.description,
    changedAt: debt.source === 'ica' ? (lodgement.data?.analysed_at ?? null) : latest(confirmedAt('ato_debt'), printed.builtAt),
  })

  // Dates that could not be read (a file re-saved in Excel): no late-lodgement figure is shown or used.
  const unparsed = lodgement.data
    ? Math.max(lodgement.data.unparsed_date_rows ?? 0, unparsedDateRows(lodgement.data.rows))
    : 0
  const late = lodgement.data && unparsed === 0
    ? storedLateLodgements(lodgement.data.rows, {
        numberOfLateLodgements: lodgement.data.number_of_late_lodgements,
        cumulativeDaysLate: lodgement.data.cumulative_days_late,
      })
    : null

  const noticeFigures = await loadDpnNoticeFigures(supabase, id).catch(() => null)
  const initialAuto = {
    // The same count the prediction route makes (analysis/config.ts).
    cumulativeDaysLate: late?.cumulativeDaysLate ?? null,
    numberOfLateLodgements: late?.numberOfLateLodgements ?? null,
    // To today (Sydney), as the prediction counts it (creditorDebt.ts, restored 25 Nov 2026).
    daysSinceLastPayment: lodgement.data && unparsed === 0 && icaVerified ? daysSinceLastPayment(icaRows, sydneyToday()) : null,
    // For the ⓘ: the payment it counts from and the day it counts to.
    lastPaymentDate: lastPaymentDate(icaRows),
    paymentDaysTo: sydneyToday(),
    lodgementUrl: `/clients/${id}/lodgement-compliance-analysis`,
    // The account's whole history, so "no payments" shows what was searched.
    icaHistory: (() => {
      const { first, last } = icaDateRange(icaRows)
      return first && last ? `${longDate(first)} – ${longDate(last)}` : null
    })(),
    directorLoanReceivableAmount: directorLoanValue,
    directorLoanAsOf: loanInput.asOf,
    // "FY2025 balance sheet" / "Current period to 30 Oct 2026": which balance sheet the input is from.
    directorLoanBalanceSheet: bsColumn ? balanceSheetLabel(bsColumn) : null,
    // Every balance sheet on file, by the same rule: context beside the input, never an input.
    directorLoanYears: directorLoanYears(keyFigures.detail.loanYears),
    // Loans on the balance sheet not counted (outside lenders, lines the AI or staff left out): shown collapsed, neutral.
    notCountedLoans: [...(keyFigures.figures.loan_receivable?.notCounted ?? []), ...(keyFigures.figures.loan_payable?.notCounted ?? [])],
    // Gross, payable and net, the printed lines behind them, and why it is not identified (sbr/directorLoan.ts).
    directorLoan: loanInput,
    // What the director loan's source viewer needs to fix the figure: the same facts the financials page gives its figures, the two loan sides only.
    directorLoanEditing: bsColumn
      ? {
          column: bsColumn.key,
          comparison: printed.comparison,
          rows: headlineRowsFrom(keyFigures, keyFigureInputs.effective.mapping, NO_ICA).filter((r) => r.meaning === 'loan_receivable' || r.meaning === 'loan_payable'),
          mapping: keyFigureInputs.effective.mapping.filter((e) => e.meaning === 'loan_receivable' || e.meaning === 'loan_payable'),
          possible: { loan_receivable: possibleFrom(keyFigures).loan_receivable ?? [] },
        }
      : undefined,
    mappingUrl: `/clients/${id}/financials-comparison/mapping`,
    atoDebtNotIdentified: debt.source === 'ica' ? null : (financials.notIdentified.atoDebt?.message ?? null),
    // Where the page starts: fresh evidence over a stale saved value, with a note.
    atoDebtNote: ato.note,
    // DPN is Yes only when notices are uploaded (readiness.ts), otherwise No.
    dpnNote: dpnNote(savedRow && typeof savedFeatures.dpn === 'boolean' ? savedFeatures.dpn : null, readiness.dpn === true),
    // The proof each input comes from (shown beside the inputs).
    proofs: {
      atoAccount:
        icaVerified && lodgement.data?.ica_balance !== null && lodgement.data?.ica_balance !== undefined && lodgement.data?.ica_balance_date
          ? badgeText(Math.round(Number(lodgement.data.ica_balance) * 100), lodgement.data.ica_balance_date)
          : null,
      notices: noticeFigures && !noticeFigures.heldBack && noticeFigures.badges.length ? noticeFigures.badges.join(' · ') : null,
    },
    creditorAmount: debt.amount,
    creditorSource: debt.description,
    creditorMissing: debt.missing,
    latestFinancialYear: bsColumn?.financialYear ?? null,
    hasLodgement: Boolean(lodgement.data),
    lodgementUnreadable: unparsed > 0 ? unparsedDatesMessage(unparsed) : null,
    hasFinancials: printed.comparison.tables.length > 0,
    // Creditors in the SBR: hints from the confirmed lines (latest balance sheet), and the rows saved last time.
    creditorHints: mappedCreditorHints(financials),
    // A typed ATO debt only while it still stands.
    savedCreditors: savedCreditors && !ato.note ? savedCreditors : savedCreditors && { ...savedCreditors, atoDebtEdited: false },
  }

  // The saved prediction ran with inputs the evidence now contradicts: shown
  // as "Inputs changed — re-run", and not re-run on its own.
  const changed = savedRow
    ? inputsChanged(savedFeatures, savedCreditors?.atoDebt, {
        directorLoanReceivableAmount: directorLoanValue,
        dpn: readiness.dpn === true,
        cumulativeDaysLate: late?.cumulativeDaysLate ?? null,
        numberOfLateLodgements: late?.numberOfLateLodgements ?? null,
        daysSinceLastPayment: initialAuto.daysSinceLastPayment,
        atoDebt: ato.staffAmount ?? debt.amount,
      })
    : []

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <OutcomePredictionClient
        factorsSource={factorsSource}
        clientId={id}
        clientName={client.name}
        readiness={{
          canPredict: readiness.canPredict,
          waitingFor: readiness.waitingFor,
          dpn: readiness.dpn === true,
          dpnNotices: readiness.dpnNotices,
          dpnDetail: dpnItem?.detail ?? '',
        }}
        initialFinalisation={cached.data ? finaliseState(cached.data) : null}
        initialAuto={{ ...initialAuto, atoAccountRows }}
        initialPrediction={cached.data ? { ...serialiseCachedPrediction(cached.data, changedAt, lodgement.data?.analysed_at ?? null), inputsChanged: isPredictionFinalised(cached.data) ? [] : changed } : null}
      />
    </div>
  )
}

interface CachedRow {
  input_features: Json
  predicted_outcome_percent: number
  predicted_low_percent: number
  predicted_high_percent: number
  comparable_case_ids: string[]
  training_set_size: number
  computed_at: string
  practitioner_fee_rate?: number | null
  total_creditor_amount?: number | null
  /** Why it must not be used (0050), e.g. computed on unreadable ATO dates. */
  stale_reason?: string | null
}

function serialiseCachedPrediction(row: CachedRow, changedAt: string | null, lodgementAnalysedAt: string | null) {
  return {
    inputFeatures: row.input_features as unknown as Record<string, unknown>,
    predictedOutcomePercent: Number(row.predicted_outcome_percent),
    predictedLowPercent: Number(row.predicted_low_percent),
    predictedHighPercent: Number(row.predicted_high_percent),
    comparableCaseIds: row.comparable_case_ids,
    trainingSetSize: row.training_set_size,
    computedAt: row.computed_at,
    practitionerFeeRate: Number(row.practitioner_fee_rate ?? DEFAULT_PRACTITIONER_FEE_RATE),
    totalCreditorAmount: row.total_creditor_amount != null ? Number(row.total_creditor_amount) : null,
    stale: isPredictionStale(row.computed_at, changedAt),
    staleReason: applicableStaleReason(row.stale_reason, row.computed_at, lodgementAnalysedAt),
  }
}
