import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ViewerPdf } from '@/lib/pdf/viewerPdf'
import { CreditorsSummaryCard, OutcomePredictionClient, basedOnLine, exactFraction, headlineExplanations, offerPercentages } from '../OutcomePredictionClient'

/**
 * The prediction page's stale banner and practitioner-fee selector. Synthetic
 * data only. The predict call is answered with an error so nothing beyond the
 * inputs renders; what matters is when it is called, and with what.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
// The source viewer's PDF: one empty page (the real pdf.js is not loaded in these tests).
const emptyPdf: ViewerPdf = { numPages: 1, page: async (n) => ({ number: n, width: 600, height: 800, items: [], render: vi.fn(async () => {}) }), destroy: vi.fn() }
vi.mock('@/lib/pdf/viewerPdf', () => ({ loadViewerPdf: async () => emptyPdf }))

const AUTO = {
  cumulativeDaysLate: 450,
  numberOfLateLodgements: 9,
  daysSinceLastPayment: 120,
  directorLoanReceivableAmount: 0,
  directorLoanDetected: false,
  directorLoanReasoning: null,
  creditorAmount: 250_000,
  creditorSource: 'ATO account statement',
  creditorMissing: null,
  latestFinancialYear: 2025,
  hasLodgement: true,
  hasFinancials: true,
  creditorHints: { creditCards: null, cashLoans: null, bankOverdraft: null, tradeSuppliers: null },
  savedCreditors: null,
}

const READY = { canPredict: true, waitingFor: [], dpn: true, dpnDetail: '1 notice read (PAYG withholding).' }

function saved(overrides: { stale?: boolean; practitionerFeeRate?: number; staleReason?: string | null; inputsChanged?: string[] } = {}) {
  return {
    inputFeatures: { dpn: false, paymentPlanType: 'plan', directorLoanAtAppointment: false },
    predictedOutcomePercent: 38.4,
    predictedLowPercent: 30.1,
    predictedHighPercent: 46.7,
    comparableCaseIds: [],
    trainingSetSize: 59,
    computedAt: '2026-10-01T00:00:00Z',
    practitionerFeeRate: 0.125,
    stale: false,
    ...overrides,
  }
}

function mockFetch() {
  const fetchMock = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'stub' }) }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** A creditor hint, by its whole sentence: the amount in it carries its own ⓘ. */
const hintText = (re: RegExp) => screen.queryAllByText((_, el) => el?.tagName === 'P' && re.test(el.textContent ?? ''))

const bodyOf = (fetchMock: ReturnType<typeof mockFetch>, call = 0) =>
  JSON.parse((fetchMock.mock.calls[call] as unknown as [string, { body: string }])[1].body)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('a saved prediction calculated on unreadable ATO dates', () => {
  it('shows the reason and never the saved figures, and does not re-run on its own', async () => {
    const fetchMock = mockFetch()
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={AUTO}
        // Also stale and with changed inputs: neither banner, with its figures, is shown instead.
        initialPrediction={saved({ staleReason: 'Calculated on unreadable ATO dates — re-run', stale: true, inputsChanged: ['cumulative days late'] })}
        readiness={READY}
      />,
    )
    expect(screen.getByRole('alert').textContent).toContain('Calculated on unreadable ATO dates — re-run')
    expect(document.body.textContent).not.toMatch(/38\.4/)
    expect(document.body.textContent).not.toMatch(/Generated .* from 59 historical cases/)
    expect(screen.queryByText('New historical data added — re-run')).toBeNull()
    expect(screen.queryByText('Inputs changed — re-run')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    await userEvent.click(screen.getAllByRole('button', { name: /Re-run/ })[0])
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  })
})

