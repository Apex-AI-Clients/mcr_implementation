/**
 * Saved prediction inputs against fresh evidence.
 *
 * A prediction saves the inputs it ran with, and the page used to start from
 * them. That let a value saved before the evidence existed outlive it: an ATO
 * debt typed before the account statement was read stayed for ever.
 *
 * The rule here: fresh evidence wins over a saved value, with a note saying
 * what changed. A saved value only wins when staff set it after the evidence
 * was last read or confirmed (or the evidence has not changed since), or when
 * there is no evidence to compare with.
 *
 * Which inputs this covers:
 *   - Director loan at appointment: not an input staff set; always worked out
 *     from the receivable amount (> 0 is Yes). Saved overrides are ignored.
 *   - ATO debt: the ATO account statement, else the balance sheet
 *     (creditorDebt.ts). A figure staff typed used to win for ever. Changed here.
 *   - DPN: notices on file already win (readiness.ts; the predict route
 *     ignores staff's tick then). Only the note and the stale check are new.
 *   - Days late, late lodgements, days since last payment, loan receivable
 *     amount: never taken from the saved prediction; always read afresh. A
 *     saved prediction that used other figures is marked stale.
 *
 * Pure: the page and the predict route both use it.
 */
import { longDate } from './creditorDebt'
import type { SavedCreditors } from './creditors'

const AUD = (n: number) => `$${Math.round(n).toLocaleString('en-AU')}`

/** The newest of some timestamps, or null when there are none. */
export function latest(...times: (string | null | undefined)[]): string | null {
  let best: string | null = null
  for (const t of times) {
    if (t && (best === null || Date.parse(t) > Date.parse(best))) best = t
  }
  return best
}

const notBefore = (a: string, b: string) => Date.parse(a) >= Date.parse(b)

// ─── Director loan at appointment ─────────────────────────────────────────────
//
// Not set by staff (owner's decision, 29 Nov 2026): always worked out from the
// receivable amount. Old staff overrides in input_overrides are ignored.

/** "Director loan at appointment (from the balance sheet at 30 Jun 2025)". */
export function directorLoanLabel(base: string, asOf: string | null): string {
  return asOf ? `${base} (from the balance sheet at ${longDate(asOf)})` : base
}

/** Director loan at appointment: Yes when anything is owed to the company. */
export const directorLoanFromAmount = (amount: number) => amount > 0

// ─── ATO debt ─────────────────────────────────────────────────────────────────

/** The automatic ATO debt, and when its evidence last changed. */
export interface AtoEvidence {
  amount: number | null
  /** "ATO account statement, 26 Sep 2026" and the like. */
  description: string
  /** The lodgement analysis, or the mapping / statements read, whichever it came from. */
  changedAt: string | null
}

/**
 * A staff-typed ATO debt saved with the last prediction: whether it still
 * stands. It does when staff typed it after the evidence last changed, or the
 * automatic figure is the one they typed over. Saved before the time was
 * recorded, the prediction's own time stands in for it.
 */
export function resolveAtoDebt(
  saved: SavedCreditors | null,
  savedComputedAt: string | null,
  evidence: AtoEvidence,
): { staffAmount: number | null; note: string | null } {
  if (!saved?.atoDebtEdited || saved.atoDebt == null) return { staffAmount: null, note: null }
  const staffAmount = saved.atoDebt
  if (evidence.amount === null) return { staffAmount, note: null }

  const editedAt = saved.atoDebtEditedAt ?? savedComputedAt
  const sameEvidence = saved.atoDebtAuto != null && Math.round(saved.atoDebtAuto) === Math.round(evidence.amount)
  if (sameEvidence || evidence.changedAt === null || (editedAt !== null && notBefore(editedAt, evidence.changedAt))) {
    return { staffAmount, note: null }
  }
  return {
    staffAmount: null,
    note: `Updated to ${AUD(evidence.amount)} from the ${evidence.description} (last prediction used ${AUD(staffAmount)}, entered by staff before it). Re-enter it if it is still right.`,
  }
}

// ─── DPN ──────────────────────────────────────────────────────────────────────

/** A note when the notices on file give a different answer from the last prediction. */
export function dpnNote(saved: boolean | null, fromFile: boolean | null): string | null {
  if (saved === null || fromFile === null || saved === fromFile) return null
  return fromFile
    ? 'Yes: a notice is on file (last prediction said No).'
    : 'No: "none issued" is ticked on the client page (last prediction said Yes).'
}

// ─── A saved prediction whose inputs no longer match ──────────────────────────

export interface CurrentInputs {
  directorLoanReceivableAmount: number
  dpn: boolean | null
  cumulativeDaysLate: number | null
  numberOfLateLodgements: number | null
  daysSinceLastPayment: number | null
  /** The ATO debt the page now starts from; undefined when not compared. */
  atoDebt?: number | null
}

/**
 * Which saved inputs the current evidence contradicts, as labels. Empty: the
 * saved prediction still matches. Keys the saved prediction does not carry
 * (older versions) are not compared.
 */
export function inputsChanged(
  saved: Record<string, unknown>,
  savedAtoDebt: number | null | undefined,
  current: CurrentInputs,
): string[] {
  const changed: string[] = []
  const differs = (key: string, now: number | boolean | null) =>
    now !== null && key in saved && (typeof now === 'number' ? Math.round(Number(saved[key])) !== Math.round(now) : saved[key] !== now)

  // Director loan at appointment is not compared: it follows the amount, which
  // is, and an old saved prediction may have run with a staff override.
  if (differs('directorLoanReceivableAmount', current.directorLoanReceivableAmount)) changed.push('Director loan receivable amount')
  if (differs('dpn', current.dpn)) changed.push('Director Penalty Notice')
  if (differs('cumulativeDaysLate', current.cumulativeDaysLate)) changed.push('Cumulative days late')
  if (differs('numberOfLateLodgements', current.numberOfLateLodgements)) changed.push('Number of late lodgements')
  if (differs('daysSinceLastPayment', current.daysSinceLastPayment)) changed.push('Days since last payment')
  if (
    current.atoDebt !== undefined &&
    current.atoDebt !== null &&
    savedAtoDebt != null &&
    Math.round(savedAtoDebt) !== Math.round(current.atoDebt)
  ) {
    changed.push('ATO debt')
  }
  return changed
}
