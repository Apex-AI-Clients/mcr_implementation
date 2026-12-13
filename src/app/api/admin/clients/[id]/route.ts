import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServerClient, getSupabaseAuthClient } from '@/lib/supabase/server'
import { normaliseClientPhone } from '@/lib/clients/phone'
import { staffAuthorName } from '@/lib/auth/staff'
import { releaseLeadsOfDeletedClient } from '@/lib/leads/clientDeleted'

interface Params {
  params: Promise<{ id: string }>
}

async function requireAdmin() {
  const authClient = await getSupabaseAuthClient()
  const {
    data: { user },
    error,
  } = await authClient.auth.getUser()
  if (error) console.error('[requireAdmin] auth error:', error.message)
  if (!user) return null
  if (user.app_metadata?.role === 'client') return null
  return user
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const admin = await requireAdmin()
    if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id } = await params
    const supabase = getSupabaseServerClient()

    const { data: client, error } = await supabase
      .from('clients')
      .select('*')
      .eq('id', id)
      .single()

    if (error || !client) {
      return NextResponse.json({ error: 'Client not found' }, { status: 404 })
    }

    const { data: documents } = await supabase
      .from('documents')
      .select('*')
      .eq('client_id', id)
      .order('uploaded_at', { ascending: false })

    return NextResponse.json({ ...client, documents: documents ?? [] })
  } catch (err) {
    console.error('[GET /api/admin/clients/[id]]', err)
    return NextResponse.json({ error: 'Failed to fetch client' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const admin = await requireAdmin()
    if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id } = await params
    const body = await req.json()
    // Stored in the same normalised shape the create route uses.
    if (body && typeof body === 'object' && 'phone' in body) {
      body.phone = normaliseClientPhone(body.phone)
    }
    // Archiving has its own routes (archive/, restore/), which record who and
    // why. Never through a general edit.
    if (body && typeof body === 'object') {
      delete body.archived_at
      delete body.archived_by
      delete body.archived_reason
    }
    const supabase = getSupabaseServerClient()

    const { data, error } = await supabase
      .from('clients')
      .update(body)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error
    return NextResponse.json(data)
  } catch (err) {
    console.error('[PATCH /api/admin/clients/[id]]', err)
    return NextResponse.json({ error: 'Failed to update client' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const admin = await requireAdmin()
    if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id } = await params
    const supabase = getSupabaseServerClient()

    const { data: client, error: lookupError } = await supabase
      .from('clients')
      .select('id, name, auth_user_id, archived_at, archived_by, archived_reason, workflow')
      .eq('id', id)
      .maybeSingle()

    if (lookupError || !client) {
      return NextResponse.json({ error: 'Client not found' }, { status: 404 })
    }

    // Permanent delete is the Archive's job. A client on the list is archived
    // first (POST archive/), so nothing is destroyed in one click.
    if (!client.archived_at) {
      return NextResponse.json(
        { error: 'Archive this client before deleting it permanently.' },
        { status: 409 },
      )
    }
    // Archived from SBR but still active on the CVL list (migration 0047): remove from CVL first.
    // A CVL-only client already in the CVL Archive (workflow === 'cvl') can always be deleted permanently,
    // even if an older lead-delete archive left cvl_cases.removed_at null.
    if (client.workflow !== 'cvl') {
      const { data: openCase, error: caseError } = await supabase
        .from('cvl_cases')
        .select('id')
        .eq('client_id', id)
        .is('removed_at', null)
        .maybeSingle()
      if (caseError) throw caseError
      if (openCase) {
        return NextResponse.json({ error: 'This client is still in CVL: remove it from CVL before deleting it permanently.' }, { status: 409 })
      }
    }

    // 0. Who deleted which client, when, and why it was archived (migration
    // 0035): written first, so nothing is deleted without the record.
    const by = staffAuthorName(admin)
    const { error: logError } = await supabase.from('client_deletions').insert({
      client_id: client.id,
      client_name: client.name,
      deleted_by: by,
      archived_at: client.archived_at,
      archived_by: client.archived_by,
      archived_reason: client.archived_reason,
    })
    if (logError) {
      console.error('[DELETE /api/admin/clients/[id]] client_deletions', logError.message)
      return NextResponse.json({ error: 'Could not record the deletion, so nothing was deleted.' }, { status: 500 })
    }

    // 1. Remove storage objects. Files live at documents/{client_id}/{uuid}.{ext},
    // with the kept ASIC extracts (migration 0041) and the generated CVL forms
    // (0039) beside them; neither is a documents row.
    const [{ data: docs }, { data: extracts }, { data: generated }] = await Promise.all([
      supabase.from('documents').select('file_path').eq('client_id', id),
      supabase.from('client_asic_extracts').select('file_path').eq('client_id', id),
      supabase.from('cvl_generated_documents').select('file_path').eq('client_id', id),
    ])

    const paths = [...(docs ?? []), ...(extracts ?? []), ...(generated ?? [])].map((d) => d.file_path).filter(Boolean) as string[]
    if (paths.length > 0) {
      const { error: storageError } = await supabase.storage.from('documents').remove(paths)
      if (storageError) {
        // Log but proceed — DB delete should still go through. Storage orphans
        // are recoverable via the bucket; an aborted delete leaves a worse state.
        console.error('[DELETE /api/admin/clients/[id]] storage.remove', storageError)
      }
    }

    // 2. The lead converted into this file goes back to its stage before
    // conversion, with a note of when and by whom. Before the row goes:
    // converted_client_id is ON DELETE SET NULL, and the link is the only way
    // to find it. If this fails, nothing is deleted.
    await releaseLeadsOfDeletedClient(supabase, id, by)

    // 3. Delete the clients row. FK CASCADE handles documents, accountant_details,
    // company_details, and document_chunks.
    const { error: deleteError } = await supabase.from('clients').delete().eq('id', id)
    if (deleteError) throw deleteError

    // 4. Remove the auth user so the email can be reused. ON DELETE SET NULL on
    // clients.auth_user_id means this can also be done before step 2; doing it
    // last keeps the auth user around if the DB delete fails.
    if (client.auth_user_id) {
      const { error: authError } = await supabase.auth.admin.deleteUser(client.auth_user_id)
      if (authError) {
        console.error('[DELETE /api/admin/clients/[id]] auth.admin.deleteUser', authError)
      }
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    const detail = err instanceof Error ? err.message : JSON.stringify(err)
    console.error('[DELETE /api/admin/clients/[id]]', detail, err)
    return NextResponse.json(
      { error: 'Failed to delete client', detail },
      { status: 500 },
    )
  }
}
