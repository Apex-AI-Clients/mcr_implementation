import type { getSupabaseServerClient } from '@/lib/supabase/server'
import { loadPrintedComparison } from '@/lib/printed/store'
import type { MappedLine } from '@/lib/printed/mapping'
import { keyFiguresFor, loadKeyFigureInputs } from '@/lib/keyFigures/store'
import { latestBalanceSheetFrom } from '@/lib/keyFigures/views'
import type { KeyFigures } from '@/lib/keyFigures/engine'
import type { PersonLoan } from '@/lib/keyFigures/rulebook'
import type { Meaning } from '@/lib/printed/meanings'
import { loadAtoAccounts, type AtoAccountsOverview } from '@/lib/analysis/atoAccount/store'
import { readSavedCreditors, type CreditorRow } from '@/lib/sbr/creditors'
import { readDirectors } from '@/lib/clients/companyDetails'
import type { Director } from '@/lib/asic/types'
import type { AsicSectionPages } from '@/lib/asic/readUpload'
import { loadCvlSettings, type CvlSettings } from './settings'
import { extractPdfLines } from '@/lib/asic/extractText'
import { parseDirectorAddresses } from '@/lib/asic/parse'

/** The kept ASIC extract's director addresses (parseDirectorAddresses), read in memory. Never throws: empty instead. */
async function loadDirectorAddresses(supabase: ServerClient, filePath: string | null): Promise<NonNullable<CvlContext['directorAddresses']>> {
  if (!filePath) return []
  try {
    const { data, error } = await supabase.storage.from('documents').download(filePath)
    if (error || !data) return []
    const { lines } = await extractPdfLines(new Uint8Array(await data.arrayBuffer()))
    return parseDirectorAddresses(lines)
  } catch {
    return []
  }
}

type ServerClient = ReturnType<typeof getSupabaseServerClient>

/**
 * Everything on the client file the CVL entry screens are pre-filled from,
 * read once (prefill.ts turns it into answers, without touching the database).
 * Reuses what the app already reads: no new extraction, no AI.
 */

export interface BalanceSheetFigure {
  /** As the meaning counts it; liabilities positive. */
  amount: number
  lines: MappedLine[]
  /** "FY2026 balance sheet" or "current period at 30 Sep 2026". */
  statement: string
}

export interface CvlContext {
  clientId: string
  client: { name: string; email: string; phone: string | null }
  company: {
    companyName: string | null
    /** The company's own phone and email, as typed at conversion or intake (company_details). */
    phone: string | null
    email: string | null
    entityType: string | null
    acn: string | null
    abn: string | null
    trustName: string | null
    registeredOffice: string | null
    principalPlace: string | null
    directors: Director[]
    registrationDate: string | null
    /** The ASIC extract the fields were filled from, when they were (asic_pdf / asic_pdf_edited). */
    asicExtractDate: string | null
    source: string | null
  } | null
  /** The newest ASIC extract kept on the file (migration 0041), for ⓘ links at a page. */
  asicExtract: { id: string; extractedAt: string | null; pages: Partial<AsicSectionPages> } | null
  /**
   * Each current director's address as that extract prints it, for Part B's B1 (Gabby, 24 Nov 2026).
   * Read from the kept PDF when the form is opened, in memory; never written to the client file.
   * Empty with no extract kept, or when it cannot be read.
   */
  directorAddresses?: { name: string; dateOfBirth: string | null; address: string | null }[]
  accountant: { companyName: string | null; contactPerson: string | null; phone: string | null; email: string | null } | null
  /** The latest balance sheet's confirmed lines, per meaning: only those with a figure. */
  balanceSheet: Partial<Record<Meaning, BalanceSheetFigure>>
  /**
   * The director loan net per person (rulebook rule 5, the user, 30 Nov 2026), from the same result as the SBR
   * prediction: owed to the company (each person's Debit less their own Credit, the positive results added up) and
   * each person's account. Null: no balance sheet, or still being prepared.
   */
  directorLoan?: { amount: number; persons: PersonLoan[] } | null
  atoAccounts: AtoAccountsOverview
  /** The creditor rows saved with the SBR prediction, when there is one. */
  sbrCreditors: CreditorRow[]
  settings: CvlSettings
  /**
   * Form 509's "Date to which summary is made up", as saved (Nov 2026): every
   * signature date on the case starts from it. Not read here — it is in the
   * case's drafts, which the callers have (drafts.ts savedSummaryDate).
   */
  summaryDate?: string | null
  /** Part A's Table A4 Cash at bank totals, as saved (drafts.ts savedA4CashAtBank): Form 509's 1(d). */
  a4CashAtBank?: { valuation: number; realisable: number } | null
  /** Part A's Table A7 "Amount owing", added up as saved (drafts.ts savedA7Total): Form 509's row 6. */
  a7Total?: number | null
}

