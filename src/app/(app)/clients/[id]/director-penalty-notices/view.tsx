import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { AlertTriangle, ArrowLeft } from 'lucide-react'
import { getSupabaseServerClient } from '@/lib/supabase/server'
import { readDirectors } from '@/lib/clients/companyDetails'
import { Badge } from '@/components/ui/Badge'
import { DpnExportButtons } from '@/components/admin/dpn/DpnExportButtons'
import { DpnNoticeList } from '@/components/admin/dpn/DpnNoticeList'
import { buildDpnPanel, formatCents, sydneyToday } from '@/lib/dpn/view'
import { directorNameMatches } from '@/lib/dpn/checks'
import { DPN_PARSER_VERSION } from '@/lib/dpn/stored'
import { readAndStoreNotice } from '@/lib/dpn/store'
import {
  DPN_EXPORT_SOURCE_NOTE,
  DPN_TABLE_LEGEND,
  amountHeadings,
  columnLabels,
  describeDaysLeft,
  formatIsoDate,
  isUrgent,
  summariseNotices,
  typeLabel,
  type DpnSummary,
  type SummaryNotice,
} from '@/lib/dpn/summary'
import type { DpnAmounts } from '@/lib/dpn/types'
import { SourcedAmount } from '@/components/ui/SourcedAmount'
import type { AmountSource } from '@/lib/sources'
import { clientBase, sharedPageRedirect, type ClientPageView } from '@/lib/clients/workspace'
import { loadNoticeAccount } from '@/lib/dpn/noticeAccount'
import { VerifiedBadge } from '@/components/admin/ica/IcaParts'

/** A figure printed on one notice: its PDF, and the column it is in. */
function noticeSource(n: SummaryNotice, column: string, cents: number): AmountSource {
  return {
    from: [
      `${column}: ${formatCents(cents)}`,
      `${typeLabel(n.type)} director penalty notice to ${n.directorName}, issued ${formatIsoDate(n.issuedOn)}${n.reference ? `, reference ${n.reference}` : ''} — ${n.filename}.`,
      n.source === 'manual' ? 'Entered by staff from the notice.' : 'Read from the notice: the total of its column, every period on it.',
    ],
    link: { kind: 'pdf', documentId: n.documentId, page: 1, label: 'Open the notice' },
  }
}

/** A total over notices: which notices, and the sum. */
function totalSource(what: string, notices: SummaryNotice[], key: keyof DpnAmounts, total: number, rule: string): AmountSource {
  return {
    from: [what, ...notices.map((n) => `${typeLabel(n.type)} notice issued ${formatIsoDate(n.issuedOn)} (${n.filename}): ${formatCents(n.totals[key])}`)],
    rule,
    calculation: `= ${formatCents(total)}`,
  }
}

const EACH_PERIOD_ONCE = 'Each period counted once: a period on two notices (one per director, or a newer notice) is added once.'

/**
 * A client's director penalty notices in one place: what the company owes by
 * type, each notice with its deadline, and what each director is personally
 * liable for. Figures are the notices' own; labels follow their wording.
 */
