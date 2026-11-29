import { createHash } from 'node:crypto'
import type { getSupabaseServerClient } from '@/lib/supabase/server'
import { askClaudeImage, claudeModel, scanReadingEnabled } from '@/lib/ai/openrouterClient'
import { SCAN_PAGE_PROMPT } from '@/lib/ai/prompts'
import { parseScanAnswer, type ScanPageAnswer } from './claudeReader'
import { tesseractTitles } from './ocr'
import type { PrintedRead } from '@/lib/printed/types'
import { readScannedPdf, type KeptReading, type PageReading, type ScanReader } from './readScanned'
import { sendDeveloperAlert } from '@/lib/email/resend'
import { joinProofBank } from '@/lib/proofBank/store'
import { refreshKeyFigures } from '@/lib/keyFigures/store'
import { raiseDeveloperAlert } from '@/lib/alerts/developerAlert'
export { closeDeadScanJobs, latestScanJob, scanJobAlive, SCAN_JOB_MAX_AGE_MS, type ScanJob } from './jobState'

/**
 * Server-only. The background reading of a PDF's scanned pages: Tesseract on
 * our server reads each page's title (which pages are statements), Claude
 * reads the statement pages. One job per document and reader version,
 * progress kept in scan_read_jobs, each transcription (with its cost) in
 * scan_page_readings, the read in printed_reads (it replaces the
 * 'scan_pending' read).
 *
 * Claude transcribes at most SCAN_DAILY_PAGE_CAP pages per client per day
 * (Sydney time). Nothing but the page images of scanned STATEMENT pages is
 * sent, and only through askClaudeImage (CLAUDE.md rule 12).
 */

type ServerClient = ReturnType<typeof getSupabaseServerClient>

/** Pages Claude transcribes per client per day (Gabby, 4 Nov 2026). */
export const SCAN_DAILY_PAGE_CAP = 60

/** Claude Sonnet 5.5 list price, US$ per million tokens (input, output), for the cost log. */
const PRICE_PER_MTOK = { in: 2, out: 10 }
export const pageCost = (tokensIn: number, tokensOut: number) => Math.round(((tokensIn * PRICE_PER_MTOK.in + tokensOut * PRICE_PER_MTOK.out) / 1e6) * 10000) / 10000

/** Which prompt a transcription answered (migration 0046): a changed prompt is never matched with an old answer. */
export const SCAN_PROMPT_VERSION = createHash('sha256').update(SCAN_PAGE_PROMPT).digest('hex').slice(0, 12)

/**
 * Claude's earlier answers for this file's pages, same model and prompt: the
 * latest good one per page. Reused instead of sending the page again. None
 * before migration 0046.
 */
async function kept<T>(supabase: ServerClient, documentId: string, promptVersion: string, model: string, parse: (text: string) => T): Promise<Map<number, KeptReading<T>>> {
  const out = new Map<number, KeptReading<T>>()
  const { data, error } = await supabase
    .from('scan_page_readings')
    .select('page, model, generation_id, output, created_at')
    .eq('document_id', documentId)
    .eq('reader', 'claude')
    .eq('prompt_version', promptVersion)
    .is('error', null)
    .order('created_at', { ascending: false })
  if (error) return out
  for (const r of data ?? []) {
    if (out.has(r.page) || !r.output || r.model !== model) continue
    try {
      out.set(r.page, { answer: parse(JSON.stringify(r.output)), model: r.model, generationId: r.generation_id ?? '' })
    } catch {
      // Not the schema any more: ask again.
    }
  }
  return out
}

export async function keptReadings(supabase: ServerClient, documentId: string) {
  let model: string
  try {
    model = claudeModel('scan')
  } catch {
    return {}
  }
  return { transcriptions: await kept<ScanPageAnswer>(supabase, documentId, SCAN_PROMPT_VERSION, model, parseScanAnswer) }
}

function sydneyDayStart(now = new Date()): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  // Midnight in Sydney, as an instant: search back from now in hours (DST-safe).
  for (let h = 0; h <= 26; h++) {
    const t = new Date(now.getTime() - h * 3600_000)
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t)
    if (d !== day) return new Date(t.getTime() + 3600_000 - (t.getTime() % 3600_000)).toISOString()
  }
  return new Date(now.getTime() - 24 * 3600_000).toISOString()
}

