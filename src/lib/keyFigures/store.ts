import { createHash } from 'crypto'
import type { getSupabaseServerClient } from '@/lib/supabase/server'
import { loadPrintedComparison, type LoadedComparison } from '@/lib/printed/store'
import { applyAutoMapping, loadDismissedLines, loadMapping, loadRelatedNames, type EffectiveMapping } from '@/lib/printed/mappingStore'
import type { MappingEntry } from '@/lib/printed/mapping'
import type { RelatedNames } from '@/lib/printed/dictionary'
import type { Json } from '@/types/database'
import { ENGINE_VERSION, resolveKeyFigures, type KeyFigures } from './engine'
import { checkInvariants, holdFailures, type InvariantReport } from './invariants'
import { raiseDeveloperAlert } from '@/lib/alerts/developerAlert'

/**
 * Server-only. The stored key-figures result (migration 0068, key_figure_snapshots): the engine's
 * result for a client, worked out again ONLY when its inputs change (the user's root-cause plan,
 * Stage 2): a document (added, re-read, removed; a source or a scanned figure chosen), a staff
 * choice (a line chosen or dismissed), the names on file, or the engine version. Each part is
 * fingerprinted; a result whose fingerprint matches is used as stored.
 *
 * Before migration 0068 is applied the result is worked out and used, never stored. A comparison
 * with statements still unread (stored reads only, after a reader fix) is never stored either: it
 * would be the result of half the documents.
 */

type ServerClient = ReturnType<typeof getSupabaseServerClient>

export interface KeyFigureInputs {
  loaded: LoadedComparison
  effective: EffectiveMapping
  names: Required<RelatedNames>
  dismissed: ReadonlySet<string>
}

export interface InputParts {
  documents: string
  choices: string
  names: string
  engine: string
}

export interface KeyFiguresSnapshot {
  result: KeyFigures
  inputsHash: string
  parts: InputParts
  computedAt: string
  /** 'stored' (used as stored), or why it was worked out now: 'first', 'documents', 'choices', 'names', 'engine'. */
  reason: string
  /** False before migration 0068, or while statements are still being read. */
  stored: boolean
  /** The consistency checks (invariants.ts); a failed one holds the figures it covers. */
  invariants: InvariantReport
}

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** The fields of a choice the result depends on: which line, for what, by whom and when (its origin is shown). */
const choiceKey = (e: MappingEntry) => [e.meaning, e.rowKey, e.nonePrinted, e.confirmedBy, e.confirmedAt, e.autoRule ?? null, e.updatedNote ?? null]

/** Each input part's fingerprint, and the whole. Pure. */
export function fingerprint({ loaded, effective, names, dismissed }: KeyFigureInputs): { parts: InputParts; hash: string } {
  const parts: InputParts = {
    // The comparison as built: every document, read, chosen source and chosen scanned figure.
    documents: sha256(loaded.comparison),
    choices: sha256({
      mapping: effective.mapping.map(choiceKey).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      possible: Object.entries(effective.possible)
        .map(([m, lines]) => [m, (lines ?? []).map((l) => [l.rowKey, l.why])])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      dismissed: [...dismissed].sort(),
    }),
    names: sha256({ directors: [...names.directors].sort(), parties: [...names.parties].sort() }),
    engine: ENGINE_VERSION,
  }
  return { parts, hash: sha256(parts) }
}

/** Which parts changed since the stored result: 'documents, choices'. */
export function changedParts(before: Partial<InputParts> | null, now: InputParts): string {
  if (!before) return 'first'
  const changed = (Object.keys(now) as (keyof InputParts)[]).filter((k) => before[k] !== now[k])
  return changed.length ? changed.join(', ') : 'unchanged'
}

/** Everything the engine reads, from the database (applyAutoMapping keeps its decisions, as on every page). */
export async function loadKeyFigureInputs(
  supabase: ServerClient,
  clientId: string,
  { loaded, readMissing = true }: { loaded?: LoadedComparison; readMissing?: boolean } = {},
): Promise<KeyFigureInputs> {
  const [comparison, stored, names, dismissed] = await Promise.all([
    loaded ?? loadPrintedComparison(supabase, clientId, { readMissing }),
    loadMapping(supabase, clientId),
    loadRelatedNames(supabase, clientId),
    loadDismissedLines(supabase, clientId),
  ])
  const effective = await applyAutoMapping(supabase, clientId, comparison, stored, names)
  return { loaded: comparison, effective, names, dismissed }
}

/** The engine on loaded inputs, its consistency checks run, and any figure a failed check covers held. Pure. */
export function checkedKeyFigures({ loaded, effective, names, dismissed }: KeyFigureInputs): { result: KeyFigures; invariants: InvariantReport } {
  const raw = resolveKeyFigures({ comparison: loaded.comparison, mapping: effective.mapping, possible: effective.possible, names, dismissed })
  const invariants = checkInvariants(raw, loaded.comparison)
  return { result: holdFailures(raw, invariants.failures), invariants }
}

/** The checked result only (invariants.ts holds what a failed check covers). Pure. */
export function computeKeyFigures(inputs: KeyFigureInputs): KeyFigures {
  return checkedKeyFigures(inputs).result
}

interface StoredRow {
  id: string
  inputs_hash: string
  input_parts: Json
  computed_at: string
  result: Json
  invariants: Json | null
}

const NO_CHECKS: InvariantReport = { checked: { prediction_debit: 0, views_match: 0, asset_totals: 0, person_accounts: 0 }, failures: [] }
const storedInvariants = (j: Json | null): InvariantReport => (j && typeof j === 'object' && 'failures' in (j as object) ? (j as unknown as InvariantReport) : NO_CHECKS)

