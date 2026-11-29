'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, CheckCircle2, Pencil, Wand2 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { describeLine } from '@/lib/printed/picker'
import { MEANING, type Meaning } from '@/lib/printed/meanings'
import type { ComparisonRow, PrintedComparison } from '@/lib/printed/compare'
import type { MappingEntry } from '@/lib/printed/mapping'
import type { MappingSelection } from '@/lib/printed/mappingStore'
import type { PossibleLine } from '@/lib/printed/autoMapping'
import { formatPrinted } from '@/lib/printed/csv'
import { isBeneficiaryAccount, isDiv7A } from '@/lib/printed/dictionary'
import { KeyFigurePicker } from './KeyFigurePicker'
import { YearValues, rowValues } from './YearValues'
import { NotCountedLines } from './NotCountedLines'
import { previewFigure } from '@/lib/keyFigures/engine'
import { dateText } from '@/lib/dates'

export const shortDate = (iso: string) => dateText(iso)

/** Saves one or more meanings (mappingStore.ts), then reloads the page's data. */
export function useConfirmKeyFigures(clientId: string) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function confirm(selection: MappingSelection): Promise<boolean> {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/clients/${clientId}/line-mapping`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ selection }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'Failed to save')
      router.refresh()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save')
      return false
    } finally {
      setSaving(false)
    }
  }
  return { confirm, saving, error }
}

export type KeyFigureStatus = 'confirmed' | 'suggested' | 'not_found'

export function keyFigureStatus(entries: MappingEntry[], suggestion: string[]): KeyFigureStatus {
  return entries.length ? 'confirmed' : suggestion.length ? 'suggested' : 'not_found'
}

/** Auto-selected (autoMapping.ts), not chosen by staff: counts as confirmed, labelled "Auto-selected". */
export const isAutoSelected = (entries: MappingEntry[]) => entries.length > 0 && entries.every((e) => !!e.autoRule)
/** Chosen by the AI (an unclear line it counted, or its key-figure choice): "Chosen by AI — change". */
export const isAiChosen = (entries: MappingEntry[]) => entries.some((e) => (e.autoRule ?? '').startsWith('Chosen by AI'))

interface Props {
  clientId: string
  comparison: PrintedComparison
  meaning: Meaning
  /** What staff confirmed for this meaning (empty: nothing yet). */
  entries: MappingEntry[]
  /** The dictionary's suggestion, used until staff confirm. */
  suggestion: string[]
  /** The suggestion is Claude's, from the label only (labelSuggestions.ts), not the dictionary's. */
  aiSuggested?: boolean
  /** Printed lines that look like this figure and were not matched: "Possible line — Use it?" (autoMapping.ts). */
  possible?: PossibleLine[]
  /** Open with the picker showing (from a tile's "Suggested — check"). */
  choosing?: boolean
  onDone?: () => void
}

/**
 * One key figure: what it is, the printed line it is (or the lines adding up
 * to it), that line's figure for every year, and its status: Suggested until
 * staff say "Yes, that's right" or choose another; then Confirmed, by whom
 * and when, with "Change".
 */
export function KeyFigureCard({ clientId, comparison, meaning, entries, suggestion, aiSuggested = false, possible: allPossible = [], choosing = false, onDone }: Props) {
  // Lines listed as not counted are shown collapsed and neutral, never offered (the user, 29 Nov 2026).
  const possible = allPossible.filter((p) => !p.notCounted)
  const notCounted = allPossible.filter((p) => p.notCounted)
  const info = MEANING[meaning]
  const { confirm, saving, error } = useConfirmKeyFigures(clientId)
  const [picking, setPicking] = useState(choosing)
  const status = keyFigureStatus(entries, suggestion)
  const nonePrinted = entries.some((e) => e.nonePrinted)
  const keys = status === 'confirmed' ? entries.filter((e) => !e.nonePrinted).map((e) => e.rowKey) : suggestion
  const rows = comparison.tables.flatMap((t) => t.rows)
  const lines = keys.map((k) => rows.find((r) => r.key === k)).filter((r): r is ComparisonRow => !!r)
  const missing = keys.length - lines.length
  const confirmedBy = entries[0]
  const auto = isAutoSelected(entries)
  const rules = [...new Set(entries.map((e) => e.autoRule).filter((r): r is string => !!r))]

  async function save(answer: NonNullable<MappingSelection[Meaning]>) {
    if (await confirm({ [meaning]: answer })) {
      setPicking(false)
      onDone?.()
    }
  }

  return (
    <li className="rounded-lg border border-border/60 bg-card p-4" aria-label={info.label}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">{info.label}</h3>
            {info.prediction && <Badge variant="accent">Used in the SBR prediction</Badge>}
          </div>
          <p className="mt-0.5 text-xs text-foreground/60">{info.hint}</p>
        </div>
        {/* The status stays top-right, beside the title, however long the explanation. */}
        <div className="shrink-0">
          {status === 'confirmed' && auto ? (
            <Badge variant="accent">
              <Wand2 className="h-3 w-3" aria-hidden />
              {isAiChosen(entries) ? 'Chosen by AI' : 'Auto-selected'}
            </Badge>
          ) : status === 'confirmed' ? (
            <Badge variant="success">
              <CheckCircle2 className="h-3 w-3" aria-hidden />
              Confirmed by {confirmedBy.confirmedBy}, {shortDate(confirmedBy.confirmedAt)}
            </Badge>
          ) : status === 'suggested' ? (
            <Badge variant="muted">{aiSuggested ? 'Suggested by AI' : 'Suggested'}</Badge>
          ) : possible.length > 0 ? (
            <Badge variant="muted">A possible line, if you want it</Badge>
          ) : (
            <Badge variant="muted">No line</Badge>
          )}
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {nonePrinted ? (
          <p className="text-xs text-foreground/70">{auto ? 'Not printed.' : "The statements don't print this."}</p>
        ) : lines.length === 0 ? (
          <p className="text-xs text-foreground/60">No printed line was matched. Choose the line, or say the statements don&apos;t print it.</p>
        ) : (
          lines.map((row) => {
            const { label, where } = describeLine(row, meaning)
            return (
              <div key={row.key} className="rounded border border-border/40 px-3 py-2">
                <p className="text-xs">
                  <span className="font-medium text-foreground">“{label}”</span>
                  {isDiv7A(row.label) && (
                    <Badge variant="muted" className="ml-1.5 align-middle">
                      Div 7A
                    </Badge>
                  )}
                  {isBeneficiaryAccount(row.label) && (
                    <Badge variant="muted" className="ml-1.5 align-middle">
                      Beneficiary accounts — unpaid distributions
                    </Badge>
                  )}
                  <span className="text-foreground/50"> — {where}</span>
                </p>
                <YearValues columns={comparison.columns} values={rowValues(row)} className="mt-1" />
              </div>
            )
          })
        )}
        {lines.length > 1 && (
          <div className="px-3">
            <p className="text-[11px] font-medium text-foreground/70">Added up</p>
            {/* The figure itself, from the key-figures engine (one account per person, sides by section and sign). */}
            <YearValues columns={comparison.columns} values={previewFigure(comparison, [], meaning, lines.map((l) => l.key))} />
          </div>
        )}
        {missing > 0 && <p className="text-xs text-foreground/60">A chosen line is no longer printed; the figure uses the lines that are.</p>}
        {[...new Set(entries.map((e) => e.updatedNote).filter((n): n is string => !!n))].map((note) => (
          <p key={note} className="text-[11px] text-foreground/60">
            {note}
          </p>
        ))}
        {auto && rules.length > 0 && (
          <p className="text-[11px] text-foreground/55">
            {isAiChosen(entries) ? 'Chosen by AI' : 'Auto-selected'}: {rules.join(' ')} Counts as confirmed; change it if it is wrong.
          </p>
        )}
        {possible.map((p) => (
          <div key={p.rowKey} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/50 px-3 py-2 text-xs">
            <p className="min-w-0">
              <span className="font-medium text-foreground/70">Possible line:</span>{' '}
              <span className="font-medium text-foreground">“{p.label}”</span>
              {p.value !== null && (
                <span className="tabular-nums text-foreground/70">
                  {' '}
                  ${formatPrinted(p.value)}
                  {p.column ? ` (${p.column})` : ''}
                </span>
              )}
              <span className="block text-[11px] text-foreground/55">{p.why}</span>
            </p>
            <Button size="sm" variant="ghost" loading={saving} disabled={saving} onClick={() => save({ rowKeys: info.multiple && !nonePrinted ? [...new Set([...entries.map((e) => e.rowKey).filter(Boolean), p.rowKey])] : [p.rowKey] })}>
              Use it?
            </Button>
          </div>
        ))}
        <NotCountedLines lines={notCounted} />
        {status === 'suggested' && aiSuggested && (
          <p className="text-xs text-foreground/60">Suggested by Claude from the printed label and headings only. Check the figures before confirming.</p>
        )}
      </div>

      {!picking && (
        <div className="mt-3 flex flex-wrap gap-2">
          {status === 'suggested' && (
            <Button size="sm" variant="primary" loading={saving} disabled={saving} onClick={() => save({ rowKeys: suggestion })}>
              <Check className="h-3.5 w-3.5" aria-hidden />
              Yes, that&apos;s right
            </Button>
          )}
          <Button size="sm" variant={status === 'confirmed' ? 'accent' : 'ghost'} onClick={() => setPicking(true)} disabled={saving}>
            {status === 'confirmed' && <Pencil className="h-3.5 w-3.5" aria-hidden />}
            {status === 'confirmed' ? 'Change' : status === 'suggested' ? 'Choose another' : possible.length > 0 ? 'Choose the line, or say it is not printed' : 'Choose the line'}
          </Button>
        </div>
      )}
      {picking && (
        <KeyFigurePicker
          comparison={comparison}
          meaning={meaning}
          current={keys}
          currentNone={nonePrinted}
          saving={saving}
          onSave={save}
          onCancel={() => {
            setPicking(false)
            onDone?.()
          }}
        />
      )}
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </li>
  )
}