/** Liabilities and assets the CVL forms read from the latest balance sheet. */
const BALANCE_SHEET_MEANINGS: Meaning[] = [
  'cash_at_bank', 'cash_on_hand', 'trade_debtors', 'stock', 'plant_equipment', 'other_assets', 'share_capital',
  'loan_receivable', 'loan_payable', 'ato_debt', 'income_tax_payable', 'credit_cards', 'cash_loans', 'bank_overdraft', 'trade_suppliers',
]

/**
 * Each meaning's figure in the latest balance sheet column, from the key-figures result (Stage 3: the
 * forms read it, never work a figure out; a year still being prepared gives none). Pure.
 */
export function latestBalanceSheet(keyFigures: KeyFigures): Partial<Record<Meaning, BalanceSheetFigure>> {
  return latestBalanceSheetFrom(keyFigures, BALANCE_SHEET_MEANINGS)
}

/** The director loan net per person, as the SBR prediction uses it; null when it is not identified (or held). Pure. */
export function directorLoanPerPerson(keyFigures: KeyFigures): CvlContext['directorLoan'] {
  const loan = keyFigures.detail.directorLoan
  if (loan.notIdentified || keyFigures.prediction.directorLoanReceivable.value === null || loan.basis !== 'net') return null
  return { amount: loan.net, persons: loan.persons ?? [] }
}

export async function loadCvlContext(supabase: ServerClient, clientId: string): Promise<CvlContext> {
  const [client, company, extract, accountant, comparison, atoAccounts, prediction, settings] = await Promise.all([
    supabase.from('clients').select('name, email, phone').eq('id', clientId).single(),
    supabase.from('company_details').select('*').eq('client_id', clientId).maybeSingle(),
    supabase
      .from('client_asic_extracts')
      .select('id, extracted_at, section_pages, file_path')
      .eq('client_id', clientId)
      .order('uploaded_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('accountant_details').select('company_name, contact_person, phone_number, email_address').eq('client_id', clientId).maybeSingle(),
    // Stored reads only: statements are read (once) when the comparison page is
    // opened. Reading here would parse PDFs again on every form open.
    loadPrintedComparison(supabase, clientId),
    loadAtoAccounts(supabase, clientId),
    supabase.from('sbr_outcome_predictions').select('creditors').eq('client_id', clientId).maybeSingle(),
    loadCvlSettings(supabase),
  ])
  // The key figures from the stored result (key_figure_snapshots, 0068): the same result the SBR pages read.
  const [keyFigures, directorAddresses] = await Promise.all([
    loadKeyFigureInputs(supabase, clientId, { loaded: comparison }).then(async (inputs) => (await keyFiguresFor(supabase, clientId, inputs)).result),
    loadDirectorAddresses(supabase, extract.data?.file_path ?? null),
  ])
  const c = company.data
  return {
    clientId,
    client: { name: client.data?.name ?? '', email: client.data?.email ?? '', phone: client.data?.phone ?? null },
    company: c
      ? {
          companyName: c.company_name,
          phone: c.phone_number?.trim() || null,
          email: c.email_address?.trim() || null,
          entityType: c.entity_type,
          acn: c.acn_number,
          abn: c.abn_number,
          trustName: c.trust_name,
          registeredOffice: c.registered_office_address,
          principalPlace: c.principal_place_of_business,
          directors: readDirectors(c.directors),
          registrationDate: c.registration_date,
          asicExtractDate: c.asic_extract_date,
          source: c.company_details_source,
        }
      : null,
    asicExtract: extract.data
      ? { id: extract.data.id, extractedAt: extract.data.extracted_at, pages: (extract.data.section_pages ?? {}) as Partial<AsicSectionPages> }
      : null,
    directorAddresses,
    accountant: accountant.data
      ? {
          companyName: accountant.data.company_name,
          contactPerson: accountant.data.contact_person,
          phone: accountant.data.phone_number,
          email: accountant.data.email_address,
        }
      : null,
    balanceSheet: latestBalanceSheet(keyFigures),
    directorLoan: directorLoanPerPerson(keyFigures),
    atoAccounts,
    sbrCreditors: readSavedCreditors(prediction.data?.creditors ?? null)?.rows ?? [],
    settings,
  }
}
