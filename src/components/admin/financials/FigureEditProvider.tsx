'use client'

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { SourceEditorContext, type EditOutcome, type FigureEditState, type OpenViewer, type SourceEditor } from '@/components/ui/SourceEditor'
import { SourceViewer } from '@/components/ui/SourceViewer'
import type { PrintedComparison } from '@/lib/printed/compare'
import { formatPrinted } from '@/lib/printed/csv'
import { MEANING, type Meaning } from '@/lib/printed/meanings'
import type { MappingEntry } from '@/lib/printed/mapping'
import type { MappingSelection } from '@/lib/printed/mappingStore'
import type { PossibleLine } from '@/lib/printed/autoMapping'
import type { HeadlineRow } from '@/lib/printed/headline'
import { comparisonDocuments, printedCandidates, rowKeyOfSource, type AmountSource, type SourceEdit } from '@/lib/sources'
import { figureSourceFrom, headlineLabel, lineKeysOf, valueAt } from '@/lib/keyFigures/figureSource'
import type { ChangedFigures, FigureChoice } from '@/lib/keyFigures/store'
import type { DirectorLoanInput } from '@/lib/sbr/directorLoan'

/**
 * Lets the source viewers on the headline figures fix a key figure: remove a printed line, add one
 * (from the PDF or a possible line), say a possible line is not a loan account. Each change is saved
 * for every year, the server works the figures out before it answers, and the answer rebuilds the
 * figure's source for the viewer; the page then reloads so the cards and the table match.
 *
 * The viewer of an editable figure is held HERE, not by the ⓘ that opened it: a reload can turn a cell into
 * a "—" (the last line removed) and unmount its ⓘ, and the pop-up must stay until staff close it.
 */

const LOAN_SIDES: Meaning[] = ['loan_receivable', 'loan_payable']
const isLoan = (m: Meaning) => LOAN_SIDES.includes(m)

interface Props {
  clientId: string
  comparison: PrintedComparison
  rows: HeadlineRow[]
  /** The choices as they stand (staff, rules, AI). */
  mapping: MappingEntry[]
  /** Possible lines per figure (not the ones staff turned down). */
  possible: Partial<Record<Meaning, PossibleLine[]>>
  /** "Confirm key figures", for a figure with no line. */
  confirmUrl: string
  /**
   * The SBR prediction's director loan is NET (Debit less Credit): its viewer lists the lines of BOTH loan sides
   * (each with a "−") and, after a change, shows what this builds from the director loan the server answers with,
   * instead of the Debit figure alone. Without it (the financials page) the two sides stay separate figures.
   */
  netLoan?: (loan: DirectorLoanInput) => { source: AmountSource; amount: string }
  children: ReactNode
}

interface Answered {
  figures: ChangedFigures['figures']
  choices: ChangedFigures['choices']
  possible: ChangedFigures['possible']
}

const NOTHING: Answered = { figures: {}, choices: {}, possible: {} }
const answer = (m: Meaning, a: NonNullable<MappingSelection[Meaning]>): MappingSelection => ({ [m]: a }) as MappingSelection

