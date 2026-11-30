'use client'

import { useContext, useRef, useState } from 'react'
import Link from 'next/link'
import { Copy, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { AmountSource, SourceLink } from '@/lib/sources'
import { SourceViewer } from './SourceViewer'
import { SourceEditorContext } from './SourceEditor'

const AUD = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' })
const AUD_WHOLE = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 })

interface SourcedAmountProps {
  /** The amount; null shows a dash. */
  value: number | null
  /** Where it comes from. Required: an amount without a source is a bug (warned in development, failed by tests). */
  source: AmountSource | null | undefined
  /** How to show it; whole dollars by default, cents with `cents`. */
  format?: (value: number) => string
  /** The amount already formatted (from a server component, which cannot pass `format`). */
  text?: string
  cents?: boolean
  className?: string
}

/**
 * Every dollar amount on the SBR pages, with an ⓘ that says where it comes
 * from: the document, statement, period, page and printed line (or the ATO
 * account rows), the reading rule applied, the sum with the actual numbers
 * for a calculated amount, and a way to see it — "Open PDF at this page",
 * "Show the ATO rows", "Confirm key figures". Click for the source viewer (SourceViewer.tsx), with the PDF when there is one.
 *
 * Marked `data-sourced` so a test can check that
 * no amount on a page is shown without one (test/sourcedAmounts.ts).
 */
export function SourcedAmount({ value, source, format, text: preformatted, cents = false, className }: SourcedAmountProps) {
  const text = preformatted ?? (value === null ? '—' : format ? format(value) : (cents ? AUD : AUD_WHOLE).format(value))
  if (!source && process.env.NODE_ENV !== 'production') {
    console.warn(`[SourcedAmount] ${text} is shown without a source: say where it comes from.`)
  }
  return (
    <span className={cn('inline-flex items-baseline gap-0.5 whitespace-nowrap', className)} data-sourced={source ? 'yes' : 'missing'}>
      <span className={cn(!source && 'underline decoration-destructive decoration-dashed')}>{text}</span>
      {source && <SourceButton source={source} label={text} />}
    </span>
  )
}

/**
 * The ⓘ: a click opens the source viewer; nothing on hover. For an amount shown some other way too (a typed input, a tile heading).
 * An editable key figure (source.edit, on a page that provides a SourceEditor) is opened by the page, which holds the viewer, so it
 * stays open when a reload turns this cell into a "—" and this ⓘ unmounts. Any other amount keeps its viewer here.
 */
export function SourceButton({ source, label }: { source: AmountSource; label: string }) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const editor = useContext(SourceEditorContext)
  const lifted = !!editor && !!source.edit
  const renderCopy = (text: string) => <CopyLine text={text} framed />
  const renderLink = source.link ? () => <SourceLinkView link={source.link!} /> : undefined

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={`Where ${label} comes from`}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-figure-source={source.edit ? `${source.edit.meaning}|${source.edit.column}` : undefined}
        onClick={(e) => {
          // Inside a clickable row or a link: the ⓘ only opens the viewer.
          e.preventDefault()
          e.stopPropagation()
          if (lifted) editor.open({ source, label, opener: button.current, renderCopy, renderLink })
          else setOpen(true)
        }}
        className="no-print inline-flex h-3.5 w-3.5 shrink-0 translate-y-[1px] items-center justify-center rounded-full text-foreground/35 transition-colors hover:text-accent focus-visible:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Info className="h-3 w-3" aria-hidden="true" />
      </button>
      {!lifted && <SourceViewer source={source} label={label} open={open} onClose={() => setOpen(false)} returnFocus={button} renderCopy={renderCopy} renderLink={renderLink} />}
    </>
  )
}

/** The panel's contents; also used where the source is shown inline (the PDF). */
export function SourceBody({ source }: { source: AmountSource }) {
  return (
    <>
      {source.from.map((line, i) => (
        <p key={i} className={i === 0 ? 'font-medium text-foreground' : 'text-foreground/70'}>
          {line}
        </p>
      ))}
      {source.rule && <p className="text-foreground/70">Rule: {source.rule}</p>}
      {source.calculation && <p className="whitespace-pre-line tabular-nums text-foreground/70">{source.calculation}</p>}
      {(source.link || source.copy) && (
        <div className="flex flex-wrap items-center gap-3">
          {source.link && <SourceLinkView link={source.link} />}
          {source.copy && <CopyLine text={source.copy} />}
        </div>
      )}
    </>
  )
}

/** "Copy this line": the printed line exactly as printed, to search the PDF or the ATO export with. */
function CopyLine({ text, framed = false }: { text: string; framed?: boolean }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        } catch {
          // The browser refused; nothing else to do.
        }
      }}
      className={
        framed
          ? 'no-print inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-[13px] text-foreground transition-colors hover:bg-surface'
          : 'no-print text-accent hover:text-accent/80'
      }
    >
      {framed && <Copy className="h-[15px] w-[15px]" aria-hidden="true" />}
      {done ? 'Copied' : 'Copy this line'}
    </button>
  )
}

function SourceLinkView({ link }: { link: SourceLink }) {
  if (link.kind === 'href') {
    return (
      <Link href={link.href} className="inline-block text-accent hover:text-accent/80">
        {link.label}
      </Link>
    )
  }
  // A plain link (no pop-up for a blocker to stop): the route redirects to a
  // signed link, a few minutes long, shown inline at the page.
  const href = `/api/admin/documents/${link.documentId}/download?mode=view&redirect=1${link.page ? `&page=${link.page}` : ''}`
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent/80">
      {link.label ?? (link.page ? 'Open PDF at this page' : 'Open the PDF')}
    </a>
  )
}