export async function DirectorPenaltyNoticesView({ id, workspace }: ClientPageView) {
  const base = clientBase(id, workspace)
  const supabase = getSupabaseServerClient()

  const { data: client } = await supabase.from('clients').select('*, cvl_cases(removed_at)').eq('id', id).single()
  if (!client) notFound()
  // An archived file is read in the Archive; a file in the other workspace
  // opens this page there.
  const elsewhere = sharedPageRedirect(client, workspace, '/director-penalty-notices')
  if (elsewhere) redirect(elsewhere)

  const [{ data: docs }, { data: initialNoticeRows }, { data: company }] = await Promise.all([
    supabase
      .from('documents')
      .select('id, original_filename, file_path')
      .eq('client_id', id)
      .eq('doc_category', 'director_penalty_notices')
      .order('uploaded_at', { ascending: false }),
    supabase.from('director_penalty_notices').select('*').eq('client_id', id),
    supabase.from('company_details').select('acn_number, directors').eq('client_id', id).maybeSingle(),
  ])

  // Re-read any automatically parsed notice from an older parser version (e.g. SGC notices stored before v3).
  let noticeRows = initialNoticeRows ?? []
  const byDoc = new Map(noticeRows.map((r) => [r.document_id, r]))
  const staleDocs = (docs ?? []).filter((d) => {
    if (!d.file_path) return false
    const row = byDoc.get(d.id)
    return !row || (row.source === 'parsed' && (row.parser_version ?? 0) < DPN_PARSER_VERSION)
  })
  if (staleDocs.length > 0) {
    await Promise.all(staleDocs.map((d) => readAndStoreNotice(supabase, { id: d.id, client_id: id, file_path: d.file_path! })))
    const { data: refreshed } = await supabase.from('director_penalty_notices').select('*').eq('client_id', id)
    if (refreshed) noticeRows = refreshed
  }

  const todayIso = sydneyToday()
  const panel = buildDpnPanel({
    documents: (docs ?? []).map((d) => ({ id: d.id, originalFilename: d.original_filename })),
    noticeRows: noticeRows ?? [],
    client,
    file: { acn: company?.acn_number ?? null, directors: readDirectors(company?.directors) },
    todayIso,
    // Each notice checked against the verified ATO account (dpn/proof.ts).
    account: await loadNoticeAccount(supabase, id).catch(() => null),
  })
  const summary = summariseNotices(panel.notices, todayIso)
  const meta = { clientName: client.name, asAtIso: todayIso }

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <Link
        href={base}
        className="mb-4 inline-flex items-center gap-1.5 text-xs text-foreground/40 transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to client
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Director penalty notices</h1>
          <p className="mt-1 text-sm text-foreground/50">
            {client.name} · as at {formatIsoDate(todayIso)}
          </p>
        </div>
        {summary.notices.length > 0 && <DpnExportButtons summary={summary} meta={meta} />}
      </div>

      {panel.notices.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-foreground/50">
          {panel.noneIssued
            ? `No director penalty notice has been issued (ticked by ${panel.noneIssued.by}).`
            : 'No director penalty notices uploaded.'}
        </div>
      ) : (
        <div className="space-y-8">
          {summary.notices.length > 0 && (
            <>
              <CompanyTotals summary={summary} />
              <NoticesTable notices={summary.notices} />
              <DirectorTotals summary={summary} />
            </>
          )}
          <section aria-labelledby="dpn-files-heading">
            <SectionTitle id="dpn-files-heading">Notices on file</SectionTitle>
            <p className="-mt-2 mb-3 text-xs text-foreground/50">
              Each uploaded notice: how it was read, anything to check, and reading it again or entering it by hand.
              {summary.waiting.length > 0 &&
                ` ${summary.waiting.length} ${summary.waiting.length === 1 ? 'is' : 'are'} not in the totals yet.`}
            </p>
            <DpnNoticeList clientId={id} notices={panel.notices} todayIso={todayIso} />
          </section>
          <p className="text-xs text-foreground/40">{DPN_EXPORT_SOURCE_NOTE}</p>
        </div>
      )}
    </div>
  )
}

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mb-3 text-sm font-semibold text-foreground">
      {children}
    </h2>
  )
}

