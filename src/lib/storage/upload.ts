import { randomUUID } from 'crypto'
import path from 'path'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SIGNED_URL_EXPIRY_SECONDS } from '@/lib/constants'

const BUCKET = 'documents'

/**
 * A one-time URL the browser uploads the file to directly. Large files cannot
 * pass through an API route — Vercel refuses request bodies over 4.5 MB — so
 * the route only signs the upload and the bytes go straight to Storage.
 */
export async function createUploadTarget(
  supabase: SupabaseClient,
  clientId: string,
  originalFilename: string,
): Promise<{ path: string; token: string }> {
  const ext = path.extname(originalFilename) || ''
  const storagePath = `${clientId}/${randomUUID()}${ext}`

  const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(storagePath)
  if (error || !data) throw error ?? new Error('Failed to create signed upload URL')

  return { path: data.path, token: data.token }
}

/** Size and content type of a stored object, or null when it is not there. */
export async function getStoredObjectInfo(
  supabase: SupabaseClient,
  filePath: string,
): Promise<{ size: number; contentType: string } | null> {
  const { data, error } = await supabase.storage.from(BUCKET).info(filePath)
  if (error || !data) return null
  return { size: data.size ?? 0, contentType: data.contentType ?? '' }
}

/** A stored object's text, or null when it cannot be read. */
export async function readStoredText(supabase: SupabaseClient, filePath: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from(BUCKET).download(filePath)
  if (error || !data) return null
  return data.text()
}

/** A stored file's bytes, or null. */
export async function readStoredBytes(supabase: SupabaseClient, filePath: string): Promise<Uint8Array | null> {
  const { data, error } = await supabase.storage.from(BUCKET).download(filePath)
  if (error || !data) return null
  return new Uint8Array(await data.arrayBuffer())
}

export async function removeFromStorage(supabase: SupabaseClient, filePath: string) {
  await supabase.storage.from(BUCKET).remove([filePath])
}

export async function getSignedUrl(
  supabase: SupabaseClient,
  filePath: string,
  downloadName?: string,
  { mode = 'download' }: { mode?: 'download' | 'view' } = {},
): Promise<string> {
  // 'view' leaves out `download`, so the browser shows the file inline.
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(
      filePath,
      SIGNED_URL_EXPIRY_SECONDS,
      mode === 'view' ? undefined : { download: downloadName ?? true },
    )

  if (error || !data) throw error ?? new Error('Failed to create signed URL')

  return data.signedUrl
}