describe('stale saved prediction', () => {
  it('shows the saved figures with the banner, and does not re-run on its own', async () => {
    const fetchMock = mockFetch()
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={AUTO}
        initialPrediction={saved({ stale: true, practitionerFeeRate: 0.1 })}
        readiness={READY}
      />,
    )
    expect(screen.getByText('New historical data added — re-run')).toBeTruthy()
    expect(screen.getByText(/38\.4%, range 30\.1%–46\.7%, from 59 cases/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()

    // Re-run uses the fee saved for this client.
    const rerun = screen.getAllByRole('button', { name: /Re-run/ })[0]
    await userEvent.click(rerun)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(bodyOf(fetchMock)).toMatchObject({ practitionerFeeRate: 0.1, paymentPlanType: 'plan' })
  })

  it('re-runs a saved prediction that is not stale on load, as before', async () => {
    const fetchMock = mockFetch()
    render(
      <OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={saved()} readiness={READY} />,
    )
    expect(screen.queryByText('New historical data added — re-run')).toBeNull()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  })
})

describe('practitioner fee selector', () => {
  const page = () =>
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={READY} />)

  it('defaults to 12.5% and sends the chosen fee', async () => {
    const fetchMock = mockFetch()
    page()
    expect((screen.getByRole('radio', { name: /12\.5%/ }) as HTMLInputElement).checked).toBe(true)
    await userEvent.click(screen.getByRole('radio', { name: '7.5%' }))
    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(bodyOf(fetchMock).practitionerFeeRate).toBe(0.075)
  })

  it('takes a custom percentage, and blocks the run until it is valid', async () => {
    const fetchMock = mockFetch()
    page()
    await userEvent.click(screen.getByRole('radio', { name: 'Custom' }))
    const generate = screen.getByRole('button', { name: /Generate Prediction/ }) as HTMLButtonElement
    expect(generate.disabled).toBe(true)
    expect(screen.getByText(/Enter a fee from 0% to below 50%/)).toBeTruthy()

    await userEvent.type(screen.getByLabelText('Custom practitioner fee, percent'), '8')
    expect(generate.disabled).toBe(false)
    await userEvent.click(generate)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(bodyOf(fetchMock).practitionerFeeRate).toBeCloseTo(0.08)
  })
})

describe('readiness and the DPN factor', () => {
  const NOT_READY = {
    canPredict: false,
    waitingFor: ['Financial statements: processing'],
    dpn: true,
    dpnDetail: '1 notice read (PAYG withholding).',
  }

  it('shows what it is waiting for, keeps Generate disabled, and does not run a saved prediction', async () => {
    const fetchMock = mockFetch()
    render(
      <OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={saved()} readiness={NOT_READY} />,
    )
    expect(screen.getByText('Not ready for a prediction yet')).toBeTruthy()
    expect(screen.getByText('Financial statements: processing')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Generate Prediction/ }) as HTMLButtonElement).disabled).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the DPN factor as a disabled tick, with where it came from, and never sends it', async () => {
    const fetchMock = mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={{ ...READY, dpnNotices: 1 }} />)
    const box = screen.getByRole('checkbox', { name: 'Director Penalty Notice issued' }) as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(box.disabled).toBe(true)
    expect(screen.getByText('From 1 uploaded notice')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(bodyOf(fetchMock)).not.toHaveProperty('dpn')
  })
})