/** Transcriptions left today for the client. */
export async function claudePagesLeftToday(supabase: ServerClient, clientId: string): Promise<number> {
  const { count, error } = await supabase
    .from('scan_page_readings')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)
    .eq('reader', 'claude')
    .eq('prompt_version', SCAN_PROMPT_VERSION)
    .gte('created_at', sydneyDayStart())
  if (!error) return Math.max(0, SCAN_DAILY_PAGE_CAP - (count ?? 0))
  // Before migration 0046 (no prompt_version): every Claude reading today counts.
  const all = await supabase
    .from('scan_page_readings')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)
    .eq('reader', 'claude')
    .gte('created_at', sydneyDayStart())
  return all.error ? SCAN_DAILY_PAGE_CAP : Math.max(0, SCAN_DAILY_PAGE_CAP - (all.count ?? 0))
}

/** Claude, through the approved OpenRouter client: the transcription of a statement page. */
export function claudeScanReader(): ScanReader | null {
  if (!scanReadingEnabled()) return null
  return {
    transcribe: (image, _page, context) =>
      askClaudeImage({ prompt: SCAN_PAGE_PROMPT.replace('{context}', context), image: image.bytes, mediaType: image.mediaType, maxTokens: 16000, label: 'scan-page' }),
  }
}

/**
 * Reads the document's scanned pages and keeps the result. Never throws: a
 * failure is kept on the job ("could not be read", with why).
 */
