import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseServerClient, getSupabaseAuthClient } from '@/lib/supabase/server'
import { getSignedUrl } from '@/lib/storage/upload'

interface Params {
  params: Promise<{ id: string }>
}

/**
 * A signed link to a stored document (≤ 300 s).
 * No parameters: JSON { url, filename }, forcing a download (as before).
 * `redirect=1`: redirects to the link, so a plain <a href> works (no pop-up to block).
 * `mode=view`: shows the file inline instead of downloading; `page=N` opens it at page N.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const query = req.nextUrl.searchParams
  const redirect = query.get('redirect') === '1'
  const view = query.get('mode') === 'view'
  const pageParam = query.get('page') ?? ''
  const page = /^[1-9]\d*$/.test(pageParam) ? Number(pageParam) : null

  const fail = (status: number, json: string, message: string) =>
    redirect ? htmlMessage(status, message) : NextResponse.json({ error: json }, { status })

  try {
    // Auth check
    const authClient = await getSupabaseAuthClient()
    const {
      data: { user },
    } = await authClient.auth.getUser()
    if (!user) {
      return fail(401, 'Unauthorized', "You're signed out. Sign in and try again.")
    }

    const { id } = await params
    const supabase = await getSupabaseServerClient()

    const { data: doc, error } = await supabase
      .from('documents')
      .select('file_path, original_filename')
      .eq('id', id)
      .single()

    if (error || !doc) {
      return fail(404, 'Document not found', "This file couldn't be found.")
    }

    const signedUrl = await getSignedUrl(supabase, doc.file_path, doc.original_filename, {
      mode: view ? 'view' : 'download',
    })

    if (redirect) {
      const target = view && page ? `${signedUrl}#page=${page}` : signedUrl
      return NextResponse.redirect(target, 303)
    }

    return NextResponse.json({ url: signedUrl, filename: doc.original_filename })
  } catch (err) {
    console.error('[GET /api/admin/documents/[id]/download]', err)
    return fail(500, 'Failed to generate download URL', "This file couldn't be opened. Try again.")
  }
}

/** A short plain page for a failure in a new tab, instead of raw JSON. */
function htmlMessage(status: number, message: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${message}</title>
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#0B0E16">
<p>${message}</p></body></html>`
  return new NextResponse(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
