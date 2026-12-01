import { describe, it, expect } from 'vitest'
import { chosenOnOtherSideNote, loanLinePerson, namesDirector, namesParty, netPerPerson, neverAutomatic, ownersOnRecord, personAccount, sideHint, sideOf } from '../rulebook'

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
    expect(neverAutomatic('Owner A Drawings', false)).toMatch(/no owner on record/)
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
    expect(neverAutomatic('Owner A Drawings', false, ['Pat Example', 'Sam Other'])).toBe('Not counted: several owners on record, so it’s unclear whose account it is.')
    expect(neverAutomatic('Owner A Drawings', false, [])).toBe('Not counted: no owner on record, so it’s unclear whose account it is.')
  })
})

describe('rule 5: the director loan, net per person (30 Nov 2026)', () => {
  it('a director’s own accounts offset each other: 130,167.87 less 40,667.15 = 89,500.72', () => {
    const people = { directors: ['Pat Example'], parties: ['Pat', 'Example Homes Pty Ltd'], owners: ['Pat Example'] }
    const who = (l: { label: string }) => loanLinePerson(l, people)
    // "Loan - Director" with one director on record is theirs; so is an owner line printing their name.
    expect(who({ label: 'Loan - Director' })).toBe('Pat Example')
    expect(who({ label: 'Owner Pat Example Funds Introduced' })).toBe('Pat Example')
    const r = netPerPerson([{ label: 'Loan - Director', value: 130_167.87 }], [{ label: 'Owner Pat Example Funds Introduced', value: 40_667.15 }], who)
    expect(r.amount).toBe(89_500.72)
    expect(r.persons).toEqual([{ name: 'Pat Example', debit: 130_167.87, credit: 40_667.15, net: 89_500.72, debitLines: ['Loan - Director'], creditLines: ['Owner Pat Example Funds Introduced'] }])
  })

  it('another party’s balance never reduces what a person owes: 743,526.15 stays 743,526.15', () => {
    const who = (l: { label: string; parts?: readonly { label: string }[] }) => loanLinePerson(l, { parties: ['Sam Client'] })
    // Each person's or company's own account lines, already netted within that person (rule 2).
    const debit = [
      { label: 'Jo Partner', value: 743_526.15, parts: [{ label: 'Jo Partner - Drawings' }, { label: 'Jo Partner - Capital Introduced' }] },
      { label: 'Lee Partner', value: 0, parts: [{ label: 'Lee Partner - Drawings' }, { label: 'Lee Partner - Share of Profit' }] },
    ]
    const credit = [
      { label: 'Example Roasters Pty Ltd', value: 64_383.85, parts: [{ label: 'Example Roasters Pty Ltd - Drawings' }, { label: 'Example Roasters Pty Ltd - Share of Profit' }] },
      { label: 'Example Investments Pty Ltd', value: 244_296.28, parts: [{ label: 'Example Investments Pty Ltd - Drawings' }, { label: 'Example Investments Pty Ltd - Share of Profit' }] },
    ]
    const r = netPerPerson(debit, credit, who)
    expect(r.amount).toBe(743_526.15)
    expect(r.persons.filter((p) => p.net < 0).map((p) => [p.name, p.net])).toEqual([
      ['Example Roasters Pty Ltd', -64_383.85],
      ['Example Investments Pty Ltd', -244_296.28],
    ])
  })

  it('a line naming nobody is its own account; with several directors a "Loan - Director" line is nobody’s', () => {
    const who = (l: { label: string }) => loanLinePerson(l, { directors: ['Pat Example', 'Sam Other'], owners: ['Pat Example', 'Sam Other'] })
    expect(who({ label: 'Loan - Director' })).toBeNull()
    expect(who({ label: 'Loan - Sam Other' })).toBe('Sam Other')
    expect(netPerPerson([{ label: 'Loan - Director', value: 50_000 }], [{ label: 'Loan', value: 20_000 }], who).amount).toBe(50_000)
    // The name printed last is still the person: their drawings and their loan offset each other; a year is nobody.
    const nobody = (l: { label: string }) => loanLinePerson(l, {})
    expect(nobody({ label: 'Drawings - Keith' })).toBe('Keith')
    expect(nobody({ label: 'Loan - 2025' })).toBeNull()
    expect(netPerPerson([{ label: 'Drawings - Keith', value: 141_101.72 }, { label: 'Drawings - Ben', value: 167_613.84 }], [{ label: 'Loan', value: 1_500 }, { label: 'Loan - Keith', value: 1_101.72 }], nobody).amount).toBe(307_613.84)
    // A share of profit with the name printed last is that person's Credit (1 Dec 2026).
    expect(nobody({ label: 'Share of Profit - Jo Example' })).toBe('Jo Example')
    const pat = (l: { label: string }) => loanLinePerson(l, { directors: ['Pat Example'] })
    expect(
      netPerPerson(
        [
          { label: 'Drawings - Pat Example', value: 300_000 },
          { label: 'Drawings - Jo Example', value: 30_000 },
          { label: 'Loan - Kim Example', value: 1_000 },
          { label: 'Loan to Pat & Jo Example', value: 70_000 },
          { label: 'Loan to Pat Example', value: 500 },
        ],
        [
          { label: 'Share of Profit - Pat Example', value: 75_000 },
          { label: 'Share of Profit - Jo Example', value: 30_000 },
        ],
        pat,
      ).amount,
    ).toBe(296_500)
    // Two people: each nets only against themselves; a person owed more than they owe counts $0.
    const r = netPerPerson(
      [{ label: 'Loan - Pat Example', value: 10_000 }, { label: 'Loan - Sam Other', value: 30_000 }],
      [{ label: 'Pat Example Funds Introduced', value: 25_000 }, { label: 'Loan from Sam Other', value: 5_000 }],
      who,
    )
    expect(r.amount).toBe(25_000)
  })
})