export async function runScanJob(
  supabase: ServerClient,
  { clientId, documentId, filePath, readerVersion }: { clientId: string; documentId: string; filePath: string; readerVersion: string },
): Promise<void> {
  // Still waiting? Files are read one after another; a page opened meanwhile may have read this one already.
  const { data: current } = await supabase.from('printed_reads').select('status, reader_version').eq('document_id', documentId).maybeSingle()
  if (current && (current.status !== 'scan_pending' || current.reader_version !== readerVersion)) return
  const { data: job, error: jobError } = await supabase
    .from('scan_read_jobs')
    .insert({ client_id: clientId, document_id: documentId, reader_version: readerVersion, status: 'running', stage: 'starting' })
    .select('id')
    .single()
  if (jobError || !job) {
    // 23505: this file is already being read (migration 0045): that reading carries on, this one stops.
    if (jobError?.code !== '23505') console.error('[scan] could not start a job:', jobError?.message)
    return
  }
  const progress = async (stage: string, done: number, total: number) => {
    await supabase.from('scan_read_jobs').update({ stage, done, total, updated_at: new Date().toISOString() }).eq('id', job.id)
  }
  let titles: Awaited<ReturnType<typeof tesseractTitles>> | null = null
  try {
    titles = await tesseractTitles()
    const { data: blob, error } = await supabase.storage.from('documents').download(filePath)
    if (error || !blob) throw new Error('The file could not be downloaded.')
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const reader = claudeScanReader()
    const result = await readScannedPdf(bytes, {
      titles,
      reader,
      pagesAllowed: reader ? await claudePagesLeftToday(supabase, clientId) : 0,
      reuse: await keptReadings(supabase, documentId),
      onProgress: (p) => progress(p.stage, p.done, p.total),
    })
    if (!result) throw new Error('No scanned pages were found after all.')
    await keepReadings(supabase, { jobId: job.id, clientId, documentId }, result.readings)
    await keepRead(supabase, { clientId, documentId, readerVersion }, result.read)
    // Figures the two readings disagree on (or one reader only read): the year waits, the developer is told once.
    await alertUncertainReading(supabase, clientId, documentId, result.read)
    // Years the scan proved join the test bank (proofBank).
    await joinProofBank(supabase, clientId)
    // The stored key figures (migration 0068) follow the scanned figures.
    await refreshKeyFigures(supabase, clientId, 'scanned pages read')
    await supabase
      .from('scan_read_jobs')
      .update({
        status: result.unread.length ? 'failed' : 'done',
        stage: 'done',
        message: result.read.scan?.message ?? null,
        finished_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id)
  } catch (err) {
    // Staff see a neutral word; what went wrong goes to the developer (24 Nov 2026): the error's kind
    // and ids only, never its text (a provider's message can quote what it was sent).
    const message = 'The scanned pages could not be read yet. They will be tried again.'
    console.error('[scan] job failed:', err instanceof Error ? err.name : 'unknown')
    await supabase.from('scan_read_jobs').update({ status: 'failed', message, finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', job.id)
    await raiseDeveloperAlert(supabase, {
      kind: 'scan_read',
      key: `scan_read:${job.id}`,
      subject: `Scanned statement reading failed — client ${clientId.slice(0, 8)}`,
      lines: ['A scanned statement reading stopped with an error. Staff see "could not be read yet".', '', `Client id: ${clientId}`, `Document id: ${documentId}`, `Job id: ${job.id}`, `Error kind: ${err instanceof Error ? err.name : 'unknown'}`],
      details: { clientId, documentId, jobId: job.id },
    })
  } finally {
    await titles?.close().catch(() => undefined)
  }
}

async function keepReadings(supabase: ServerClient, ids: { jobId: string; clientId: string; documentId: string }, readings: PageReading[]) {
  // A reused transcription was kept already (and is not a new page against the daily cap).
  const fresh = readings.filter((r) => !r.reused)
  if (fresh.length === 0) return
  const { error } = await supabase.from('scan_page_readings').insert(
    fresh.map((r) => ({
      job_id: ids.jobId,
      client_id: ids.clientId,
      document_id: ids.documentId,
      page: r.page,
      reader: 'claude',
      model: r.model ?? null,
      generation_id: r.generationId ?? null,
      tokens_in: r.tokensIn ?? null,
      tokens_out: r.tokensOut ?? null,
      cost_usd: r.tokensIn !== undefined ? pageCost(r.tokensIn, r.tokensOut ?? 0) : null,
      output: (r.answer ?? null) as never,
      error: r.error ?? null,
      prompt_version: SCAN_PROMPT_VERSION,
    })),
  )
  if (error) console.error('[scan] could not keep the page readings:', error.message)
}

async function keepRead(supabase: ServerClient, ids: { clientId: string; documentId: string; readerVersion: string }, read: PrintedRead) {
  const { error } = await supabase.from('printed_reads').upsert({
    document_id: ids.documentId,
    client_id: ids.clientId,
    reader_version: ids.readerVersion,
    status: read.status,
    page_count: read.pageCount,
    statements: read.statements as unknown as never,
    issues: read.issues as unknown as never,
    scan: (read.scan ?? null) as unknown as never,
    read_at: new Date().toISOString(),
  })
  if (error) throw new Error(`Could not keep the read: ${error.message}`)
}

/**
 * Once per document while it is unresolved (ica_alerts, document_kind 'statement', migration 0059):
 * a scan reading left figures for staff to choose (the readings differ, or one reader only). Ids,
 * pages and counts only; no figure, label or file name. Never throws.
 */
async function alertUncertainReading(supabase: ServerClient, clientId: string, documentId: string, read: PrintedRead): Promise<void> {
  try {
    const byPage = new Map<number, { disagree: number; single: number }>()
    for (const row of read.statements.flatMap((s) => s.rows)) {
      for (const cell of row.scan?.cells ?? []) {
        if (cell.status !== 'disagree' && cell.status !== 'single') continue
        const e = byPage.get(row.page) ?? { disagree: 0, single: 0 }
        e[cell.status]++
        byPage.set(row.page, e)
      }
    }
    if (byPage.size === 0) return
    const { data: open } = await supabase.from('ica_alerts').select('id').eq('document_id', documentId).eq('document_kind', 'statement').is('resolved_at', null).limit(1)
    if (open?.length) return
    const windows = [...byPage].map(([page, c]) => ({ from: `page ${page}`, to: `page ${page}`, rows: c.disagree + c.single, reason: c.disagree ? 'readings_differ' : 'one_reading_only' }))
    const reasons = [`${[...byPage.values()].reduce((n, c) => n + c.disagree + c.single, 0)} scanned figure(s) need a staff choice`]
    const { data: row, error } = await supabase
      .from('ica_alerts')
      .insert({ client_id: clientId, document_id: documentId, document_kind: 'statement', windows: windows as never, hold_reasons: reasons })
      .select('id')
      .single()
    if (error) return // Before migration 0059: no alert kind to store.
    const app = process.env.NEXT_PUBLIC_APP_URL ?? ''
    const text = [
      'A scanned financial statement is not proven: its two readings differ (or one reader only read it). That year is held back ("Being prepared").',
      '',
      `Client id: ${clientId}`,
      `Document id: ${documentId}`,
      ...windows.map((w) => `${w.from}: ${w.rows} figure(s), ${w.reason.replace(/_/g, ' ')}`),
      '',
      `${app}/clients/${clientId}/financials-comparison`,
    ].join('\n')
    try {
      await sendDeveloperAlert({ subject: `Scanned statement not proven — client ${clientId.slice(0, 8)}`, text })
      if (row) await supabase.from('ica_alerts').update({ emailed_at: new Date().toISOString() }).eq('id', row.id)
    } catch (err) {
      if (row) await supabase.from('ica_alerts').update({ email_error: (err instanceof Error ? err.message : 'unknown').slice(0, 500) }).eq('id', row.id)
    }
  } catch {
    // The alert never stops the reading.
  }
}