describe('Creditors in the SBR', () => {
  const HINTS = {
    creditCards: { amount: 4_200, source: 'FY2025 balance sheet', caution: null },
    cashLoans: {
      amount: 25_000,
      source: 'FY2025 balance sheet',
      caution: 'Includes $25,000 of chattel, hire-purchase, vehicle or equipment finance. Usually secured — check before including',
    },
    bankOverdraft: { amount: 0, source: 'FY2025 balance sheet', caution: null },
    tradeSuppliers: null,
  }
  const page = (auto: Record<string, unknown> = {}) =>
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={{ ...AUTO, creditorHints: HINTS, ...auto }}
        initialPrediction={null}
        readiness={READY}
      />,
    )

  it('shows balance-sheet hints beside the rows without filling them in', () => {
    page()
    expect(hintText(/Balance sheet shows \$4,200 \(FY2025 balance sheet\)/)).toHaveLength(1)
    expect(screen.getByText(/Usually secured/)).toBeTruthy()
    expect((screen.getByRole('textbox', { name: 'Creditor 1 amount' }) as HTMLInputElement).value).toBe('')
    expect(screen.getByTestId('creditor-total').textContent).toBe('$250,000')
  })

  it('adds the rows to the total and sends them with their labels', async () => {
    const fetchMock = mockFetch()
    page()
    await userEvent.type(screen.getByRole('textbox', { name: 'Creditor 1 amount' }), '12000')
    const label = screen.getByRole('textbox', { name: 'Creditor 4 name' })
    await userEvent.clear(label)
    await userEvent.type(label, 'Supplier account')
    await userEvent.type(screen.getByRole('textbox', { name: 'Creditor 4 amount' }), '38,000')
    expect(screen.getByTestId('creditor-total').textContent).toBe('$300,000')

    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const body = bodyOf(fetchMock)
    expect(body.creditors).toHaveLength(4)
    expect(body.creditors[0]).toEqual({ label: 'Credit cards', amount: 12_000, kind: 'creditCards' })
    // Renamed, the row keeps its kind (and its hint).
    expect(body.creditors[3]).toEqual({ label: 'Supplier account', amount: 38_000, kind: 'tradeSuppliers' })
    expect(body.creditors[1]).toEqual({ label: 'Cash loans', amount: null, kind: 'cashLoans' })
    // The automatic ATO debt is not sent: the server works it out.
    expect(body).not.toHaveProperty('creditorAmount')
  })

  it('will not run with an amount that is not a number', async () => {
    page()
    await userEvent.type(screen.getByRole('textbox', { name: 'Creditor 2 amount' }), 'abc')
    expect(screen.getByText(/Enter an amount of \$0 or more/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Generate Prediction/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('starts from the rows saved with the last prediction', () => {
    page({
      savedCreditors: {
        atoDebt: 90_000,
        atoDebtEdited: true,
        rows: [
          { label: 'Fuel card', amount: 3_000 },
          { label: 'Bank overdraft', amount: null, kind: 'bankOverdraft' },
        ],
      },
    })
    expect((screen.getByRole('textbox', { name: 'Creditor 1 name' }) as HTMLInputElement).value).toBe('Fuel card')
    expect(screen.getByText('Source: entered by staff')).toBeTruthy()
    expect(screen.getByTestId('creditor-total').textContent).toBe('$93,000')
    // Two rows saved, two rows shown.
    expect(screen.queryByRole('textbox', { name: 'Creditor 3 name' })).toBeNull()
  })

  it('adds a row to name and fill in, and removes rows', async () => {
    const fetchMock = mockFetch()
    page()
    await userEvent.click(screen.getByRole('button', { name: /Add creditor/ }))
    const name = screen.getByRole('textbox', { name: 'Creditor 5 name' })
    expect(document.activeElement).toBe(name)
    await userEvent.type(name, 'Landlord – unpaid rent')
    await userEvent.type(screen.getByRole('textbox', { name: 'Creditor 5 amount' }), '9500')
    await userEvent.click(screen.getByRole('button', { name: 'Remove Credit cards' }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove Bank overdraft' }))
    expect(screen.queryByRole('textbox', { name: 'Creditor 4 name' })).toBeNull()
    expect(screen.getByTestId('creditor-total').textContent).toBe('$259,500')

    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(bodyOf(fetchMock).creditors).toEqual([
      { label: 'Cash loans', amount: null, kind: 'cashLoans' },
      { label: 'Trade suppliers', amount: null, kind: 'tradeSuppliers' },
      { label: 'Landlord – unpaid rent', amount: 9_500 },
    ])
  })

  it('keeps each hint with its row when rows above it are removed', async () => {
    page()
    expect(hintText(/Balance sheet shows \$25,000/)).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Remove Credit cards' }))
    expect(hintText(/Balance sheet shows \$4,200/)).toHaveLength(0)
    // Cash loans is now the first row, still with its own hint.
    expect((screen.getByRole('textbox', { name: 'Creditor 1 name' }) as HTMLInputElement).value).toBe('Cash loans')
    expect(hintText(/Balance sheet shows \$25,000/)).toHaveLength(1)
  })

  it('can remove every row', async () => {
    page()
    for (const label of ['Credit cards', 'Cash loans', 'Bank overdraft', 'Trade suppliers']) {
      await userEvent.click(screen.getByRole('button', { name: `Remove ${label}` }))
    }
    expect(screen.queryByRole('textbox', { name: 'Creditor 1 name' })).toBeNull()
    expect(screen.getByTestId('creditor-total').textContent).toBe('$250,000')
  })
})

describe('Creditors in the SBR — in the PDF', () => {
  it('lists the ATO debt, each row with an amount, and the total', () => {
    const prediction = {
      creditorAmount: 150_000,
      atoDebt: 100_000,
      creditorDebt: { description: 'ATO account statement, 30 Sep 2026', missing: null, source: 'ica' },
      creditors: [
        { label: 'Credit cards', amount: 12_000 },
        { label: 'Bank overdraft', amount: null },
        { label: 'Supplier account', amount: 38_000 },
      ],
      practitionerFeeRate: 0.125,
    }
    render(<CreditorsSummaryCard prediction={prediction as never} />)
    expect(screen.getByText('Credit cards')).toBeTruthy()
    expect(screen.getByText('Supplier account')).toBeTruthy()
    expect(screen.queryByText('Bank overdraft')).toBeNull()
    expect(screen.getByText('$150,000')).toBeTruthy()
    expect(screen.getByText(/ATO account statement, 30 Sep 2026/)).toBeTruthy()
  })
})

describe('days since last payment', () => {
  it('says the whole ATO account was searched when there are no payments', () => {
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={{ ...AUTO, daysSinceLastPayment: 9999, icaHistory: '1 Jul 2020 – 1 Oct 2026' }}
        initialPrediction={null}
        readiness={READY}
      />,
    )
    expect(screen.getByText('No payments found in the ATO account (1 Jul 2020 – 1 Oct 2026)')).toBeTruthy()
  })
})

describe('where the lodgement inputs come from (27 Nov 2026)', () => {
  const lodgement = { ...AUTO, lastPaymentDate: '2026-07-30', paymentDaysTo: '2026-11-27', lodgementUrl: '/clients/c1/lodgement-compliance-analysis' }

  it('puts an ⓘ on each of the three, with a link to the lodgement analysis page', async () => {
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={lodgement} initialPrediction={null} readiness={READY} />)
    for (const label of ['Cumulative days late', 'Number of late lodgements', 'Days since last payment']) {
      await userEvent.click(screen.getByRole('button', { name: `Where ${label} comes from` }))
      const panel = screen.getByRole('dialog', { name: `Where ${label} comes from` })
      expect(panel.textContent).toMatch(/lodgement analysis|ATO account file/)
      expect(panel.querySelector('a')?.getAttribute('href')).toBe('/clients/c1/lodgement-compliance-analysis')
      await userEvent.keyboard('{Escape}')
    }
  })

  it('shows the last payment date and the sum for days since last payment', async () => {
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={lodgement} initialPrediction={null} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: 'Where Days since last payment comes from' }))
    const panel = screen.getByRole('dialog', { name: 'Where Days since last payment comes from' })
    expect(panel.textContent).toContain('processed 30/07/2026')
    expect(panel.textContent).toContain('27/11/2026 − 30/07/2026 = 120 days')
  })
})