/** What the company owes, by type, each period counted once. */
function CompanyTotals({ summary }: { summary: DpnSummary }) {
  const current = summary.notices.filter((n) => n.standing === 'current')
  const of = (type: string) => current.filter((n) => n.type === type)
  // A type whose current notice is not proven (dpn/proof.ts): its totals wait, "Being prepared".
  const held = new Set(current.filter((n) => n.proof?.status !== 'verified').map((n) => n.type))
  const badges = ['Notice adds up', 'Matches the ATO account'].filter((b) => current.length > 0 && current.every((n) => n.proof?.badges.includes(b)))
  return (
    <section aria-labelledby="dpn-company-heading">
      <SectionTitle id="dpn-company-heading">What the company owes, by type</SectionTitle>
      {badges.length > 0 && (
        <div className="-mt-1 mb-3">
          <VerifiedBadge text={badges.join(' · ')} />
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {summary.companyByType.map((t) => {
          const labels = columnLabels(t.type, t.earliestDeadline)
          if (held.has(t.type)) {
            return (
              <div key={t.type} className="rounded-xl border border-border bg-card p-4">
                <h3 className="text-sm font-semibold text-foreground">{typeLabel(t.type)}</h3>
                <p className="mt-3 text-sm text-foreground/60">Being prepared: the notice is listed below as printed.</p>
              </div>
            )
          }
          return (
            <div key={t.type} className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">{typeLabel(t.type)}</h3>
                <span className="text-xs text-foreground/40">
                  {t.periods} period{t.periods === 1 ? '' : 's'}, each counted once
                </span>
              </div>
              <dl className="mt-3 space-y-2 text-sm">
                <AmountLine label={labels.column3} value={t.totals.column3} strong source={totalSource(`${typeLabel(t.type)}: ${labels.column3}`, of(t.type), 'column3', t.totals.column3, EACH_PERIOD_ONCE)} />
                <AmountLine label={labels.column4} value={t.totals.column4} source={totalSource(`${typeLabel(t.type)}: ${labels.column4}`, of(t.type), 'column4', t.totals.column4, EACH_PERIOD_ONCE)} />
                <AmountLine label={labels.column5} value={t.totals.column5} source={totalSource(`${typeLabel(t.type)}: ${labels.column5}`, of(t.type), 'column5', t.totals.column5, EACH_PERIOD_ONCE)} />
                <AmountLine label={labels.column2} value={t.totals.column2} muted source={totalSource(`${typeLabel(t.type)}: ${labels.column2}`, of(t.type), 'column2', t.totals.column2, EACH_PERIOD_ONCE)} />
              </dl>
            </div>
          )
        })}
      </div>
      {summary.companyByType.length > 1 && held.size === 0 && (
        <p className="mt-3 text-sm text-foreground/80">
          All types:{' '}
          <span className="font-semibold tabular-nums">
            <SourcedAmount
              value={summary.company.column3 / 100}
              text={formatCents(summary.company.column3)}
              source={{
                from: ['Unpaid, all types'],
                calculation: `${summary.companyByType.map((t) => `${typeLabel(t.type)} ${formatCents(t.totals.column3)}`).join(' + ')} = ${formatCents(summary.company.column3)}`,
                rule: EACH_PERIOD_ONCE,
              }}
            />
          </span>{' '}
          unpaid
        </p>
      )}
    </section>
  )
}

function AmountLine({ label, value, strong, muted, source }: { label: string; value: number; strong?: boolean; muted?: boolean; source: AmountSource }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className={muted ? 'text-foreground/50' : 'text-foreground/70'}>{label}</dt>
      <dd
        className={`shrink-0 tabular-nums ${strong ? 'text-base font-semibold text-foreground' : muted ? 'text-foreground/50' : 'text-foreground'}`}
      >
        <SourcedAmount value={value / 100} text={formatCents(value)} source={source} />
      </dd>
    </div>
  )
}

const AMOUNT_KEYS: (keyof DpnAmounts)[] = ['column2', 'column3', 'column4', 'column5']

/** Amount headings as the notices print them: long, so they wrap above the figures. */
function AmountHeaders({ headings }: { headings: Record<keyof DpnAmounts, string> }) {
  return (
    <>
      {AMOUNT_KEYS.map((key) => (
        <th key={key} className="min-w-[9rem] px-3 py-2 text-right align-bottom font-medium leading-snug">
          {headings[key]}
        </th>
      ))}
    </>
  )
}

function NoticesTable({ notices }: { notices: SummaryNotice[] }) {
  const headings = amountHeadings(notices.map((n) => n.type))
  return (
    <section aria-labelledby="dpn-notices-heading">
      <SectionTitle id="dpn-notices-heading">Notices</SectionTitle>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[1180px] text-sm">
          <thead>
            <tr className="border-b border-border text-left align-bottom text-xs text-foreground/50">
              <th className="px-3 py-2 font-medium">Standing</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Director</th>
              <th className="px-3 py-2 font-medium">Issued</th>
              <th className="px-3 py-2 font-medium">Deadline</th>
              <th className="px-3 py-2 font-medium">Reference</th>
              <AmountHeaders headings={headings} />
              <th className="px-3 py-2 font-medium">How read</th>
            </tr>
          </thead>
          <tbody>
            {notices.map((n) => {
              const history = n.standing === 'history'
              return (
                <tr key={n.documentId} className={`border-b border-border last:border-0 ${history ? 'text-foreground/50' : 'text-foreground/90'}`}>
                  <td className="px-3 py-2">
                    <Badge variant={history ? 'muted' : 'accent'}>{history ? 'History' : 'Current'}</Badge>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{typeLabel(n.type)}</td>
                  <td className="px-3 py-2">{n.directorName}</td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{formatIsoDate(n.issuedOn)}</td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                    {formatIsoDate(n.deadline)}
                    {!history && (
                      <span
                        className={`ml-1.5 text-xs ${isUrgent(n.daysLeft) ? 'font-semibold text-destructive' : 'text-foreground/50'}`}
                      >
                        {describeDaysLeft(n.daysLeft, n.deadline)}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-foreground/60">{n.reference ?? '—'}</td>
                  {AMOUNT_KEYS.map((key) => (
                    <td key={key} className={`px-3 py-2 text-right tabular-nums ${key === 'column3' ? 'font-medium' : ''}`}>
                      <SourcedAmount value={n.totals[key] / 100} text={formatCents(n.totals[key])} source={noticeSource(n, headings[key], n.totals[key])} />
                    </td>
                  ))}
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <Badge variant={n.source === 'manual' ? 'accent' : 'muted'}>
                        {n.source === 'manual' ? 'Entered manually' : 'Read automatically'}
                      </Badge>
                      {(n.needsReview || n.issues.length > 0) && (
                        <span title={n.issues.join('\n')} className="text-warning">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">Needs checking: {n.issues.join(' ')}</span>
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-foreground/40">{DPN_TABLE_LEGEND.join(' ')}</p>
    </section>
  )
}

function DirectorTotals({ summary }: { summary: DpnSummary }) {
  const current = summary.notices.filter((n) => n.standing === 'current')
  const theirs = (director: string, type?: string) =>
    current.filter((n) => directorNameMatches(director, n.directorName) && (!type || n.type === type))
  const headings = amountHeadings(summary.directors.flatMap((d) => d.byType.map((t) => t.type)))
  return (
    <section aria-labelledby="dpn-directors-heading">
      <SectionTitle id="dpn-directors-heading">
        By director (current notices)
        {summary.directors.length > 1 && (
          <span className="ml-2 font-normal text-foreground/50">· {summary.directors.length} directors</span>
        )}
      </SectionTitle>
      <p className="-mt-2 mb-3 text-xs text-foreground/50">
        Each director receives their own notices and may be personally liable for different amounts. Company totals above count each period once.
      </p>
      <div className="space-y-4">
        {summary.directors.map((d) => {
          const mine = theirs(d.directorName)
          const held = mine.some((n) => n.proof?.status !== 'verified')
          return (
            <div key={d.directorName} className="overflow-x-auto rounded-xl border border-border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-foreground">{d.directorName}</h3>
                  <Badge variant="muted">
                    {mine.length} current {mine.length === 1 ? 'notice' : 'notices'}
                  </Badge>
                </div>
                {!held && (
                  <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                    <span className="text-foreground/70">
                      Unpaid:{' '}
                      <strong className="text-foreground">
                        <SourcedAmount
                          value={d.overall.column3 / 100}
                          text={formatCents(d.overall.column3)}
                          source={totalSource(`${d.directorName}, all types: ${headings.column3}`, mine, 'column3', d.overall.column3, 'Their own current notices, each period once.')}
                        />
                      </strong>
                    </span>
                    {d.overall.column5 > 0 && (
                      <span className="text-destructive">
                        Stays with director unless paid:{' '}
                        <strong>
                          <SourcedAmount
                            value={d.overall.column5 / 100}
                            text={formatCents(d.overall.column5)}
                            source={totalSource(`${d.directorName}, all types: ${headings.column5}`, mine, 'column5', d.overall.column5, 'Their own current notices, each period once.')}
                          />
                        </strong>
                      </span>
                    )}
                  </div>
                )}
              </div>
              {held ? (
                <p className="px-4 py-3 text-sm text-foreground/60">
                  Being prepared: a current notice for {d.directorName} is not proven yet, and is listed below as printed.
                </p>
              ) : (
                <table className="w-full min-w-[780px] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left align-bottom text-xs text-foreground/50">
                      <th className="px-3 py-2 font-medium">Type</th>
                      <AmountHeaders headings={headings} />
                    </tr>
                  </thead>
                  <tbody>
                    {d.byType.map((t) => (
                      <tr key={`${d.directorName}-${t.type}`} className="border-b border-border last:border-0">
                        <td className="px-3 py-2">{typeLabel(t.type)}</td>
                        {AMOUNT_KEYS.map((key) => (
                          <td key={key} className="px-3 py-2 text-right tabular-nums">
                            <SourcedAmount
                              value={t.totals[key] / 100}
                              text={formatCents(t.totals[key])}
                              source={totalSource(`${d.directorName}, ${typeLabel(t.type)}: ${headings[key]}`, theirs(d.directorName, t.type), key, t.totals[key], 'Their own current notices, each period once.')}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                    {d.byType.length > 1 && (
                      <tr key={`${d.directorName}-all`} className="border-t border-border bg-surface/30 font-medium">
                        <td className="px-3 py-2">All types</td>
                        {AMOUNT_KEYS.map((key) => (
                          <td key={key} className="px-3 py-2 text-right tabular-nums">
                            <SourcedAmount
                              value={d.overall[key] / 100}
                              text={formatCents(d.overall[key])}
                              source={totalSource(`${d.directorName}, all types: ${headings[key]}`, mine, key, d.overall[key], 'Their own current notices, each period once.')}
                            />
                          </td>
                        ))}
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