export function FigureEditProvider({ clientId, comparison, rows, mapping, possible, confirmUrl, netLoan, children }: Props) {
  const router = useRouter()
  // The server's latest answer; dropped once the page reloads with the same facts.
  const [answered, setAnswered] = useState<Answered>(NOTHING)
  // The one open viewer: what was asked for, and whether it is open (it stays mounted while it fades out).
  const [viewer, setViewer] = useState<{ id: number; request: OpenViewer } | null>(null)
  const [viewerOpen, setViewerOpen] = useState(false)
  const requested = useRef<OpenViewer | null>(null)
  const openViewer = useCallback((request: OpenViewer) => {
    requested.current = request
    setViewer((v) => ({ id: (v?.id ?? 0) + 1, request }))
    setViewerOpen(true)
  }, [])
  // Focus goes back to the ⓘ that opened it while it exists; else the same figure's ⓘ for that period; else the figure's card or row.
  const returnFocus = useCallback((): HTMLElement | null => {
    const request = requested.current
    if (!request) return null
    if (request.opener?.isConnected) return request.opener
    const at = request.source.edit
    if (!at) return null
    const same = document.querySelector<HTMLElement>(`[data-figure-source="${at.meaning}|${at.column}"]`)
    if (same) return same
    const holder = document.querySelector<HTMLElement>(`[data-card="${at.meaning}"], [data-row="${at.meaning}"]`)
    return holder?.querySelector<HTMLElement>('button, a[href]') ?? null
  }, [])

  const [props, setProps] = useState({ mapping, possible, rows })
  if (props.mapping !== mapping || props.possible !== possible || props.rows !== rows) {
    setProps({ mapping, possible, rows })
    setAnswered(NOTHING)
  }

  const editor = useMemo<SourceEditor>(() => {
    const rowByKey = new Map(comparison.tables.flatMap((t) => t.rows.map((r) => [r.key, r] as const)))
    const labelOf = (rowKey: string) => rowByKey.get(rowKey)?.label.trim() || mapping.find((e) => e.rowKey === rowKey)?.label || '(no label)'

    const choiceOf = (m: Meaning, now: Answered): FigureChoice => {
      const c = now.choices[m]
      if (c) return c
      const entries = mapping.filter((e) => e.meaning === m)
      return { rowKeys: entries.filter((e) => !e.nonePrinted && e.rowKey).map((e) => e.rowKey), notPrinted: entries.some((e) => e.nonePrinted), auto: entries.length > 0 && entries.every((e) => !!e.autoRule) }
    }

    /**
     * The row keys of the printed lines a figure is made of, in every year it is printed. `net`: a net loan
     * figure is made of the lines of both loan sides.
     */
    const linesOf = (m: Meaning, now: Answered, net = false): string[] => {
      const found = new Set<string>()
      for (const side of net && isLoan(m) ? LOAN_SIDES : [m]) {
        const answeredFigure = now.figures[side]
        const row = rows.find((r) => r.meaning === side)
        const cells = answeredFigure ? Object.values(answeredFigure.cells) : (row?.cells ?? []).flatMap((c) => (c.kind === 'value' ? [{ lines: c.lines }] : []))
        for (const k of lineKeysOf(comparison, cells)) found.add(k)
      }
      // The chosen lines count even when a year does not print them (not for the loan sides: which side they land on depends on the year).
      if (!isLoan(m)) for (const k of choiceOf(m, now).rowKeys) found.add(k)
      return [...found]
    }

    const stateFor = (m: Meaning, now: Answered): FigureEditState => {
      const lines = linesOf(m, now, !!netLoan)
      return {
        figure: headlineLabel(m),
        multiple: MEANING[m].multiple,
        lines: lines.map((rowKey) => ({ rowKey, label: labelOf(rowKey) })),
        // A line now in the figure is not "possible" any more.
        possible: (now.possible[m] ?? possible[m] ?? []).filter((p) => !lines.includes(p.rowKey)).map((p) => ({ rowKey: p.rowKey, label: p.label, amount: p.value, column: p.column, why: p.why })),
        canDismiss: isLoan(m),
      }
    }

    const fail = (message: string): never => {
      throw new Error(message)
    }

    async function send(edit: SourceEdit, url: string, init: RequestInit): Promise<EditOutcome> {
      const res = await fetch(url, { ...init, headers: { 'content-type': 'application/json' } })
      const body = (await res.json().catch(() => ({}))) as Partial<ChangedFigures> & { error?: string }
      if (!res.ok) return fail(body.error ?? 'Could not save the change')
      router.refresh()
      const figure = body.figures?.[edit.meaning]
      const index = comparison.columns.findIndex((c) => c.key === edit.column)
      const net = netLoan && isLoan(edit.meaning)
      if (!figure || !body.choices || index < 0 || (net && !body.directorLoan)) return fail('Saved. The new figure could not be worked out yet: reload the page to see it.')
      const now: Answered = { figures: { ...answered.figures, ...body.figures }, choices: { ...answered.choices, ...body.choices }, possible: { ...answered.possible, ...body.possible } }
      setAnswered(now)
      if (net && body.directorLoan) return { ...netLoan(body.directorLoan), state: stateFor(edit.meaning, now) }
      const value = valueAt(figure, edit.column)
      return { source: figureSourceFrom(figure, comparison, index, confirmUrl), amount: value === null ? '—' : formatPrinted(value), state: stateFor(edit.meaning, now) }
    }

    const put = (edit: SourceEdit, selection: MappingSelection) => send(edit, `/api/admin/clients/${clientId}/line-mapping`, { method: 'PUT', body: JSON.stringify({ selection }) })

    return {
      open: openViewer,
      state: (edit) => (rows.some((r) => r.meaning === edit.meaning) ? stateFor(edit.meaning, answered) : null),
      rowKeyOf: (source) => rowKeyOfSource(comparison.tables, source),
      candidates: (edit) => printedCandidates(comparison, MEANING[edit.meaning].statement),
      documents: () => comparisonDocuments(comparison),

      async remove(edit, rowKey) {
        const m = edit.meaning
        const valid = (target: Meaning) =>
          new Set(comparison.tables.filter((t) => t.kind === MEANING[target].statement).flatMap((t) => t.rows.filter((r) => r.style !== 'heading').map((r) => r.key)))
        const lines = linesOf(m, answered)
        // The last line too: the figure is then "not printed" (the owner, 30 Nov 2026).
        if (!isLoan(m)) {
          const ok = valid(m)
          const rest = lines.filter((k) => k !== rowKey && ok.has(k))
          return put(edit, answer(m, rest.length ? { rowKeys: rest } : { none: true }))
        }
        // A loan line sits on the side its section and sign say, whichever side it was chosen for: take it off the one that holds it.
        const holder = LOAN_SIDES.find((s) => choiceOf(s, answered).rowKeys.includes(rowKey)) ?? m
        const ok = valid(holder)
        const held = choiceOf(holder, answered).rowKeys.includes(rowKey) ? choiceOf(holder, answered).rowKeys : lines
        const rest = held.filter((k) => k !== rowKey && ok.has(k))
        return put(edit, answer(holder, rest.length ? { rowKeys: rest } : { none: true }))
      },

      async add(edit, rowKey) {
        const m = edit.meaning
        if (!MEANING[m].multiple) return put(edit, answer(m, { rowKeys: [rowKey] }))
        const valid = new Set(comparison.tables.filter((t) => t.kind === MEANING[m].statement).flatMap((t) => t.rows.filter((r) => r.style !== 'heading').map((r) => r.key)))
        if (isLoan(m)) {
          const other = LOAN_SIDES.find((s) => s !== m)!
          if (choiceOf(other, answered).rowKeys.filter((k) => valid.has(k)).includes(rowKey)) return fail(`“${labelOf(rowKey)}” is already one of the loan account lines.`)
        }
        // Ignore stale rowKeys from replaced/deleted statements so adding a valid Balance Sheet line never fails validation.
        const existing = choiceOf(m, answered).rowKeys.filter((k) => valid.has(k))
        return put(edit, answer(m, { rowKeys: [...new Set([...existing, rowKey])] }))
      },

      dismiss: (edit, rowKey) => send(edit, `/api/admin/clients/${clientId}/line-dismissals`, { method: 'POST', body: JSON.stringify({ meaning: edit.meaning, rowKey }) }),
    }
  }, [answered, clientId, comparison, confirmUrl, mapping, netLoan, possible, rows, router, openViewer])

  return (
    <SourceEditorContext.Provider value={editor}>
      {children}
      {viewer && (
        <SourceViewer
          key={viewer.id}
          source={viewer.request.source}
          label={viewer.request.label}
          open={viewerOpen}
          onClose={() => setViewerOpen(false)}
          returnFocus={returnFocus}
          renderCopy={viewer.request.renderCopy}
          renderLink={viewer.request.renderLink}
        />
      )}
    </SourceEditorContext.Provider>
  )
}
