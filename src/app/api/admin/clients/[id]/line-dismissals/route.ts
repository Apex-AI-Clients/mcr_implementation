import { NextRequest, NextResponse, after } from 'next/server'
import { recomputeAfterChoice, refreshKeyFigures } from '@/lib/keyFigures/store'
import { z } from 'zod'
import { getSupabaseServerClient } from '@/lib/supabase/server'
import { requireStaffUser, staffAuthorName } from '@/lib/auth/staff'
import { loadPrintedComparison } from '@/lib/printed/store'
import { dismissLine, MappingError } from '@/lib/printed/mappingStore'

/**
 * POST — "Not a loan account": staff turning down a possible director loan line on the latest balance
 * sheet (mapping.ts, predictionFinancials; migration 0062). Who answered comes from the session; the
 * line is checked against the comparison as it is now.
 * Either loan figure (debit or credit side) can answer. The key figures are worked out and stored before the
 * answer, which carries them; the independent AI check follows after it (never on a page load).
 */

interface Params {
  params: Promise<{ id: string }>
}

const BodySchema = z.object({ meaning: z.enum(['loan_receivable', 'loan_payable']), rowKey: z.string().min(1).max(1000) })

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const staff = await requireStaffUser()
    if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id: clientId } = await params
    const parsed = BodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

    const supabase = getSupabaseServerClient()
    const loaded = await loadPrintedComparison(supabase, clientId)
    const row = loaded.comparison.tables.flatMap((t) => t.rows).find((r) => r.key === parsed.data.rowKey)
    if (!row) return NextResponse.json({ error: 'That line is not on the statements any more. Refresh the page.' }, { status: 422 })
    await dismissLine(supabase, clientId, staffAuthorName(staff), { meaning: parsed.data.meaning, rowKey: row.key, label: row.label })
    // Worked out and stored before the answer (the screen shows it at once); the AI check follows after it.
    const changed = await recomputeAfterChoice(supabase, clientId, [parsed.data.meaning], loaded)
    after(() => refreshKeyFigures(getSupabaseServerClient(), clientId, 'a possible line dismissed'))
    return NextResponse.json({ ok: true, ...(changed ?? {}) })
  } catch (err) {
    if (err instanceof MappingError) return NextResponse.json({ error: err.message }, { status: 422 })
    console.error('[POST line-dismissals]', err instanceof Error ? err.message : 'unknown')
    return NextResponse.json({ error: 'Failed to save the answer' }, { status: 500 })
  }
}
