import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * ONE key-figures engine (the user's root-cause plan, 28 Nov 2026, item 2): every page, export and
 * the prediction READ the engine's result (src/lib/keyFigures); none works a key figure out itself.
 * This test fails when a module outside the engine:
 *
 *   1. calls one of the engine's internal steps (resolving a meaning, the loan sides, the prediction's
 *      financials, the headline rows, the asset sections, the auto-selections…), or
 *   2. reads a printed statement cell by index (`.cells[i]`) without being one of the as-printed views
 *      named below: reading the statements, proving them, the scanned figures, the period sheets.
 *
 * A new consumer reads src/lib/keyFigures (store.ts, views.ts, engine.ts previewFigure). A new
 * as-printed view joins AS_PRINTED with the reason.
 */

const SRC = path.resolve(__dirname, '../../..')

/** The engine and the modules it is built from (moved under src/lib/keyFigures over time). */
const ENGINE = [
  'lib/keyFigures/',
  'lib/printed/mapping.ts',
  'lib/printed/dictionary.ts',
  'lib/printed/autoMapping.ts',
  'lib/printed/headline.ts',
  'lib/printed/mappingStore.ts',
  'lib/printed/keyFigureDecision.ts',
  'lib/sbr/directorLoan.ts',
]

/** Modules that read printed cells to show or prove them AS PRINTED, never to work out a key figure. */
const AS_PRINTED: Record<string, string> = {
  'lib/printed/compare.ts': 'builds the comparison from the printed statements',
  'lib/printed/crossChecks.ts': 'checks the printed totals against each other',
  'lib/printed/proof.ts': 'proves each year from its printed totals',
  'lib/printed/readStatements.ts': 'reads the PDF',
  'lib/printed/csv.ts': 'each period\'s printed lines, as printed, for the Excel sheets',
  'lib/proofBank/figures.ts': 'the test bank keeps every proven figure as printed',
  'lib/scan/choices.ts': 'a staff choice between two readings of one scanned figure',
  'lib/scan/readScanned.ts': 'reads a scanned page',
  'lib/dpn/parse.ts': 'director penalty notices (not statements)',
  'lib/ai/keyFigureCheck.ts': "sends each printed line's amounts to the independent AI check and checks Claude's contributions against them (never a figure shown)",
  'lib/cvl/entryMap.ts': 'the CVL forms\' own boxes (not statements)',
  'lib/sources.ts': 'the source viewer lists the printed lines under a printed total, as printed, and whether they add up; which row a printed line is, which PDFs the comparison reads and which lines a PDF page prints, to add a line from the PDF (never a figure shown)',
}

/** The engine's internal steps: called only inside the engine. */
const INTERNAL = [
  'resolveMeaning',
  'resolveAll',
  'loanSidesAt',
  'loanHistory',
  'groupPersons',
  'readLoanLine',
  'predictionFinancials',
  'directorLoanInput',
  'headlineRows',
  'assetSectionTotals',
  'applyAutoMapping',
  'withAutoMapping',
  'figureCells',
  'totalsPerYear',
]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : files(full)
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [full] : []
  })
}

/** The code without its comments (a comment may name a step; only code may call one). */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/')
const inEngine = (r: string) => ENGINE.some((e) => (e.endsWith('/') ? r.startsWith(e) : r === e))

describe('one key-figures engine', () => {
  const all = files(SRC).map((f) => ({ path: rel(f), text: code(readFileSync(f, 'utf8')) }))

  it('no module outside the engine calls its internal steps', () => {
    const offenders = all
      .filter((f) => !inEngine(f.path))
      .flatMap((f) => INTERNAL.filter((name) => new RegExp(`\\b${name}\\s*\\(`).test(f.text)).map((name) => `${f.path}: ${name}()`))
    expect(offenders).toEqual([])
  })

  it('no module outside the engine reads a printed cell by index, except the as-printed views', () => {
    const offenders = all.filter((f) => !inEngine(f.path) && !(f.path in AS_PRINTED) && /\.cells\[/.test(f.text)).map((f) => f.path)
    expect(offenders).toEqual([])
  })

  it('every page that shows a key figure reads the engine\'s result', () => {
    const readers = [
      'app/(app)/clients/[id]/financials-comparison/view.tsx',
      'app/(app)/clients/[id]/financials-comparison/mapping/view.tsx',
      'app/(app)/clients/[id]/outcome-prediction/page.tsx',
      'app/api/admin/clients/[id]/predict-outcome/route.ts',
      'lib/sbr/loadReadiness.ts',
      'lib/cvl/context.ts',
      'lib/cvl/directorRiskStore.ts',
    ]
    for (const r of readers) {
      const f = all.find((x) => x.path === r)
      expect(f, r).toBeTruthy()
      expect(/@\/lib\/keyFigures\/(store|views|engine)/.test(f!.text), r).toBe(true)
    }
  })
})