describe('director loan ⓘ', () => {
  const loanAuto = {
    ...AUTO,
    directorLoanReceivableAmount: 5_000,
    mappingUrl: '/clients/c1/financials-comparison/mapping',
    directorLoan: {
      notIdentified: null,
      amount: 5_000,
      basis: 'gross',
      receivable: 5_000,
      payable: 0,
      net: 5_000,
      receivableLines: [
        { rowKey: 'r1', label: 'Loan - Director', printed: 5_000, value: 5_000, rule: null, source: { documentId: 'd1', page: 2, filename: 'fs.pdf', header: '2026', text: 'Loan - Director 5,000.00' } },
      ],
      payableLines: [],
      source: 'FY2026 balance sheet',
      asOf: '2026-06-30',
      info: null,
    },
  }

  it('opens the wide viewer with the PDF beside the printed lines (no longer details only)', async () => {
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={loanAuto as never} initialPrediction={null} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: 'Where $5,000 comes from' }))
    const panel = screen.getByRole('dialog', { name: 'Where $5,000 comes from' })
    expect(panel.textContent).toContain('Loan - Director')
    // The PDF side: its download link, and the printed line selectable to find it in the PDF.
    expect(within(panel).getByRole('link', { name: 'Download PDF' }).getAttribute('href')).toBe('/api/admin/documents/d1/download?redirect=1')
    expect(within(panel).getByRole('button', { name: /Loan - Director/ }).getAttribute('aria-pressed')).toBe('true')
    // Nothing to change without a page that can save: no "−" and no possible lines.
    expect(within(panel).queryByRole('button', { name: /^Remove / })).toBeNull()
  })
})

describe('calculation steps', () => {
  it('shows the exact fraction the offer was worked out with, so the steps reconcile', () => {
    // 42.4125% x $303,827.46 = $128,860.8; / 0.875 = $147,269.5
    expect(exactFraction(42.4125)).toBe('0.424125')
    expect(exactFraction(59.3)).toBe('0.593')
    expect(exactFraction(40)).toBe('0.4')
  })
})

