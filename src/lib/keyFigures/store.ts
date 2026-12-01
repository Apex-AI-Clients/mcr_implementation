import { createHash } from 'crypto'
import type { getSupabaseServerClient } from '@/lib/supabase/server'
import { loadPrintedComparison, type LoadedComparison } from '@/lib/printed/store'
import { applyAutoMapping, loadDismissedLines, loadMapping, loadRelatedNames, type EffectiveMapping } from '@/lib/printed/mappingStore'
import type { MappingEntry } from '@/lib/printed/mapping'
import type { RelatedNames } from '@/lib/printed/dictionary'
import type { Json } from '@/types/database'
import { ENGINE_VERSION, resolveKeyFigures, type KeyFigure, type KeyFigures } from './engine'
import type { Meaning } from '@/lib/printed/meanings'
import type { PossibleLine } from '@/lib/printed/autoMapping'
import { possibleFrom } from './views'
import type { DirectorLoanInput } from '@/lib/sbr/directorLoan'
import { checkInvariants, holdFailures, type InvariantReport } from './invariants'
import { raiseDeveloperAlert } from '@/lib/alerts/developerAlert'
import { compareAgain, compareWithEngine, holdDisagreements, notRun, type AiCheckReport } from './aiCheck'
import { CHECKED_FIGURES, runKeyFigureCheck } from '@/lib/ai/keyFigureCheck'
import { keyFigureCheckEnabled } from '@/lib/ai/openrouterClient'
import { loadMaskRecords } from '@/lib/printed/mappingStore'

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
  /** The independent AI check (aiCheck.ts): a figure Claude's agreed answer contradicts is held. */
  aiCheck: AiCheckReport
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
  ai_check: Json | null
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
/** Whether a stored check still covers these inputs (the documents and choices Claude was shown). */
function checkStands(ai: AiCheckReport | null, parts: InputParts): boolean {
  return !!ai && ai.status !== 'not_run' && !!ai.inputs && ai.inputs.documents === parts.documents && ai.inputs.choices === parts.choices
}

/**
 * The independent AI check on a checked result: asked twice, only agreed figures compared. Off, with no
 * statements, or failing: the engine's figures stand, and a failure goes to the alert log.
 */
async function runAiCheck(supabase: ServerClient, clientId: string, now: KeyFigureInputs, checked: KeyFigures, parts: InputParts, hash: string): Promise<AiCheckReport> {
  if (!keyFigureCheckEnabled()) return notRun('off (KEY_FIGURE_AI_CHECK=off, or no OpenRouter key)')
  if (checked.periods.length === 0) return notRun('no statements')
  try {
    const records = await loadMaskRecords(supabase, clientId, now.loaded.comparison)
    const run = await runKeyFigureCheck(now.loaded.comparison, records, now.effective.mapping, now.dismissed)
    const report = compareWithEngine(checked, run.answers, { ranAt: new Date().toISOString(), model: run.model, generationIds: run.generationIds, inputs: { documents: parts.documents, choices: parts.choices } }, CHECKED_FIGURES)
    if (report.disagreements.length) await alertDisagreements(supabase, clientId, hash, report)
    return report
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'unknown'
    await raiseDeveloperAlert(supabase, {
      kind: 'key_figures_ai_check',
      key: `key_figures_ai_check_not_run:${clientId}:${hash.slice(0, 16)}`,
      subject: `Key figures: the independent AI check did not run — client ${clientId.slice(0, 8)}`,
      lines: ['The engine\'s figures stand on their own proofs (src/lib/keyFigures/aiCheck.ts).', '', `Client id: ${clientId}`, `Inputs: ${hash.slice(0, 16)}`, `Error kind: ${kind}`],
      details: { client_id: clientId, error: kind },
    })
    return notRun(`failed: ${kind}`)
  }
}

/** One alert per client and set of inputs: both answers and the lines involved, masked labels only. */
async function alertDisagreements(supabase: ServerClient, clientId: string, hash: string, report: AiCheckReport): Promise<void> {
  await raiseDeveloperAlert(supabase, {
    kind: 'key_figures_ai_check',
    key: `key_figures_ai_check:${clientId}:${hash.slice(0, 16)}`,
    subject: `Key figures held: the independent AI check disagrees on ${report.disagreements.length} figure(s) — client ${clientId.slice(0, 8)}`,
    lines: [
      'Each figure below shows "Being prepared" until the rulebook or the answer is fixed (npm run layout:investigate).',
      '',
      `Client id: ${clientId}`,
      `Engine: ${ENGINE_VERSION}; inputs ${hash.slice(0, 16)}; model ${report.model ?? '?'}`,
      '',
      ...report.disagreements.flatMap((d) => [
        `${d.meaning} ${d.period}: engine ${d.engine ?? '—'}, AI ${d.ai ?? '—'}`,
        ...d.aiLines.map((l) => `   AI line ${l.id} (${l.amount >= 0 ? '+' : ''}${l.amount}): ${l.masked}`),
      ]),
    ],
    details: { client_id: clientId, disagreements: report.disagreements.length },
  })
}

