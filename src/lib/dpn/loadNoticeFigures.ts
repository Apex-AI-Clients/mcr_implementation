import type { getSupabaseServerClient } from '@/lib/supabase/server'
import { DOCUMENT_CATEGORIES } from '@/lib/constants'
import { readDirectors } from '@/lib/clients/companyDetails'
import { buildDpnPanel, sydneyToday } from './view'
import { summariseNotices } from './summary'
import { dpnNoticeFigures, type DpnNoticeFigures } from './noticeFigures'
import { loadNoticeAccount } from './noticeAccount'
import { DPN_PARSER_VERSION } from './stored'
import { readAndStoreNotice } from './store'

type ServerClient = ReturnType<typeof getSupabaseServerClient>

/**
 * The client's director penalty notices' figures (noticeFigures.ts), read
 * from storage the same way the DPN page reads them. Null when no notice on
 * file has figures. Server only.
 */
export async function loadDpnNoticeFigures(supabase: ServerClient, clientId: string): Promise<DpnNoticeFigures | null> {
  const [{ data: docs }, { data: initialNoticeRows }, { data: company }] = await Promise.all([
    supabase
      .from('documents')
      .select('id, original_filename, file_path')
      .eq('client_id', clientId)
      .eq('doc_category', DOCUMENT_CATEGORIES.DIRECTOR_PENALTY_NOTICES),
    supabase.from('director_penalty_notices').select('*').eq('client_id', clientId),
    supabase.from('company_details').select('acn_number, directors').eq('client_id', clientId).maybeSingle(),
  ])
  if (!docs?.length) return null

  // Re-read any automatically parsed notice from an older parser version (e.g. SGC notices stored before v3).
  let noticeRows = initialNoticeRows ?? []
  const byDoc = new Map(noticeRows.map((r) => [r.document_id, r]))
  const staleDocs = docs.filter((d) => {
    if (!d.file_path) return false
    const row = byDoc.get(d.id)
    return !row || (row.source === 'parsed' && (row.parser_version ?? 0) < DPN_PARSER_VERSION)
  })
  if (staleDocs.length > 0) {
    await Promise.all(staleDocs.map((d) => readAndStoreNotice(supabase, { id: d.id, client_id: clientId, file_path: d.file_path! })))
    const { data: refreshed } = await supabase.from('director_penalty_notices').select('*').eq('client_id', clientId)
    if (refreshed) noticeRows = refreshed
  }
  if (!noticeRows.length) return null

  const todayIso = sydneyToday()
  const panel = buildDpnPanel({
    documents: docs.map((d) => ({ id: d.id, originalFilename: d.original_filename })),
    noticeRows,
    client: { no_dpn_confirmed_at: null, no_dpn_confirmed_by: null, no_dpn_cleared_note: null },
    file: { acn: company?.acn_number ?? null, directors: readDirectors(company?.directors) },
    todayIso,
    account: await loadNoticeAccount(supabase, clientId).catch(() => null),
  })
  return dpnNoticeFigures(summariseNotices(panel.notices, todayIso))
}