describe('Director Penalty Notice: an automatic tick from the client file (30 Nov 2026)', () => {
  const tick = () => screen.getByRole('checkbox', { name: 'Director Penalty Notice issued' }) as HTMLInputElement

  it('is not in the Manual inputs box, which keeps Payment approach and the practitioner fee', () => {
    mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={{ ...READY, dpnNotices: 2 }} />)
    const manual = screen.getByRole('heading', { name: 'Manual inputs' }).parentElement!.parentElement!
    expect(manual.textContent).not.toMatch(/Director Penalty Notice/)
    expect(manual.textContent).toContain('Payment approach')
    expect(manual.textContent).toContain('SBR practitioner fee')
    expect(manual.textContent).toContain('Choose how this client will pay and the practitioner fee.')
    expect(manual.querySelector('input[type="checkbox"]')).toBeNull()
    expect(tick().closest('[data-testid="dpn-auto"]')).not.toBeNull()
  })

  it('is ticked and disabled when notices are uploaded, with their count', () => {
    mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={{ ...READY, dpnNotices: 2 }} />)
    expect(tick().checked).toBe(true)
    expect(tick().disabled).toBe(true)
    expect(screen.getByText('From 2 uploaded notices')).toBeTruthy()
  })

  it('is unticked and disabled when no notices are uploaded, and when "none issued" is ticked on the client page', () => {
    mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={{ canPredict: true, waitingFor: [], dpn: null, dpnNotices: 0 }} />)
    expect(tick().checked).toBe(false)
    expect(tick().disabled).toBe(true)
    expect(screen.getByText('No notices uploaded')).toBeTruthy()
    cleanup()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={{ canPredict: true, waitingFor: [], dpn: false, dpnNotices: 0 }} />)
    expect(tick().checked).toBe(false)
  })

  it('cannot be changed, and the request never sends dpn', async () => {
    const fetchMock = mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={{ canPredict: true, waitingFor: [], dpn: null, dpnNotices: 0 }} />)
    await userEvent.click(tick())
    expect(tick().checked).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(bodyOf(fetchMock)).not.toHaveProperty('dpn')
  })

  it('has no DPN entry in "About the manual inputs"', async () => {
    mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: 'What do these inputs mean?' }))
    const help = screen.getByRole('heading', { name: 'About the manual inputs' }).closest('[role="dialog"]')!
    expect(help.textContent).not.toMatch(/historically correlates|No director penalty notice has been issued/)
    expect(help.textContent).toContain('Payment approach')
  })
})

describe('SBR offer percentage and expected discount (Gabby, 21 Oct)', () => {
  it('is the SBR payment ÷ total creditors, and 100% less that, rounded to two decimals', () => {
    // 43.6967%: rounded, not cut off (the review's example showed 43.69%).
    expect(offerPercentages(97_500, 223_129)).toEqual({ offer: 43.7, discount: 56.3 })
    expect(offerPercentages(87_500, 200_000)).toEqual({ offer: 43.75, discount: 56.25 })
  })

  it('needs a payment and a total', () => {
    expect(offerPercentages(null, 223_129)).toBeNull()
    expect(offerPercentages(97_500, null)).toBeNull()
    expect(offerPercentages(97_500, 0)).toBeNull()
  })

  it('says which payment type the similar cases were chosen with', () => {
    expect(basedOnLine(8, 'plan')).toBe('Based on the 8 past cases most similar to this client with a payment plan offer.')
    expect(basedOnLine(8, 'upfront')).toBe('Based on the 8 past cases most similar to this client with an upfront offer.')
  })
})

describe('how the offer figures were calculated', () => {
  const cases = [40, 42, 38, 44].map((outcomePercent, i) => ({ outcomePercent, id: `c${i}` }))
  const prediction = {
    comparableCases: cases,
    predictedOutcomePercent: 41,
    practitionerFeeRate: 0.1,
    creditorAmount: 200_000,
    atoDebt: 150_000,
    creditors: [{ label: 'Trade creditors', amount: 50_000 }, { label: 'Blank', amount: null }],
  } as unknown as Parameters<typeof headlineExplanations>[0]

  it('shows the offer percentage with the payment, the creditors and how the payment was sized', () => {
    const { offer } = headlineExplanations(prediction, 91_000)
    expect(offer).toContain('$91,000 ÷ $200,000 = 45.50%')
    expect(offer).toContain('ATO debt $150,000 + Trade creditors $50,000 = $200,000')
    expect(offer).toContain('41% × $200,000 = $82,000.00')
    expect(offer).toContain('$82,000.00 ÷ 0.900 = $91,111.11')
    expect(offer).not.toContain('Blank')
  })

  it('shows the discount as 100% less the offer', () => {
    expect(headlineExplanations(prediction, 91_000).discount).toContain('100% − 45.50% = 54.50%')
  })

  it('shows the cents in the dollar as the average of the similar cases', () => {
    const { cents } = headlineExplanations(prediction, 91_000)
    expect(cents).toContain('40.0 + 42.0 + 38.0 + 44.0 = 164.0')
    expect(cents).toContain('164.0 ÷ 4 = 41, shown as 41.0c')
  })

  it('has no offer or discount working without a creditor total', () => {
    const r = headlineExplanations({ ...prediction, creditorAmount: null }, null)
    expect(r.offer).toBeNull()
    expect(r.discount).toBeNull()
    expect(r.cents).toBeTruthy()
  })
})