/**
 * The client's key figures: the stored result when its inputs are unchanged; otherwise worked out
 * now and stored as the new current result (the previous one kept as history).
 *
 * `aiCheck` (the triggers after an upload, a re-read or a staff choice; never a page load): run the
 * independent AI check when the documents or choices it last saw have changed.
 */
export async function keyFiguresFor(supabase: ServerClient, clientId: string, inputs?: KeyFigureInputs, { aiCheck = false }: { aiCheck?: boolean } = {}): Promise<KeyFiguresSnapshot> {
  const now = inputs ?? (await loadKeyFigureInputs(supabase, clientId))
  const { parts, hash } = fingerprint(now)
  const fresh = (reason: string, stored: boolean): KeyFiguresSnapshot => ({ ...checkedKeyFigures(now), aiCheck: notRun('not stored'), inputsHash: hash, parts, computedAt: new Date().toISOString(), reason, stored })

  const current = await supabase
    .from('key_figure_snapshots')
    .select('id, inputs_hash, input_parts, computed_at, result, invariants, ai_check')
    .eq('client_id', clientId)
    .eq('is_current', true)
    .maybeSingle()
  // Before migration 0068: worked out, never stored (and never checked by the AI: nothing would keep it).
  if (current.error) return fresh('not stored (migration 0068 not applied)', false)
  const row = current.data as StoredRow | null
  const storedAi = (row?.ai_check ?? null) as AiCheckReport | null
  if (row && row.inputs_hash === hash) {
    const stored: KeyFiguresSnapshot = { result: row.result as unknown as KeyFigures, inputsHash: hash, parts, computedAt: row.computed_at, reason: 'stored', stored: true, invariants: storedInvariants(row.invariants), aiCheck: storedAi ?? notRun('not run yet') }
    if (!aiCheck || checkStands(storedAi, parts)) return stored
    // Stored by a page load since the last change: checked now, the stored row updated in place.
    const checked = checkedKeyFigures(now)
    const report = await runAiCheck(supabase, clientId, now, checked.result, parts, hash)
    const result = holdDisagreements(checked.result, report)
    await supabase.from('key_figure_snapshots').update({ result: result as unknown as Json, ai_check: report as unknown as Json }).eq('id', row.id)
    return { ...stored, result, aiCheck: report }
  }
  // Half the documents read: used, never stored.
  if (now.loaded.unread > 0) return fresh('not stored (statements still being read)', false)

  const reason = changedParts((row?.input_parts ?? null) as Partial<InputParts> | null, parts)
  const checked = checkedKeyFigures(now)
  // A check that failed: the developer is told once per set of inputs (ids and labels only, no client name).
  if (checked.invariants.failures.length) await alertInvariants(supabase, clientId, hash, checked.invariants)
  // The AI check: run on a change; carried over (compared again, not asked) while the documents and
  // choices it saw stand; otherwise left for the next upload or staff choice.
  const report = aiCheck
    ? await runAiCheck(supabase, clientId, now, checked.result, parts, hash)
    : checkStands(storedAi, parts)
      ? compareAgain(checked.result, storedAi!, CHECKED_FIGURES)
      : notRun('worked out on a page load; checked after the next statement upload or staff choice')
  const snapshot: KeyFiguresSnapshot = { ...checked, result: holdDisagreements(checked.result, report), aiCheck: report, inputsHash: hash, parts, computedAt: new Date().toISOString(), reason, stored: true }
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
    ai_check: snapshot.aiCheck as unknown as Json,
  })
  if (error) return reread(supabase, clientId, snapshot)
  return snapshot
}

