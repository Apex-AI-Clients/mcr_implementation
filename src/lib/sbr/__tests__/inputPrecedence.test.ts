import { describe, it, expect } from 'vitest'
import {
  directorLoanFromAmount,
  directorLoanLabel,
  dpnNote,
  inputsChanged,
  resolveAtoDebt,
} from '../inputPrecedence'

/**
 * Saved prediction inputs against fresh evidence: the evidence wins unless
 * staff set the value after it. Synthetic figures only.
 */

describe('director loan at appointment (not set by staff)', () => {
  it('follows the amount: anything owed to the company is Yes', () => {
    expect(directorLoanFromAmount(120_000)).toBe(true)
    expect(directorLoanFromAmount(0)).toBe(false)
  })

  it('names the balance sheet in the labels', () => {
    expect(directorLoanLabel('Director loan at appointment', '2026-06-30')).toBe(
      'Director loan at appointment (from the balance sheet at 30 Jun 2026)',
    )
    expect(directorLoanLabel('Director loan receivable amount', null)).toBe('Director loan receivable amount')
  })
})

describe('ATO debt staff typed', () => {
  const ICA = { amount: 90_000, description: 'ATO account statement, 26 Sep 2026', changedAt: '2026-10-10T00:00:00Z' }
  const saved = (extra: object = {}) => ({ atoDebt: 75_000, atoDebtEdited: true, rows: [], ...extra })

  it('gives way to a statement analysed after it was typed, with a note', () => {
    const r = resolveAtoDebt(saved({ atoDebtEditedAt: '2026-10-01T00:00:00Z', atoDebtAuto: 60_000 }), null, ICA)
    expect(r.staffAmount).toBeNull()
    expect(r.note).toBe(
      'Updated to $90,000 from the ATO account statement, 26 Sep 2026 (last prediction used $75,000, entered by staff before it). Re-enter it if it is still right.',
    )
  })

  it('stands when typed after the statement, or over the same automatic figure', () => {
    expect(resolveAtoDebt(saved({ atoDebtEditedAt: '2026-10-11T00:00:00Z' }), null, ICA).staffAmount).toBe(75_000)
    expect(resolveAtoDebt(saved({ atoDebtEditedAt: '2026-10-01T00:00:00Z', atoDebtAuto: 90_000 }), null, ICA).staffAmount).toBe(75_000)
  })

  it("uses the prediction's time for one saved before the edit time was kept", () => {
    expect(resolveAtoDebt(saved(), '2026-10-12T00:00:00Z', ICA).staffAmount).toBe(75_000)
    expect(resolveAtoDebt(saved(), '2026-10-05T00:00:00Z', ICA).staffAmount).toBeNull()
  })

  it('has nothing to resolve when staff did not type one', () => {
    expect(resolveAtoDebt({ atoDebt: 75_000, atoDebtEdited: false, rows: [] }, null, ICA)).toEqual({ staffAmount: null, note: null })
  })
})

describe('DPN', () => {
  it('notes a notice on file against a saved No, and nothing when they agree', () => {
    expect(dpnNote(false, true)).toBe('Yes: a notice is on file (last prediction said No).')
    expect(dpnNote(true, true)).toBeNull()
    expect(dpnNote(false, null)).toBeNull()
  })
})

describe('a saved prediction whose inputs the evidence contradicts', () => {
  const SAVED = {
    dpn: false,
    directorLoanAtAppointment: false,
    directorLoanReceivableAmount: 0,
    cumulativeDaysLate: 400,
    numberOfLateLodgements: 8,
    daysSinceLastPayment: 120,
  }
  const SAME = {
    directorLoanReceivableAmount: 0,
    dpn: false,
    cumulativeDaysLate: 400,
    numberOfLateLodgements: 8,
    daysSinceLastPayment: 120,
    atoDebt: 90_000,
  }

  it('lists what changed', () => {
    expect(
      inputsChanged(SAVED, 80_000, { ...SAME, directorLoanReceivableAmount: 120_000, dpn: true }),
    ).toEqual(['Director loan receivable amount', 'Director Penalty Notice', 'ATO debt'])
  })

  it('does not flag director loan at appointment when an old prediction ran with a staff override', () => {
    // Saved Yes by staff against $0; the amount is still $0, so nothing changed.
    expect(inputsChanged({ ...SAVED, directorLoanAtAppointment: true }, 90_000, SAME)).toEqual([])
  })

  it('is empty when nothing changed, and skips keys an older prediction does not carry', () => {
    expect(inputsChanged(SAVED, 90_000, SAME)).toEqual([])
    expect(inputsChanged({ directorLoanAtAppointment: false }, null, { ...SAME, cumulativeDaysLate: 999 })).toEqual([])
  })
})
