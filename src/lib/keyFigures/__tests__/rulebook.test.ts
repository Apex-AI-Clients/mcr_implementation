import { describe, it, expect } from 'vitest'
import { chosenOnOtherSideNote, namesDirector, namesParty, neverAutomatic, ownersOnRecord, personAccount, sideHint, sideOf } from '../rulebook'

/** The one rulebook (29 Nov 2026). Synthetic labels. */

const CL = { path: ['Liabilities', 'Current Liabilities'] }
const EQ = { path: ['Equity'] }
const CA = { path: ['Assets', 'Current Assets'] }

describe('rule 1: the side, by section and sign', () => {
  it('assets positive and liabilities or equity negative are Debit; the rest Credit', () => {
    expect(sideOf(CA, 100)).toBe('debit')
    expect(sideOf(CA, -100)).toBe('credit')
    expect(sideOf(CL, 100)).toBe('credit')
    expect(sideOf(CL, -100)).toBe('debit')
    expect(sideOf(EQ, 44_952.22)).toBe('credit')
  })

  it('hints say the line\'s real section and sign, never a fixed sentence', () => {
    // Fortitude's "Owner A Drawings" (3,967.02) is printed under Current Liabilities, not Equity.
    expect(sideHint(CL, -3_967.02)).toBe('Printed as a negative amount under Current Liabilities: owed to the company (Director loan account, Debit).')
    expect(sideHint(EQ, 44_952.22)).toBe('Printed as a positive amount under Equity: owed by the company (Loan account director, Credit).')
  })

  it('a choice made for the other side is said, never applied', () => {
    expect(chosenOnOtherSideNote('debit', EQ, 44_952.22)).toBe(
      'Chosen as Director loan account (Debit); printed as a positive amount under Equity, so it counts on Loan account director (Credit).',
    )
    expect(chosenOnOtherSideNote('credit', EQ, 44_952.22)).toBeNull()
  })
})

describe('rules 2 and 3: people and names', () => {
  it('a person\'s own account lines, by name', () => {
    expect(personAccount('Jane Example - Drawings')).toEqual({ name: 'Jane Example', kind: 'Drawings' })
    expect(personAccount('Owner A Drawings')).toBeNull()
  })
  it('names are matched by name, not the exact label', () => {
    expect(namesParty('Loan - Jane Example up to 30th June 2026', ['Jane Example'])).toBe(true)
    expect(namesParty('Loan - Jane Example 1st July 2026 to 30th June 2027', ['Jane Example'])).toBe(true)
    expect(namesDirector('Loan - Director Smith', ['Pat Smith'])).toBe(false)
  })
})

describe('rule 4: never automatic', () => {
  it('lines naming nobody, and suspense', () => {
    for (const label of ['Loan', 'Loans', 'Loan 2019', 'Loan - 2023', 'Other Loan']) expect(neverAutomatic(label, false)).toMatch(/naming nobody/)
    expect(neverAutomatic('Drawings', false)).toMatch(/Drawings naming nobody/)
    expect(neverAutomatic('Owner A Drawings', false)).toMatch(/owner account naming nobody/)
    expect(neverAutomatic('Suspense', false)).toMatch(/suspense/i)
    expect(neverAutomatic('Jane Example - Drawings', false)).toBeNull()
    expect(neverAutomatic('Loan - Director', false)).toBeNull()
  })
})

describe('"Owner A" lines: the client’s own account only with a sole owner on record', () => {
  it('counts the owners on record: directors, named shareholders, own-account lines, beneficiaries, a second owner account', () => {
    expect(ownersOnRecord(['Pat Example'], ['Owner A Drawings', 'Cash at Bank'])).toEqual(['Pat Example'])
    expect(ownersOnRecord([], ['Paid up Share Capital - Pat Example', 'Paid Up Share Capital - Sam Other'])).toEqual(['Pat Example', 'Sam Other'])
    expect(ownersOnRecord(['Pat Example'], ['Pat Example - Drawings', 'Jo Sample - Share of Profit'])).toEqual(['Pat Example', 'Jo Sample'])
    expect(ownersOnRecord(['Pat Example'], ['Owner A Drawings', 'Owner B Drawings'])).toHaveLength(2)
    expect(ownersOnRecord([], ['Owner A Drawings'])).toEqual([])
  })
  it('automatic with one owner; a possible line with several, or none on record', () => {
    expect(neverAutomatic('Owner A Drawings', false, ['Pat Example'])).toBeNull()
    expect(neverAutomatic('Owner A Funds Introduced', false, ['Pat Example'])).toBeNull()
    expect(neverAutomatic('Owner A Drawings', false, ['Pat Example', 'Sam Other'])).toBe('An owner account naming nobody, and the client has 2 directors or owners on record.')
    expect(neverAutomatic('Owner A Drawings', false, [])).toBe('An owner account naming nobody, and no director or owner is on record.')
  })
})