/** One alert per client and set of inputs: what differs, as ids, labels and figures. */
async function alertInvariants(supabase: ServerClient, clientId: string, hash: string, report: InvariantReport): Promise<void> {
  await raiseDeveloperAlert(supabase, {
    kind: 'key_figures_check',
    key: `key_figures_check:${clientId}:${hash.slice(0, 16)}`,
    subject: `Key figures held: ${report.failures.length} consistency check(s) failed — client ${clientId.slice(0, 8)}`,
    lines: [
      'The key figures a check covers show "Being prepared" until it passes (src/lib/keyFigures/invariants.ts).',
      '',
      `Client id: ${clientId}`,
      `Engine: ${ENGINE_VERSION}; inputs ${hash.slice(0, 16)}`,
      '',
      ...report.failures.map((f) => `${f.check}${f.period ? ` (${f.period})` : ''}: ${f.detail}`),
    ],
    details: { client_id: clientId, failures: report.failures.length, checks: [...new Set(report.failures.map((f) => f.check))].join(',') },
  })
}

/**
 * The client's key figures: the stored result when its inputs are unchanged; otherwise worked out
 * now and stored as the new current result (the previous one kept as history).
 */
export async function keyFiguresFor(supabase: ServerClient, clientId: string, inputs?: KeyFigureInputs): Promise<KeyFiguresSnapshot> {
  const now = inputs ?? (await loadKeyFigureInputs(supabase, clientId))
  const { parts, hash } = fingerprint(now)
  const fresh = (reason: string, stored: boolean): KeyFiguresSnapshot => ({ ...checkedKeyFigures(now), inputsHash: hash, parts, computedAt: new Date().toISOString(), reason, stored })

  const current = await supabase
    .from('key_figure_snapshots')
    .select('id, inputs_hash, input_parts, computed_at, result, invariants')
    .eq('client_id', clientId)
    .eq('is_current', true)
    .maybeSingle()
  // Before migration 0068: worked out, never stored.
  if (current.error) return fresh('not stored (migration 0068 not applied)', false)
  const row = current.data as StoredRow | null
  if (row && row.inputs_hash === hash) {
    return { result: row.result as unknown as KeyFigures, inputsHash: hash, parts, computedAt: row.computed_at, reason: 'stored', stored: true, invariants: storedInvariants(row.invariants) }
  }
  // Half the documents read: used, never stored.
  if (now.loaded.unread > 0) return fresh('not stored (statements still being read)', false)

  const reason = changedParts((row?.input_parts ?? null) as Partial<InputParts> | null, parts)
  const snapshot = fresh(reason, true)
  // A check that failed: the developer is told once per set of inputs (ids and labels only, no client name).
  if (snapshot.invariants.failures.length) await alertInvariants(supabase, clientId, hash, snapshot.invariants)
  if (row) {
    // Claimed once: only the row still current is retired; another request that got there first wins.
    const { data: retired } = await supabase.from('key_figure_snapshots').update({ is_current: false }).eq('id', row.id).eq('is_current', true).select('id')
    if (!retired?.length) return reread(supabase, clientId, snapshot)
  }
  const { error } = await supabase.from('key_figure_snapshots').insert({
    client_id: clientId,
    engine_version: ENGINE_VERSION,
    inputs_hash: hash,
    input_parts: parts as unknown as Json,
    reason,
    computed_at: snapshot.computedAt,
    is_current: true,
    result: snapshot.result as unknown as Json,
    invariants: snapshot.invariants as unknown as Json,
  })
  if (error) return reread(supabase, clientId, snapshot)
  return snapshot
}

/** Another request stored a result first: use it when it is for the same inputs, else ours (unstored). */
async function reread(supabase: ServerClient, clientId: string, ours: KeyFiguresSnapshot): Promise<KeyFiguresSnapshot> {
  const { data } = await supabase.from('key_figure_snapshots').select('inputs_hash, computed_at, result, invariants').eq('client_id', clientId).eq('is_current', true).maybeSingle()
  if (data && data.inputs_hash === ours.inputsHash) return { ...ours, result: data.result as unknown as KeyFigures, computedAt: data.computed_at, reason: 'stored', stored: true, invariants: storedInvariants(data.invariants) }
  return { ...ours, stored: false }
}

/**
 * After a change to a client's inputs (a statement read, a document removed, a staff choice): bring
 * the stored result up to date now, so it never waits for a page to open. Never throws: a failure is
 * logged, and the next read works it out again.
 */
export async function refreshKeyFigures(supabase: ServerClient, clientId: string, why: string): Promise<void> {
  try {
    const snapshot = await keyFiguresFor(supabase, clientId)
    if (snapshot.reason !== 'stored') console.info(`[key-figures] ${why}: ${snapshot.reason}${snapshot.stored ? '' : ' (not stored)'}`)
  } catch (err) {
    console.error(`[key-figures] could not refresh after ${why}:`, err instanceof Error ? err.message : err)
  }
}

/** The stored current result, as it is (the release diff compares the deployed code's against new code's). */
export async function storedKeyFigures(supabase: ServerClient, clientId: string): Promise<{ result: KeyFigures; inputsHash: string; computedAt: string; engineVersion: string } | null> {
  const { data, error } = await supabase
    .from('key_figure_snapshots')
    .select('result, inputs_hash, computed_at, engine_version')
    .eq('client_id', clientId)
    .eq('is_current', true)
    .maybeSingle()
  if (error || !data) return null
  return { result: data.result as unknown as KeyFigures, inputsHash: data.inputs_hash, computedAt: data.computed_at, engineVersion: data.engine_version }
}