/** Another request stored a result first: use it when it is for the same inputs, else ours (unstored). */
async function reread(supabase: ServerClient, clientId: string, ours: KeyFiguresSnapshot): Promise<KeyFiguresSnapshot> {
  const { data } = await supabase.from('key_figure_snapshots').select('inputs_hash, computed_at, result, invariants, ai_check').eq('client_id', clientId).eq('is_current', true).maybeSingle()
  if (data && data.inputs_hash === ours.inputsHash) {
    return { ...ours, result: data.result as unknown as KeyFigures, computedAt: data.computed_at, reason: 'stored', stored: true, invariants: storedInvariants(data.invariants), aiCheck: (data.ai_check as unknown as AiCheckReport | null) ?? ours.aiCheck }
  }
  return { ...ours, stored: false }
}

/**
 * After a change to a client's inputs (a statement read, a document removed, a staff choice): bring
 * the stored result up to date now, so it never waits for a page to open. Never throws: a failure is
 * logged, and the next read works it out again.
 */
export async function refreshKeyFigures(supabase: ServerClient, clientId: string, why: string): Promise<void> {
  try {
    // The independent AI check runs here (after a change), never on a page load.
    const snapshot = await keyFiguresFor(supabase, clientId, undefined, { aiCheck: true })
    if (snapshot.reason !== 'stored') console.info(`[key-figures] ${why}: ${snapshot.reason}${snapshot.stored ? '' : ' (not stored)'}`)
  } catch (err) {
    console.error(`[key-figures] could not refresh after ${why}:`, err instanceof Error ? err.message : err)
  }
}

/** What staff chose for one meaning, as the viewer needs it ("Remove" and "Add" send the whole list). */
export interface FigureChoice {
  rowKeys: string[]
  notPrinted: boolean
  /** Chosen by the rules or the AI, not by staff. */
  auto: boolean
}

/** The figures a choice changed, as the save routes answer: shown at once, before the page reloads. */
export interface ChangedFigures {
  periods: KeyFigures['periods']
  figures: Partial<Record<Meaning, KeyFigure>>
  choices: Partial<Record<Meaning, FigureChoice>>
  /** The possible lines now (the key figure's and the prediction's, once each), for the figures touched. */
  possible: Partial<Record<Meaning, PossibleLine[]>>
  /** With a loan side touched: the prediction's director loan (Debit less Credit, with its lines) as it is now, so the prediction page shows the new net figure at once. */
  directorLoan?: DirectorLoanInput
}

const LOAN_SIDES: Meaning[] = ['loan_receivable', 'loan_payable']

/** The figures a choice touched, and what is chosen for them now. Pure. */
export function changedFigures(inputs: KeyFigureInputs, result: KeyFigures, meanings: Meaning[]): ChangedFigures {
  const touched = [...new Set(meanings.flatMap((m) => (LOAN_SIDES.includes(m) ? LOAN_SIDES : [m])))]
  const figures: ChangedFigures['figures'] = {}
  const choices: ChangedFigures['choices'] = {}
  for (const m of touched) {
    const figure = result.figures[m]
    if (figure) figures[m] = figure
    const entries = inputs.effective.mapping.filter((e) => e.meaning === m)
    choices[m] = { rowKeys: entries.filter((e) => !e.nonePrinted && e.rowKey).map((e) => e.rowKey), notPrinted: entries.some((e) => e.nonePrinted), auto: entries.length > 0 && entries.every((e) => !!e.autoRule) }
  }
  const offered = possibleFrom(result)
  const possible: ChangedFigures['possible'] = {}
  for (const m of touched) possible[m] = offered[m] ?? []
  return { periods: result.periods, figures, choices, possible, ...(touched.some((m) => LOAN_SIDES.includes(m)) ? { directorLoan: result.detail.directorLoan } : {}) }
}

/**
 * After a staff choice: work the key figures out NOW and store them (no AI check: that follows in
 * `after()`, never on the way to the answer), and return the figures the choice touched, so the
 * viewer shows the new numbers without waiting for a reload. The two loan sides are one reading, so
 * either answers for both. Never throws: null means the figures could not be worked out now (the
 * page reload works them out).
 */
export async function recomputeAfterChoice(supabase: ServerClient, clientId: string, meanings: Meaning[], loaded?: LoadedComparison): Promise<ChangedFigures | null> {
  try {
    const inputs = await loadKeyFigureInputs(supabase, clientId, { loaded })
    const { result } = await keyFiguresFor(supabase, clientId, inputs)
    return changedFigures(inputs, result, meanings)
  } catch (err) {
    console.error('[key-figures] could not work the figures out after a choice:', err instanceof Error ? err.message : err)
    return null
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
