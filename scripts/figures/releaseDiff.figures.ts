import { it, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { out } from './figures'

/**
 * `npm run release:diff` — for every client: every key figure × period and every prediction input, as
 * the code in this checkout works them out (the key-figures engine), saved to
 * verified-figures/release/<RELEASE_LABEL>.json (gitignored), and compared:
 *
 *   RELEASE_COMPARE=<label>  with an earlier run (stash your change, or check out main, run, then run
 *                            the change against it)
 *   RELEASE_COMPARE=stored   with the result each client has stored now (key_figure_snapshots,
 *                            migration 0068): what the deployed code shows today, against this code
 *
 * Any difference needs the user's approval before deploy (28 Nov 2026).
 *
 * ONE DATE for everything that depends on today ("days since last payment"): RELEASE_AS_OF=YYYY-MM-DD,
 * else the compared run's date, else today (Sydney). The run records it, so a pair of runs always
 * counts to the same day and a diff shows only changes in the code or the data.
 *
 * READ-ONLY against the database in .env (production): every insert, upsert, update, delete, rpc and
 * storage write is blocked and counted. A key-figure rules or reader version this database has not
 * seen yet reads as released when the run starts, as the first page load after a deploy records it.
 * Statements the current reader has not read are read in memory (never stored). Client names never
 * leave this run: clients are c01…cNN by id order, as in the prediction proof. Runs are matched by a
 * hash of the id, so a client added between two runs never shifts the others (30 Nov 2026).
 */

let readOnlyClient: SupabaseClient | null = null
vi.mock('@/lib/supabase/server', () => ({
  getSupabaseServerClient: () => readOnlyClient,
  getSupabaseAuthClient: async () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}))

const blocked = { count: 0 }
const WRITES = new Set(['insert', 'upsert', 'update', 'delete'])
const STORAGE_WRITES = new Set(['upload', 'update', 'remove', 'move', 'copy', 'createSignedUploadUrl', 'uploadToSignedUrl'])
const RUN_STARTED = new Date().toISOString()

function inert(): unknown {
  const result = { data: null, error: null, count: null }
  const proxy: unknown = new Proxy(() => proxy, { get: (_t, p) => (p === 'then' ? (r: (v: unknown) => void) => r(result) : () => proxy), apply: () => proxy })
  return proxy
}
function bind<T extends object>(target: T, block: Set<string>): T {
  return new Proxy(target, {
    get(t, p) {
      if (typeof p === 'string' && block.has(p)) return () => (blocked.count++, inert())
      const v = Reflect.get(t, p)
      return typeof v === 'function' ? v.bind(t) : v
    },
  })
}
/** reader_releases: a version with no row reads as first seen when the run started. */
function releases<T extends object>(builder: T): T {
  const wrap = (b: object): object =>
    new Proxy(b, {
      get(t, p) {
        const v = Reflect.get(t, p)
        if (p === 'then' && typeof v === 'function') {
          return (ok: (x: unknown) => unknown, fail?: (e: unknown) => unknown) =>
            (v as (a: unknown, b?: unknown) => Promise<unknown>).call(t, (r: { data?: unknown; error?: unknown }) => ok(!r.error && r.data === null ? { ...r, data: { first_seen_at: RUN_STARTED } } : r), fail)
        }
        if (typeof v !== 'function') return v
        return (...a: unknown[]) => {
          const o = (v as (...x: unknown[]) => unknown).apply(t, a)
          return o && typeof o === 'object' ? wrap(o) : o
        }
      },
    })
  return wrap(builder) as T
}
function readOnly(client: SupabaseClient): SupabaseClient {
  return new Proxy(client, {
    get(t, p) {
      if (p === 'from') return (table: string) => (table === 'reader_releases' ? releases(bind(t.from(table), WRITES)) : bind(t.from(table), WRITES))
      if (p === 'rpc') return () => (blocked.count++, inert())
      if (p === 'storage') return { from: (bucket: string) => bind(t.storage.from(bucket), STORAGE_WRITES) }
      const v = Reflect.get(t, p)
      return typeof v === 'function' ? v.bind(t) : v
    },
  })
}

interface ClientRun {
  /** A stable key per client (a hash of the id, never the id): runs are matched by it, not by position. */
  key?: string
  periods: string[]
  figures: Record<string, Record<string, number | string>>
  prediction: Record<string, number | string>
  /** The consistency checks that failed (keyFigures/invariants.ts): the figures they cover show "Being prepared". */
  checks?: string[]
  error?: string
}
interface RunFile {
  takenAt: string
  asOf?: string
  code: string
  results: Record<string, ClientRun>
}

it('key figures and prediction inputs for every client, read-only', async () => {
  const label = process.env.RELEASE_LABEL?.trim()
  if (!label) throw new Error('Set RELEASE_LABEL (e.g. before / after)')
  const against = process.env.RELEASE_COMPARE?.trim() || null
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env')
  readOnlyClient = readOnly(createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }))
  const sb = readOnlyClient as never

  const { ENGINE_VERSION } = await import('@/lib/keyFigures/engine')
  const store = await import('@/lib/keyFigures/store')
  const { summarise, diffSummaries } = await import('@/lib/keyFigures/summary')
  const { storedLateLodgements, unparsedDateRows } = await import('@/lib/analysis/config')
  const { loadIcaRows } = await import('@/lib/sbr/icaRows')
  const { daysSinceLastPayment } = await import('@/lib/sbr/creditorDebt')
  const { sydneyToday } = await import('@/lib/dpn/view')

  // The compared run, and the one date both count to.
  const prevFile = against && against !== 'stored' ? path.join('verified-figures', 'release', `${against}.json`) : null
  if (prevFile && !existsSync(prevFile)) throw new Error(`No earlier run ${prevFile}`)
  const prev = prevFile ? (JSON.parse(readFileSync(prevFile, 'utf8')) as RunFile) : null
  const asOf = process.env.RELEASE_AS_OF?.trim() || prev?.asOf || sydneyToday()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error(`RELEASE_AS_OF must be YYYY-MM-DD, not ${asOf}`)
  if (prev && !prev.asOf) out(`note: "${against}" was taken before runs recorded their date; its days since last payment were counted to ${prev.takenAt.slice(0, 10)}`)

  /** The prediction's ATO-account inputs, as the predict route reads them, counted to `asOf`. */
  const lodgementInputs = async (clientId: string): Promise<Record<string, number | string>> => {
    const { data: l } = await (readOnlyClient as SupabaseClient)
      .from('lodgement_analyses')
      .select('id, document_id, number_of_late_lodgements, cumulative_days_late, rows, unparsed_date_rows, ica_status')
      .eq('client_id', clientId)
      .order('analysed_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!l) return { lateLodgements: 'no activity statement', cumulativeDaysLate: 'no activity statement', daysSinceLastPayment: 'no activity statement' }
    if (Math.max(l.unparsed_date_rows ?? 0, unparsedDateRows(l.rows)) > 0) return { lateLodgements: 'dates unreadable', cumulativeDaysLate: 'dates unreadable', daysSinceLastPayment: 'dates unreadable' }
    const late = storedLateLodgements(l.rows, { numberOfLateLodgements: l.number_of_late_lodgements, cumulativeDaysLate: l.cumulative_days_late })
    const ica = await loadIcaRows(readOnlyClient as never, l as never)
    return {
      lateLodgements: late.numberOfLateLodgements ?? 'none',
      cumulativeDaysLate: late.cumulativeDaysLate ?? 'none',
      daysSinceLastPayment: l.ica_status === 'verified' ? daysSinceLastPayment((ica.rows ?? l.rows) as never, asOf) : 'ATO account not verified',
    }
  }

  const { data: clients, error } = await (readOnlyClient as SupabaseClient).from('clients').select('id').order('id')
  if (error) throw new Error(`Reading clients failed: ${error.code}`)
  const results: Record<string, ClientRun> = {}
  const stored: Record<string, ClientRun | null> = {}
  for (const [i, { id }] of (clients ?? []).entries()) {
    const alias = `c${String(i + 1).padStart(2, '0')}`
    const key = createHash('sha256').update(id).digest('hex').slice(0, 12)
    try {
      const inputs = await store.loadKeyFigureInputs(sb, id)
      const checked = store.checkedKeyFigures(inputs)
      const s = summarise(checked.result)
      results[alias] = { key, ...s, prediction: { ...s.prediction, ...(await lodgementInputs(id)) }, checks: checked.invariants.failures.map((f) => `${f.check}${f.period ? ` ${f.period}` : ''}: ${f.detail}`) }
      if (against === 'stored') {
        const snap = await store.storedKeyFigures(sb, id)
        stored[alias] = snap ? summarise(snap.result) : null
      }
    } catch (err) {
      results[alias] = { key, periods: [], figures: {}, prediction: {}, error: err instanceof Error ? `${err.name}: ${err.message}` : 'unknown' }
    }
  }

  mkdirSync(path.join('verified-figures', 'release'), { recursive: true })
  const file = path.join('verified-figures', 'release', `${label}.json`)
  const run: RunFile = { takenAt: RUN_STARTED, asOf, code: `engine ${ENGINE_VERSION}`, results }
  writeFileSync(file, JSON.stringify(run, null, 1) + '\n')
  out(`release diff "${label}" (engine ${ENGINE_VERSION}, counted to ${asOf}): ${Object.keys(results).length} clients; writes blocked: ${blocked.count}; saved ${file}`)
  // Every failed consistency check, whatever is compared: each holds figures ("Being prepared") and needs a look.
  const failedChecks = Object.entries(results).flatMap(([alias, r]) => (r.checks ?? []).map((c) => `${alias} | check failed: ${c}`))
  for (const l of failedChecks) out(l)
  out(failedChecks.length ? `${failedChecks.length} consistency check(s) failed.` : 'Every consistency check passed for every client.')
  if (!against) return

  // Match the earlier run by client key; an older run without keys is matched by position.
  const prevByKey = new Map(Object.entries(prev?.results ?? {}).filter(([, r]) => r.key).map(([alias, r]) => [r.key!, { alias, r }]))
  const earlier = (alias: string) => {
    const k = results[alias].key
    if (prevByKey.size) return k ? (prevByKey.get(k)?.r ?? null) : null
    return prev!.results[alias] ?? null
  }
  let changed = 0
  let notStored = 0
  for (const alias of Object.keys(results)) {
    const a = results[alias]
    const b = against === 'stored' ? stored[alias] : earlier(alias)
    // Nothing stored to compare with (migration 0068 not applied, or the client not opened since): not a change.
    if (!b && against === 'stored') {
      notStored++
      out(`${alias} | no stored result yet (stored when its statements are next read or a choice is made)`)
      continue
    }
    let lines: string[]
    if (!b) lines = ['new client']
    else if (a.error || b.error) lines = a.error === b.error ? [] : [`error: ${b.error ?? 'none'} → ${a.error ?? 'none'}`]
    else {
      // A stored result holds the statements' figures only: the ATO-account inputs are compared run to run.
      const after = against === 'stored' ? { ...a, prediction: Object.fromEntries(Object.entries(a.prediction).filter(([k]) => k in b.prediction)) } : a
      lines = diffSummaries(b, after)
    }
    if (lines.length) {
      changed++
      out(`${alias} | CHANGED`)
      for (const l of lines) out(`  ${l}`)
    } else out(`${alias} | identical`)
  }
  const compared = Object.keys(results).length - notStored
  if (notStored) out(`${notStored} client(s) have no stored result to compare with.`)
  out(changed === 0 ? `All ${compared} compared clients identical.` : `${changed} client(s) changed: each change needs approval before deploy.`)
}, 1_800_000)
