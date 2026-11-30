/**
 * POST /api/admin/clients/[id]/predict-outcome/finalise   { action: 'finalise' | 'unlock' }
 *
 * Admin-only. Finalise freezes the saved SBR prediction (the predict route then
 * answers 409 and never overwrites it); Unlock makes it editable again. Who and
 * when come from the session and are stored in the row's input_overrides.finalise
 * (jsonb; no schema change). Only that key is written; the rest is kept.
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSupabaseAuthClient, getSupabaseServerClient } from '@/lib/supabase/server'
import { staffAuthorName } from '@/lib/auth/staff'
import { finaliseState, isPredictionFinalised, readFinaliseRecord, withFinaliseRecord } from '@/lib/sbr/finalise'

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

const BodySchema = z.object({ action: z.enum(['finalise', 'unlock']) })

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const admin = await requireAdmin()
    if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { id: clientId } = await params
    const parsed = BodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    const { action } = parsed.data

    const supabase = getSupabaseServerClient()
    const { data: client } = await supabase.from('clients').select('id, workflow').eq('id', clientId).maybeSingle()
    if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 })
    if (client.workflow === 'cvl') {
      return NextResponse.json({ error: 'This file has moved to CVL; its SBR record is read-only.' }, { status: 409 })
    }

    const { data: row } = await supabase
      .from('sbr_outcome_predictions')
      .select('input_overrides, stale_reason')
      .eq('client_id', clientId)
      .maybeSingle()
    if (!row) return NextResponse.json({ error: 'There is no saved prediction to finalise. Run it first.' }, { status: 409 })

    const finalised = isPredictionFinalised(row)
    const by = staffAuthorName(admin)
    const now = new Date().toISOString()

    if (action === 'finalise') {
      if (finalised) return NextResponse.json({ error: 'This prediction is already finalised.' }, { status: 409 })
      // A prediction that must not be used (unreadable ATO dates) is never frozen.
      if (row.stale_reason) return NextResponse.json({ error: 'This prediction must be re-run before it can be finalised.' }, { status: 409 })
      const patch = {
        input_overrides: withFinaliseRecord(row.input_overrides, {
          ...readFinaliseRecord(row.input_overrides),
          finalisedAt: now,
          finalisedBy: by,
        }),
      }
      const { error } = await supabase.from('sbr_outcome_predictions').update(patch).eq('client_id', clientId)
      if (error) {
        console.error('[POST predict-outcome finalise] update failed', error.message)
        return NextResponse.json({ error: 'Could not finalise the prediction.' }, { status: 500 })
      }
      return NextResponse.json({ ok: true, ...finaliseState({ ...row, ...patch }) })
    }

    if (!finalised) return NextResponse.json({ error: 'This prediction is not finalised.' }, { status: 409 })
    const patch = {
      input_overrides: withFinaliseRecord(row.input_overrides, {
        ...readFinaliseRecord(row.input_overrides),
        unlockedAt: now,
        unlockedBy: by,
      }),
    }
    const { error } = await supabase.from('sbr_outcome_predictions').update(patch).eq('client_id', clientId)
    if (error) {
      console.error('[POST predict-outcome finalise] unlock failed', error.message)
      return NextResponse.json({ error: 'Could not unlock the prediction.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, ...finaliseState({ ...row, ...patch }) })
  } catch (err) {
    console.error('[POST predict-outcome finalise] unexpected', err instanceof Error ? err.message : 'unknown')
    return NextResponse.json({ error: 'Failed to update the prediction.' }, { status: 500 })
  }
}
