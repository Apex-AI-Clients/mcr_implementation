import { it, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { out } from './figures'

/**
 * `npm run release:diff` — for every client: the key figures (every SBR key figure, every period) and
 * the prediction's inputs, as the code in this checkout works them out, saved to
 * verified-figures/release/<RELEASE_LABEL>.json (gitignored); with RELEASE_COMPARE=<label>, every
 * figure that differs from that earlier run, client by client. Run it on the deployed code (stash
 * your change, or check out main) and then on the change: any difference needs approval before deploy
 * (the user, 28 Nov 2026).
 *
 * READ-ONLY against the database in .env (production): every insert, upsert, update, delete, rpc and
 * storage write is blocked and counted. A key-figure rules or reader version this database has not
 * seen yet reads as released when the run starts, as the first page load after a deploy records it.
 * Statements the current reader has not read are read in memory (never stored). Client names never
 * leave this run: clients are c01…cNN by id order, as in the prediction proof.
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

type Shown = number | '—' | 'being prepared' | 'not printed' | 'possible line'
interface ClientFigures {
  periods: string[]
  figures: Record<string, Record<string, Shown>>
  prediction: Record<string, number | string>
  error?: string
}

const round = (v: number) => Math.round(v * 100) / 100

it('key figures and prediction inputs for every client, read-only', async () => {
  const label = process.env.RELEASE_LABEL?.trim()
  if (!label) throw new Error('Set RELEASE_LABEL (e.g. before / after)')
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env')
  readOnlyClient = readOnly(createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }))
  const sb = readOnlyClient as never

  const { loadPrintedComparison } = await import('@/lib/printed/store')
  const ms = await import('@/lib/printed/mappingStore')
  const { SBR_MEANINGS } = await import('@/lib/printed/meanings')
  const mapping = await import('@/lib/printed/mapping')
  const { headlineRows } = await import('@/lib/printed/headline')
  const { suggestMapping } = await import('@/lib/printed/dictionary')
  const { directorLoanInput } = await import('@/lib/sbr/directorLoan')
  // The engine exists only from Stage 1 (29 Nov 2026): before it, today's functions are "the code".
  const engine = await import('@/lib/keyFigures/engine').catch(() => null)

  const { data: clients, error } = await (readOnlyClient as SupabaseClient).from('clients').select('id').order('id')
  if (error) throw new Error(`Reading clients failed: ${error.code}`)
  const results: Record<string, ClientFigures> = {}
  for (const [i, { id }] of (clients ?? []).entries()) {
    const alias = `c${String(i + 1).padStart(2, '0')}`
    try {
      const loaded = await loadPrintedComparison(sb, id, { readMissing: true })
      const [stored, names, dismissed] = await Promise.all([ms.loadMapping(sb, id), ms.loadRelatedNames(sb, id), ms.loadDismissedLines(sb, id)])
      const { mapping: effective, possible } = await ms.applyAutoMapping(sb, id, loaded, stored, names)
      const c = loaded.comparison
      const periods = c.columns.map((col) => col.key)
      const figures: ClientFigures['figures'] = {}
      const prediction: ClientFigures['prediction'] = {}
      if (engine) {
        const kf = engine.resolveKeyFigures({ comparison: c, mapping: effective, possible, names, dismissed })
        for (const [m, f] of Object.entries(kf.figures)) {
          figures[m] = Object.fromEntries(
            Object.entries(f!.cells).map(([col, cell]) => [
              col,
              cell.value !== null ? round(cell.value) : cell.status === 'being_prepared' ? 'being prepared' : cell.status === 'not_printed' ? 'not printed' : '—',
            ]),
          )
        }
        for (const [k, v] of Object.entries(kf.prediction)) {
          if (k === 'balanceSheet') prediction[k] = (v as string | null) ?? '—'
          else {
            const input = v as { value: number | null; message: string | null }
            prediction[k] = input.value !== null ? round(input.value) : `not identified${input.message ? `: ${input.message}` : ''}`
          }
        }
      } else {
        // Today's code: the comparison page's headline rows, each other key figure as resolved, the prediction's inputs.
        const rows = headlineRows(c, effective, suggestMapping(c, names, { unknownPersons: false }), { status: 'none', cells: [] })
        for (const { key: m } of SBR_MEANINGS) {
          const row = rows.find((r) => r.key === m)
          if (row) {
            figures[m] = Object.fromEntries(row.cells.map((cell, ci) => [periods[ci], cell.kind === 'value' ? round(cell.value) : cell.kind === 'held' ? 'being prepared' : row.notPrinted ? 'not printed' : '—']))
            continue
          }
          const r = mapping.resolveMeaning(c, effective, m)
          figures[m] = Object.fromEntries(r.years.map((y, ci) => [periods[ci], r.status === 'none' ? 'not printed' : y.value !== null ? round(y.value) : '—']))
        }
        const f = mapping.predictionFinancials(c, effective, names, dismissed)
        const loan = directorLoanInput(f)
        prediction.balanceSheet = f.balanceSheet?.label ?? '—'
        prediction.directorLoanReceivable = loan.notIdentified ? `not identified: ${loan.notIdentified.message}` : round(loan.amount)
        const v = (x: { amount: number } | null) => (x ? round(x.amount) : 'not identified')
        prediction.directorLoanPayable = v(f.loanPayable)
        prediction.atoDebt = f.atoDebt ? round(f.atoDebt.amount) : `not identified${f.notIdentified.atoDebt ? `: ${f.notIdentified.atoDebt.message}` : ''}`
        prediction.creditCards = v(f.creditCards)
        prediction.cashLoans = v(f.cashLoans)
        prediction.bankOverdraft = v(f.bankOverdraft)
        prediction.tradeSuppliers = v(f.tradeSuppliers)
      }
      results[alias] = { periods, figures, prediction }
    } catch (err) {
      results[alias] = { periods: [], figures: {}, prediction: {}, error: err instanceof Error ? `${err.name}: ${err.message}` : 'unknown' }
    }
  }

  mkdirSync(path.join('verified-figures', 'release'), { recursive: true })
  const file = path.join('verified-figures', 'release', `${label}.json`)
  writeFileSync(file, JSON.stringify({ takenAt: RUN_STARTED, code: engine ? `engine ${engine.ENGINE_VERSION}` : 'before the engine', results }, null, 1) + '\n')
  out(`release diff "${label}" (${engine ? `engine ${engine.ENGINE_VERSION}` : 'before the engine'}): ${Object.keys(results).length} clients; writes blocked: ${blocked.count}; saved ${file}`)

  const against = process.env.RELEASE_COMPARE?.trim()
  if (!against) return
  const prevFile = path.join('verified-figures', 'release', `${against}.json`)
  if (!existsSync(prevFile)) throw new Error(`No earlier run ${prevFile}`)
  const prev = (JSON.parse(readFileSync(prevFile, 'utf8')) as { results: Record<string, ClientFigures> }).results
  let changed = 0
  for (const alias of Object.keys(results)) {
    const a = results[alias]
    const b = prev[alias]
    const lines: string[] = []
    if (!b) lines.push('  new client')
    else {
      if (a.error || b.error) {
        if (a.error !== b.error) lines.push(`  error: ${b.error ?? 'none'} → ${a.error ?? 'none'}`)
      }
      for (const m of new Set([...Object.keys(a.figures), ...Object.keys(b.figures)])) {
        for (const col of new Set([...a.periods, ...b.periods])) {
          const x = b.figures[m]?.[col]
          const y = a.figures[m]?.[col]
          if (JSON.stringify(x) !== JSON.stringify(y)) lines.push(`  ${m} ${col}: ${x ?? '(none)'} → ${y ?? '(none)'}`)
        }
      }
      for (const k of new Set([...Object.keys(a.prediction), ...Object.keys(b.prediction)])) {
        if (JSON.stringify(a.prediction[k]) !== JSON.stringify(b.prediction[k])) lines.push(`  prediction ${k}: ${b.prediction[k] ?? '(none)'} → ${a.prediction[k] ?? '(none)'}`)
      }
    }
    if (lines.length) {
      changed++
      out(`${alias} | CHANGED`)
      for (const l of lines) out(l)
    } else out(`${alias} | identical`)
  }
  out(changed === 0 ? `All ${Object.keys(results).length} clients identical.` : `${changed} client(s) changed: each change needs approval before deploy.`)
}, 1_800_000)
