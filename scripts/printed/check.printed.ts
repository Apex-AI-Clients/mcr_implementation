import { it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { readPrintedStatements } from '@/lib/printed/readPdf'
import { verifyStatements } from '@/lib/printed/verify'
import { buildPrintedComparison, type ComparisonDocument, type PrintedComparison } from '@/lib/printed/compare'
import type { PrintedRead } from '@/lib/printed/types'
import { autoMapping } from '@/lib/printed/autoMapping'
import { suggestMapping } from '@/lib/printed/dictionary'
import { headlineRows } from '@/lib/printed/headline'
import type { Meaning } from '@/lib/printed/meanings'
import { resolveKeyFigures } from '@/lib/keyFigures/engine'
import { checkInvariants } from '@/lib/keyFigures/invariants'
import { comparisonProof } from '@/lib/printed/proof'
import { PDF_DIR, PRINTED_DIR, readExpected, readManifest, type ExpectedDocument } from './regression'

/**
 * `npm run printed:check` — reads every regression PDF with the current
 * reader and compares it with <alias>/<documentId>.expected.json, row by row:
 * statement, title, columns and periods, then every row's page, section path,
 * label, style and amounts. Every printed total must verify (or be one of
 * the PDF's own errors listed in the expected file). Local only: the PDFs and
 * expected files live in /verified-figures/ (gitignored).
 *
 * A failure names the page and the printed line, so a new layout is one
 * small reader change plus its expected file. A PDF with no expected file
 * gets a <documentId>.draft.json to check by hand. PRINTED_ALIAS=client-f
 * checks one client.
 */

const MAX_DIFFS = 12
const fmt = (v: unknown) => JSON.stringify(v)

function compare(read: PrintedRead, expected: ExpectedDocument): string[] {
  const diffs: string[] = []
  const add = (d: string) => diffs.length < MAX_DIFFS && diffs.push(d)
  for (const issue of read.issues) add(`reader: ${issue.message}${issue.text ? ` — line: "${issue.text}"` : ''}`)
  if (read.statements.length !== expected.statements.length) {
    add(`statements: read ${read.statements.map((s) => `${s.title} p${s.pages.join(',')}`).join(' | ')}; expected ${expected.statements.map((s) => `${s.title} p${s.pages.join(',')}`).join(' | ')}`)
  }
  expected.statements.forEach((exp, si) => {
    const got = read.statements[si]
    if (!got) return
    const where = `${exp.title} (p${exp.pages.join(',')})`
    if (got.kind !== exp.kind || got.title !== exp.title || fmt(got.pages) !== fmt(exp.pages)) add(`${where}: read as ${got.kind} "${got.title}" p${got.pages.join(',')}`)
    exp.columns.forEach((col, ci) => {
      const g = got.columns[ci]
      const pick = (c: typeof col | undefined) => c && { header: c.header, periodStart: c.periodStart, periodEnd: c.periodEnd, kind: c.kind, financialYear: c.financialYear }
      if (fmt(pick(g)) !== fmt(pick(col))) add(`${where}: column ${ci + 1} read ${fmt(pick(g))}, expected ${fmt(pick(col))}`)
    })
    const n = Math.max(exp.rows.length, got.rows.length)
    for (let r = 0; r < n; r++) {
      const e = exp.rows[r]
      const g = got.rows[r]
      if (!e) { add(`${where}: extra row read on p${g.page}: "${g.text}"`); break }
      if (!g) { add(`${where}: row not read on p${e.page}: "${e.label}" ${fmt(e.amounts)}`); break }
      const same = g.page === e.page && fmt(g.path) === fmt(e.path) && g.label === e.label && g.style === e.style && fmt(g.amounts) === fmt(e.amounts)
      if (!same) {
        add(`${where} p${g.page} row ${r + 1}: printed line "${g.text}"\n      read     ${g.style} ${fmt(g.path)} "${g.label}" ${fmt(g.amounts)}\n      expected ${e.style} ${fmt(e.path)} "${e.label}" ${fmt(e.amounts)}`)
        // One misread line shifts the rest: report the first of a run only.
        if (g.label !== e.label) break
      }
    }
  })
  const failures = verifyStatements(read.statements).filter((c) => c.status === 'mismatch' || c.status === 'wrong_column')
  const known = new Set(expected.pdfErrors)
  for (const f of failures) {
    const st = read.statements[f.statement]
    const id = `${st.title}|${f.label}|${st.columns[f.column].header}`
    if (!known.has(id)) add(`total does not verify: ${st.title} p${st.pages.join(',')}: ${f.message}\n      terms: ${f.terms.join(' + ')}`)
  }
  return diffs
}

it('reads every regression PDF exactly as printed', async () => {
  const only = process.env.PRINTED_ALIAS?.trim()
  const lines: string[] = []
  let failed = 0
  for (const [alias, entry] of Object.entries(readManifest())) {
    if (only && alias !== only) continue
    lines.push(`── ${alias} ──`)
    for (const doc of entry.documents) {
      const expected = readExpected(alias, doc.documentId)
      const bytes = new Uint8Array(readFileSync(path.join(PDF_DIR, alias, doc.file)))
      const started = performance.now()
      const read = await readPrintedStatements(bytes)
      const ms = Math.round(performance.now() - started)
      const checks = verifyStatements(read.statements)
      const rows = read.statements.reduce((n, s) => n + s.rows.length, 0)
      const periods = read.statements.map((s) => s.columns.map((c) => (c.kind === 'annual' ? `FY${c.financialYear}` : `CP→${c.periodEnd}`)).join('/')).join(' ')
      const summary = `${doc.documentId.slice(0, 8)}  ${ms}ms  ${read.pageCount}pp  ${rows} rows  ${checks.length} totals (${checks.filter((c) => c.status === 'rounding').length} to rounding)  ${periods}`
      if (!expected) {
        // A starting point only: check every row against the PDF, then save it as .expected.json.
        const draft: ExpectedDocument = {
          documentId: doc.documentId,
          status: 'unverified',
          checkedBy: 'Not checked: drafted from the reader. Check every row against the PDF before saving as .expected.json.',
          statements: read.statements.map((s) => ({ ...s, rows: s.rows.map(({ page, path: p, label, style, amounts }) => ({ page, path: p, label, style, amounts })) })),
          pdfErrors: [],
        }
        writeFileSync(path.join(PRINTED_DIR, alias, `${doc.documentId}.draft.json`), JSON.stringify(draft, null, 1))
        lines.push(`  NO EXPECTED FILE (draft written)  ${summary}`)
        for (const issue of read.issues) lines.push(`    reader: ${issue.message}${issue.text ? ` — line: "${issue.text}"` : ''}`)
        failed++
        continue
      }
      const diffs = compare(read, expected)
      lines.push(`  ${diffs.length ? 'FAIL' : 'pass'} (${expected.status})  ${summary}`)
      for (const d of diffs) lines.push(`    ${d}`)
      if (diffs.length) failed++
    }
  }
  // Straight to stdout: vitest shows console output only for failing tests.
  process.stdout.write(`${lines.join('\n')}\n`)
  if (failed) throw new Error(`${failed} document(s) differ from their expected as-printed rows`)
})

/**
 * Every figure each report prints for a year shown in the comparison is in
 * that year's column: as the figure, or as a "restated" note when the year's
 * own report prints another. Returns what is missing, with page and line.
 */
function comparisonGaps(docs: ComparisonDocument[], comparison: PrintedComparison): string[] {
  const gaps: string[] = []
  for (const doc of docs) {
    for (const st of doc.read?.statements ?? []) {
      st.columns.forEach((col, ci) => {
        const ci2 = comparison.columns.findIndex((c) => (col.kind === 'annual' ? c.kind === 'annual' && c.financialYear === col.financialYear : c.kind === 'current_period' && c.periodEnd === col.periodEnd))
        if (ci2 < 0) return
        const table = comparison.tables.find((t) => t.kind === st.kind)
        for (const row of st.rows) {
          const v = row.amounts[ci]
          if (row.style === 'heading' || v === null) continue
          const shown = table?.rows.some((r) => {
            const cell = r.cells[ci2]
            // The column's own source: this exact printed line.
            if (cell.source?.documentId === doc.documentId) return cell.value === v && cell.source.page === row.page && cell.source.text === row.text
            // Another report printing the same year: the same figure on the same line, or a "restated" note.
            const sameLine = r.label === row.label && r.path.join('>') === row.path.join('>')
            return (sameLine && cell.value === v) || cell.restated.some((rs) => rs.value === v && rs.source.documentId === doc.documentId && rs.source.page === row.page && rs.source.text === row.text)
          })
          if (!shown) gaps.push(`${col.header} p${row.page}: "${row.text}" is not in the comparison`)
        }
      })
    }
  }
  return gaps
}

it('shows every printed figure in the comparison, years in order', async () => {
  const only = process.env.PRINTED_ALIAS?.trim()
  const lines: string[] = []
  let failed = 0
  for (const [alias, entry] of Object.entries(readManifest())) {
    if (only && alias !== only) continue
    const docs: ComparisonDocument[] = []
    for (const doc of entry.documents) {
      const read = await readPrintedStatements(new Uint8Array(readFileSync(path.join(PDF_DIR, alias, doc.file))))
      docs.push({ documentId: doc.documentId, filename: doc.documentId.slice(0, 8), uploadedAt: '', read })
    }
    const started = performance.now()
    const comparison = buildPrintedComparison(docs)
    const ms = Math.round(performance.now() - started)
    // The default view, and with "Show earlier years from comparative columns".
    const gaps = [...comparisonGaps(docs, comparison), ...comparisonGaps(docs, buildPrintedComparison(docs, { comparativeYears: true })).map((g) => `(with earlier years) ${g}`)]
    const ends = comparison.columns.map((c) => c.periodEnd)
    const ordered = ends.every((e, i) => i === 0 || e > ends[i - 1])
    const restated = comparison.tables.flatMap((t) => t.rows.flatMap((r) => r.cells.filter((c) => c.restated.length))).length
    const unused = comparison.documents.filter((d) => !d.used).length
    lines.push(
      `  ${gaps.length || !ordered ? 'FAIL' : 'pass'}  ${alias}  ${ms}ms  ${comparison.columns.map((c) => c.key).join(' ')}  ${comparison.tables.map((t) => `${t.kind === 'profit_and_loss' ? 'P&L' : 'BS'} ${t.rows.length} rows`).join(', ')}  ${restated} restated  ${comparison.failures.length} totals failing  ${unused} files not used`,
    )
    if (!ordered) lines.push(`    columns not in date order: ${ends.join(', ')}`)
    for (const g of gaps.slice(0, MAX_DIFFS)) lines.push(`    ${g}`)
    for (const f of comparison.failures) lines.push(`    total: ${f.column} ${f.message}`)
    if (gaps.length || !ordered) failed++
  }
  process.stdout.write(['── comparison ──', ...lines, ''].join('\n'))
  if (failed) throw new Error(`${failed} client comparison(s) leave out printed figures or misorder years`)
})

/**
 * <alias>/answer-key.json (gitignored): figures staff gave as printed, per comparison column, checked
 * against the comparison built from the PDFs (no database): printed lines by statement and label,
 * headline figures (with their ⓘ note), and the badges each period must earn (proof.ts).
 */
interface AnswerKey {
  figures: { statement: string; label: string; values: Record<string, number | null> }[]
  headline?: { key: string; values: Record<string, number>; note?: string }[]
  badges?: Record<string, string[]>
  names?: { directors?: string[]; parties?: string[] }
  /** Headline cells that must show "—" (no figure), by headline key. */
  blank?: Partial<Record<string, string[]>>
  /** Lines staff chose, by meaning and printed label (all rows with that label), as the client's page has them. */
  staff?: Partial<Record<string, string[]>>
  /** The prediction's inputs from the latest balance sheet (the key-figures engine): a number, or null for "not identified". */
  prediction?: Partial<Record<'directorLoanReceivable' | 'directorLoanPayable' | 'atoDebt', number | null>>
  /** Possible lines ("use it?") per key figure, by printed label: offered, never counted. */
  possible?: Partial<Record<string, string[]>>
  /** The possible lines offered beside the prediction's director loan input (the latest balance sheet), by label. */
  predictionPossible?: string[]
}

it('matches every client answer key', async () => {
  const only = process.env.PRINTED_ALIAS?.trim()
  const lines: string[] = []
  let failed = 0
  for (const [alias, entry] of Object.entries(readManifest())) {
    if (only && alias !== only) continue
    const file = path.join(PRINTED_DIR, alias, 'answer-key.json')
    if (!existsSync(file)) continue
    const key = JSON.parse(readFileSync(file, 'utf8')) as AnswerKey
    const docs: ComparisonDocument[] = []
    for (const doc of entry.documents) {
      docs.push({ documentId: doc.documentId, filename: doc.documentId, uploadedAt: '', read: await readPrintedStatements(new Uint8Array(readFileSync(path.join(PDF_DIR, alias, doc.file)))) })
    }
    const comparison = buildPrintedComparison(docs)
    const misses: string[] = []
    let checked = 0
    const at = (column: string) => comparison.columns.findIndex((c) => c.key === column)
    for (const f of key.figures) {
      const row = comparison.tables.find((t) => t.kind === f.statement)?.rows.find((r) => r.label.trim() === f.label && r.style !== 'heading')
      for (const [column, want] of Object.entries(f.values)) {
        checked++
        const i = at(column)
        const got = row && i >= 0 ? row.cells[i].value : undefined
        if (i < 0) misses.push(`${column}: not a column (${comparison.columns.map((c) => c.key).join(' ')})`)
        else if (typeof want === 'number' ? typeof got !== 'number' || Math.abs(got - want) > 0.005 : got !== null) misses.push(`${column} "${f.label}": ${fmt(got)}, answer key ${fmt(want)}`)
      }
    }
    if (key.headline?.length || key.prediction || key.possible) {
      const names = key.names ?? {}
      const bs = comparison.tables.flatMap((t) => t.rows)
      const staff = Object.entries(key.staff ?? {}).flatMap(([meaning, labels]) =>
        bs
          .filter((r) => r.style !== 'heading' && (labels ?? []).includes(r.label.trim()))
          .map((r) => ({ meaning: meaning as Meaning, rowKey: r.key, label: r.label, nonePrinted: false, confirmedBy: 'staff', confirmedAt: '2026-11-28T00:00:00Z' })),
      )
      const auto = autoMapping(comparison, staff, names)
      const mapping = [...staff, ...auto.entries]
      // Today's comparison page (headline.ts) AND the key-figures engine: both must give the answer key.
      const rows = headlineRows(comparison, mapping, suggestMapping(comparison, names, { unknownPersons: false }), { status: 'none', cells: [] })
      const engine = resolveKeyFigures({ comparison, mapping, possible: auto.possible, names })
      // The consistency checks (keyFigures/invariants.ts): every one must pass on an answer-key client.
      for (const f of checkInvariants(engine, comparison).failures) {
        checked++
        misses.push(`check ${f.check}${f.period ? ` ${f.period}` : ''}: ${f.detail}`)
      }
      for (const h of key.headline ?? []) {
        const row = rows.find((r) => r.key === h.key)
        for (const [column, want] of Object.entries(h.values)) {
          checked++
          const cell = row?.cells[at(column)]
          if (cell?.kind !== 'value' || Math.abs(cell.value - want) > 0.005) misses.push(`${column} headline ${h.key}: ${cell?.kind === 'value' ? cell.value : cell?.kind}, answer key ${want}`)
          else if (h.note && cell.note !== h.note) misses.push(`${column} headline ${h.key}: note ${fmt(cell.note)}, answer key ${fmt(h.note)}`)
          checked++
          const e = engine.figures[h.key as Meaning]?.cells[column]
          if (typeof e?.value !== 'number' || Math.abs(e.value - want) > 0.005) misses.push(`${column} engine ${h.key}: ${e?.value ?? e?.status}, answer key ${want}`)
        }
      }
      for (const [hkey, columns] of Object.entries(key.blank ?? {})) {
        const row = rows.find((r) => r.key === hkey)
        for (const column of columns ?? []) {
          checked++
          const cell = row?.cells[at(column)]
          if (cell?.kind !== 'blank') misses.push(`${column} headline ${hkey}: ${cell?.kind === 'value' ? cell.value : cell?.kind}, answer key "—"`)
          checked++
          const e = engine.figures[hkey as Meaning]?.cells[column]
          if (e?.value !== null) misses.push(`${column} engine ${hkey}: ${e?.value}, answer key "—"`)
        }
      }
      for (const [input, want] of Object.entries(key.prediction ?? {})) {
        checked++
        const got = engine.prediction[input as keyof typeof engine.prediction]
        const value = typeof got === 'object' && got && 'value' in got ? got.value : undefined
        if (want === null ? value !== null : typeof value !== 'number' || Math.abs(value - want) > 0.005) {
          misses.push(`prediction ${input}: ${value ?? (typeof got === 'object' && got && 'message' in got ? got.message : 'none')}, answer key ${want}`)
        }
      }
      if (key.predictionPossible) {
        checked++
        const got = [...new Set(engine.prediction.directorLoanReceivable.possible.map((p) => p.label))].sort()
        if (fmt(got) !== fmt([...key.predictionPossible].sort())) misses.push(`prediction possible lines: ${fmt(got)}, answer key ${fmt(key.predictionPossible)}`)
      }
      for (const [meaning, labels] of Object.entries(key.possible ?? {})) {
        checked++
        // By label, once each: a label printed in several layouts is one line to staff.
        const got = [...new Set((engine.figures[meaning as Meaning]?.possible ?? []).map((p) => p.label))].sort()
        if (fmt(got) !== fmt([...(labels ?? [])].sort())) misses.push(`possible ${meaning}: ${fmt(got)}, answer key ${fmt(labels)}`)
      }
    }
    const proofs = comparisonProof(comparison)
    for (const [badge, columns] of Object.entries(key.badges ?? {})) {
      for (const column of columns) {
        checked++
        if (!proofs[at(column)]?.badges.includes(badge)) misses.push(`${column}: no "${badge}" (${proofs[at(column)]?.notes.join(' ') ?? 'no column'})`)
      }
    }
    lines.push(`  ${misses.length ? 'FAIL' : 'pass'}  ${alias}  ${checked} answer-key figures and badges`)
    for (const m of misses.slice(0, MAX_DIFFS)) lines.push(`    ${m}`)
    if (misses.length) failed++
  }
  process.stdout.write(['── answer keys ──', ...lines, ''].join('\n'))
  if (failed) throw new Error(`${failed} client(s) differ from their answer keys`)
})