describe('director loan: worked out from the amount, never set by staff', () => {
  // $120,000 owed to the company on the balance sheet at 30 Jun 2026.
  const LOAN_AUTO = {
    ...AUTO,
    directorLoanReceivableAmount: 120_000,
    directorLoanDetected: true,
    directorLoanReasoning: 'Loan owed to the company of $120,000 on the FY2026 balance sheet: “Loan - Related Parties”.',
    directorLoanAsOf: '2026-06-30',
  }

  it('shows no "Director loan at appointment" tick, caption or note, and keeps the amount input', () => {
    mockFetch()
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={LOAN_AUTO}
        initialPrediction={null}
        readiness={{ ...READY, dpn: null }}
      />,
    )
    // The only checkbox left is the automatic, disabled DPN tick.
    expect(screen.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent)).toEqual(['Director Penalty Notice issued'])
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByRole('checkbox', { name: /Director loan at appointment/ })).toBeNull()
    expect(document.body.textContent).not.toMatch(/Waiting for the director loan account|Toggle if incorrect|Changed from what the amount says|Changed by /)
    expect(screen.getByText('Director loan receivable amount (from the balance sheet at 30 Jun 2026)')).toBeTruthy()
  })

  it('has no "Director loan at appointment" entry in "About the manual inputs"', async () => {
    mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={LOAN_AUTO} initialPrediction={null} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: 'What do these inputs mean?' }))
    const help = screen.getByRole('heading', { name: 'About the manual inputs' }).closest('[role="dialog"]')!
    expect(help.textContent).not.toMatch(/historically correlates/)
    expect(help.textContent).not.toMatch(/Director loan at appointment/)
  })

  it('asks for a re-run when the amount changed, instead of running', () => {
    const fetchMock = mockFetch()
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={LOAN_AUTO}
        initialPrediction={{ ...saved(), inputsChanged: ['Director loan receivable amount'] }}
        readiness={READY}
      />,
    )
    expect(screen.getByText('Inputs changed — re-run')).toBeTruthy()
    expect(screen.getByText(/Director loan receivable amount\. Check the inputs/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends no director loan flag or reason: the server works it out from the amount', async () => {
    const fetchMock = mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={LOAN_AUTO} initialPrediction={null} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(bodyOf(fetchMock)).not.toHaveProperty('directorLoanAtAppointment')
    expect(bodyOf(fetchMock)).not.toHaveProperty('directorLoanOverrideReason')
  })

  it('does not list the lines owed by the company or the net under the amount', () => {
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={{
          ...LOAN_AUTO,
          directorLoan: {
            notIdentified: null,
            amount: 120_000,
            basis: 'gross',
            receivable: 120_000,
            payable: 40_000,
            net: 80_000,
            persons: [],
            receivableLines: [],
            payableLines: [],
            source: 'FY2026 balance sheet',
            asOf: '2026-06-30',
            info: '“Owner Funds Introduced” $40,000.00 owed by the company; net $80,000.00 owed to the company',
          },
        }}
        initialPrediction={null}
        readiness={READY}
      />,
    )
    expect(screen.queryByText(/owed by the company; net/)).toBeNull()
    // The amount used is still the gross figure.
    expect(screen.getAllByText(/\$120,000/).length).toBeGreaterThan(0)
  })

  it('says "not identified" with the line to choose, never $0, and does not run', () => {
    const fetchMock = mockFetch()
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={{
          ...AUTO,
          directorLoanReceivableAmount: 0,
          directorLoanDetected: null,
          mappingUrl: '/clients/c1/financials-comparison/mapping',
          directorLoan: {
            notIdentified: { message: 'No line is confirmed for money owed to the company. The prediction uses the latest balance sheet (FY2024 balance sheet): choose the line, or confirm none is printed.', candidates: [] },
            amount: 0,
            basis: 'gross',
            receivable: 0,
            payable: 0,
            net: 0,
            persons: [],
            receivableLines: [],
            payableLines: [],
            source: null,
            asOf: null,
            info: null,
          },
        }}
        initialPrediction={{ ...saved(), inputsChanged: [] }}
        readiness={READY}
      />,
    )
    expect(screen.getByText('Not identified')).toBeTruthy()
    expect(screen.getByText(/No line is confirmed for money owed to the company. The prediction uses the latest balance sheet/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Confirm key figures' }).getAttribute('href')).toBe('/clients/c1/financials-comparison/mapping')
    expect((screen.getByRole('button', { name: /Generate Prediction/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('names the balance sheet the figure is from, and shows each year with only the latest used', () => {
    mockFetch()
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={{
          ...AUTO,
          directorLoanReceivableAmount: 7_500,
          directorLoanDetected: true,
          directorLoanBalanceSheet: 'Current period to 30 Oct 2026',
          directorLoanYears: [
            { label: 'FY2024 balance sheet', amount: 12_000 },
            { label: 'FY2025 balance sheet', amount: null },
            { label: 'Current period to 30 Oct 2026', amount: 7_500 },
          ],
        }}
        initialPrediction={null}
        readiness={READY}
      />,
    )
    expect(screen.queryByText(/^FY\d{4}$/)).toBeNull()
    expect(screen.getAllByText('Current period to 30 Oct 2026').length).toBeGreaterThan(0)
    expect(screen.getByText('Year by year')).toBeTruthy()
    expect(screen.getByText('FY2024 balance sheet:').parentElement!.textContent).toBe('FY2024 balance sheet: $12,000')
    expect(screen.getByText('FY2025 balance sheet:').parentElement!.textContent).toBe('FY2025 balance sheet: —')
    expect(screen.getByText('Current period to 30 Oct 2026:').parentElement!.textContent).toBe('Current period to 30 Oct 2026: $7,500 (used)')
    expect(screen.getByText(/Only the latest balance sheet is used by the prediction/)).toBeTruthy()
  })
})

describe('Creditors in the SBR — the other ATO accounts (setting on)', () => {
  const ATO_ROWS = [
    { label: 'ATO: Income tax 001, at 1 Oct 2026', amount: 20_100 },
    { label: 'ATO: Superannuation guarantee employer 005, at 22 Sep 2026', amount: 50_000 },
  ]

  it('starts a new prediction with a named, dated row per account, sent like any row', async () => {
    const fetchMock = mockFetch()
    render(
      <OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={{ ...AUTO, atoAccountRows: ATO_ROWS }} initialPrediction={null} readiness={READY} />,
    )
    expect((screen.getByRole('textbox', { name: 'Creditor 1 name' }) as HTMLInputElement).value).toBe('ATO: Income tax 001, at 1 Oct 2026')
    expect((screen.getByRole('textbox', { name: 'Creditor 2 amount' }) as HTMLInputElement).value).toBe('50000')
    // ATO debt $250,000 + the two accounts.
    expect(screen.getByTestId('creditor-total').textContent).toBe('$320,100')
    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(bodyOf(fetchMock).creditors.slice(0, 2)).toEqual([
      { label: 'ATO: Income tax 001, at 1 Oct 2026', amount: 20_100 },
      { label: 'ATO: Superannuation guarantee employer 005, at 22 Sep 2026', amount: 50_000 },
    ])
  })

  it('offers them, not adds them, when creditors were saved before', async () => {
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={{ ...AUTO, atoAccountRows: ATO_ROWS, savedCreditors: { atoDebt: 250_000, atoDebtEdited: false, rows: [{ label: 'Credit cards', amount: 1_000 }] } }}
        initialPrediction={null}
        readiness={READY}
      />,
    )
    expect(screen.getAllByRole('textbox', { name: /Creditor \d+ name/ })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Add the other ATO accounts (2)' }))
    expect(screen.getAllByRole('textbox', { name: /Creditor \d+ name/ })).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /Add the other ATO accounts/ })).toBeNull()
  })

  it('shows nothing of them while the setting is off', () => {
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={{ ...AUTO, atoAccountRows: [] }} initialPrediction={null} readiness={READY} />)
    expect(screen.queryByRole('button', { name: /Add the other ATO accounts/ })).toBeNull()
    expect((screen.getByRole('textbox', { name: 'Creditor 1 name' }) as HTMLInputElement).value).toBe('Credit cards')
  })
})



