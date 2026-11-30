'use client'

import { createContext } from 'react'
import type { AmountSource, PrintedCandidate, PrintedDocument, SourceEdit } from '@/lib/sources'
import type { CellSource } from '@/lib/printed/compare'

/**
 * What the source viewer needs to let staff check AND fix a key figure: the figure's chosen lines and
 * possible lines, the printed lines the app has read (to add from the PDF), the files, and the changes
 * themselves. A page that can save choices provides it (components/admin/financials/FigureEditProvider);
 * without one, every viewer stays read-only. A change answers with the figure's new source, so the
 * viewer shows the new numbers at once.
 */

export interface EditLine {
  rowKey: string
  label: string
}

export interface EditPossible {
  rowKey: string
  label: string
  /** The newest printed amount. */
  amount: number | null
  /** The column it is printed in. */
  column: string | null
  why: string
}

export interface FigureEditState {
  /** "Director loan account (Debit)". */
  figure: string
  /** Several lines add up (else exactly one line). */
  multiple: boolean
  /** The figure's chosen lines, for every year. */
  lines: EditLine[]
  possible: EditPossible[]
  /** "Not a loan account" is offered. */
  canDismiss: boolean
}

export interface EditOutcome {
  source: AmountSource
  /** The amount as shown ("$172,227"). */
  amount: string
  state: FigureEditState
}

export interface SourceEditor {
  state(edit: SourceEdit): FigureEditState | null
  /** The comparison row a printed line is. */
  rowKeyOf(source: CellSource): string | null
  candidates(edit: SourceEdit): PrintedCandidate[]
  documents(): PrintedDocument[]
  /** Each of these rejects with an Error whose message is for staff. */
  remove(edit: SourceEdit, rowKey: string): Promise<EditOutcome>
  add(edit: SourceEdit, rowKey: string): Promise<EditOutcome>
  dismiss(edit: SourceEdit, rowKey: string): Promise<EditOutcome>
}

export const SourceEditorContext = createContext<SourceEditor | null>(null)

export const LAST_LINE_NOTE = 'A figure needs at least one line. To say it is not printed, use Confirm key figures.'