describe('Finalise and Unlock (30 Nov 2026)', () => {
  const FINAL = { finalised: true, finalisedAt: '2026-11-02T01:00:00Z', finalisedBy: 'Gabby', unlockedAt: null, unlockedBy: null }
  const OPEN = { finalised: false, finalisedAt: null, finalisedBy: null, unlockedAt: null, unlockedBy: null }
  const frozen = () => saved({ inputsChanged: [] })

  function finaliseFetch(next: Record<string, unknown>, status = 200) {
    const fetchMock = vi.fn(async () => ({ ok: status < 400, status, json: async () => (status < 400 ? { ok: true, ...next } : next) }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('confirm', vi.fn(() => true))
    return fetchMock
  }

  it('finalised: shows who and when, the saved figures, and does not re-run on its own', async () => {
    const fetchMock = mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={frozen()} initialFinalisation={FINAL} readiness={READY} />)
    expect(screen.getByTestId('finalised-banner').textContent).toMatch(/Finalised by Gabby on /)
    expect(screen.getByTestId('finalised-summary').textContent).toContain('38.4c')
    expect(screen.queryByRole('button', { name: /Generate Prediction/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Re-run/ })).toBeNull()
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('finalised: the inputs are disabled, and show what the prediction ran with', () => {
    mockFetch()
    const withFeatures = { ...frozen(), inputFeatures: { dpn: true, paymentPlanType: 'plan', directorLoanAtAppointment: false, cumulativeDaysLate: 111, numberOfLateLodgements: 3, daysSinceLastPayment: 77, directorLoanReceivableAmount: 0 } }
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={AUTO}
        initialPrediction={withFeatures}
        initialFinalisation={FINAL}
        // The file now says No notice; the frozen prediction said Yes.
        readiness={{ canPredict: true, waitingFor: [], dpn: false }}
      />,
    )
    for (const radio of screen.getAllByRole('radio')) expect(radio.matches(':disabled')).toBe(true)
    expect((screen.getByLabelText('Creditor 1 name') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('ATO debt') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Add creditor' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('checkbox', { name: 'Director Penalty Notice issued' }) as HTMLInputElement).checked).toBe(true)
    expect(document.body.textContent).toContain('111')
  })

  it('finalised: hides the stale and changed-input banners that would offer a re-run', () => {
    mockFetch()
    render(
      <OutcomePredictionClient
        clientId="c1"
        clientName="Example Trading"
        initialAuto={AUTO}
        initialPrediction={saved({ stale: true, inputsChanged: ['Cumulative days late'] })}
        initialFinalisation={FINAL}
        readiness={READY}
      />,
    )
    expect(screen.queryByText('New historical data added — re-run')).toBeNull()
    expect(screen.queryByText('Inputs changed — re-run')).toBeNull()
  })

  it('not finalised: offers Finalise, and finalising posts the action and locks the page', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/finalise')) return { ok: true, status: 200, json: async () => ({ ok: true, ...FINAL }) }
      return { ok: false, status: 500, json: async () => ({ error: 'stub' }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('confirm', vi.fn(() => true))
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={frozen()} initialFinalisation={OPEN} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: /^Finalise/ }))
    await waitFor(() => expect(screen.getByTestId('finalised-banner').textContent).toMatch(/Finalised by Gabby/))
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/predict-outcome/finalise')) as unknown as [string, { body: string }]
    expect(JSON.parse(call[1].body)).toEqual({ action: 'finalise' })
    for (const radio of screen.getAllByRole('radio')) expect(radio.matches(':disabled')).toBe(true)
  })

  it('does not offer Finalise with nothing saved', () => {
    mockFetch()
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={null} readiness={READY} />)
    expect(screen.queryByRole('button', { name: /^Finalise/ })).toBeNull()
  })

  it('shows the error when finalising is refused', async () => {
    finaliseFetch({ error: 'There is no saved prediction to finalise. Run it first.' }, 409)
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={saved({ inputsChanged: ['Cumulative days late'] })} initialFinalisation={OPEN} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: /^Finalise/ }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('no saved prediction'))
  })

  it('Unlock: posts the action, enables the inputs again, and re-running is allowed', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/finalise')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, finalised: false, finalisedAt: FINAL.finalisedAt, finalisedBy: 'Gabby', unlockedAt: '2026-11-03T01:00:00Z', unlockedBy: 'Nikita' }) }
      }
      return { ok: false, status: 500, json: async () => ({ error: 'stub' }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('confirm', vi.fn(() => true))
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={frozen()} initialFinalisation={FINAL} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: /Unlock/ }))
    await waitFor(() => expect(screen.queryByTestId('finalised-banner')).toBeNull())
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/predict-outcome/finalise')) as unknown as [string, { body: string }]
    expect(JSON.parse(call[1].body)).toEqual({ action: 'unlock' })
    expect(screen.getByText(/Unlocked by Nikita on /)).toBeTruthy()
    for (const radio of screen.getAllByRole('radio')) expect(radio.matches(':disabled')).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: /Generate Prediction/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/predict-outcome'))).toBe(true))
  })

  it('does nothing when the confirmation is declined', async () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('confirm', vi.fn(() => false))
    render(<OutcomePredictionClient clientId="c1" clientName="Example Trading" initialAuto={AUTO} initialPrediction={frozen()} initialFinalisation={FINAL} readiness={READY} />)
    await userEvent.click(screen.getByRole('button', { name: /Unlock/ }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('finalised-banner')).toBeTruthy()
  })
})
