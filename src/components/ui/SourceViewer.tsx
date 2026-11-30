'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, Download, FileText, Minus, Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { AmountSource, PrintedItem } from '@/lib/sources'
import { locateLine, type Box } from '@/lib/pdf/locateLine'
import type { ViewerPage, ViewerPdf } from '@/lib/pdf/viewerPdf'

/**
 * The source viewer: a wide pop-up opened from an amount's ⓘ. Left, how the
 * amount is read (where it is printed, the figure, the lines that make it up,
 * the check, the rule); right, the PDF with the selected line marked. A source
 * without a PDF shows the left column only. The PDF code loads only here.
 */

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
const MOTION_MS = 200
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]

const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** A figure as printed: brackets for a negative, "–" for nil. */
export const printedText = (n: number | null) =>
  n === null || n === 0 ? '–' : n < 0 ? `(${Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` : n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** The pdf link the existing ⓘ panel offers: inline, at the page. */
export const viewHref = (documentId: string, page: number | null) => `/api/admin/documents/${documentId}/download?mode=view&redirect=1${page ? `&page=${page}` : ''}`

interface Item extends PrintedItem {
  id: string
}

interface SourceViewerProps {
  source: AmountSource
  /** The amount as shown ("$172,227"). */
  label: string
  open: boolean
  onClose: () => void
  /** Focus goes back here on close (the ⓘ). */
  returnFocus?: React.RefObject<HTMLElement | null>
  /** "Copy this line" and the existing link, from SourcedAmount. */
  renderCopy?: (text: string) => ReactNode
  renderLink?: () => ReactNode
}

export function SourceViewer(props: SourceViewerProps) {
  const { open, returnFocus } = props
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  // Mount on open; stay mounted while it fades out.
  if (open && !mounted) setMounted(true)

  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => setShown(true))
      return () => cancelAnimationFrame(frame)
    }
    const timer = setTimeout(
      () => {
        setShown(false)
        setMounted(false)
      },
      reducedMotion() ? 0 : MOTION_MS,
    )
    return () => clearTimeout(timer)
  }, [open])

  // Focus back on the ⓘ as soon as it starts closing.
  const wasOpen = useRef(open)
  useEffect(() => {
    if (wasOpen.current && !open) returnFocus?.current?.focus()
    wasOpen.current = open
  }, [open, returnFocus])

  if (!mounted || typeof document === 'undefined') return null
  return createPortal(<ViewerDialog {...props} shown={shown && open} />, document.body)
}

function ViewerDialog({ source, label, onClose, shown, renderCopy, renderLink }: SourceViewerProps & { shown: boolean }) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const hasPdf = source.link?.kind === 'pdf'
  const linkDoc = source.link?.kind === 'pdf' ? source.link : null

  const figures: Item[] = useMemo(() => (source.printed ?? []).map((p, i) => ({ ...p, id: `figure-${i}` })), [source.printed])
  const parts: Item[] = useMemo(() => (source.parts ?? []).map((p, i) => ({ ...p, id: `part-${i}` })), [source.parts])
  const items = useMemo(() => [...figures, ...parts], [figures, parts])
  const [selectedId, setSelectedId] = useState<string | null>(figures[0]?.id ?? null)
  const selected = items.find((i) => i.id === selectedId) ?? null

  const documentId = selected?.source?.documentId ?? linkDoc?.documentId ?? null
  const filename = selected?.source?.filename ?? figures.find((f) => f.source)?.source?.filename ?? null

  // One load per document while open.
  const loads = useRef(new Map<string, Promise<ViewerPdf>>())
  const getPdf = useCallback((id: string) => {
    let p = loads.current.get(id)
    if (!p) {
      p = import('@/lib/pdf/viewerPdf').then((m) => m.loadViewerPdf(id))
      p.catch(() => loads.current.delete(id))
      loads.current.set(id, p)
    }
    return p
  }, [])
  // Free the documents once the viewer has really closed. React Strict Mode (dev) unmounts and
  // remounts at once: a destroy then would leave the remount with a destroyed document.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    const all = loads.current
    return () => {
      mounted.current = false
      setTimeout(() => {
        if (mounted.current) return
        for (const p of all.values()) p.then((pdf) => pdf.destroy()).catch(() => {})
        all.clear()
      }, 0)
    }
  }, [])
  const [pageCount, setPageCount] = useState<number | null>(null)

  // Focus in on open; lock the page behind.
  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? panel.current?.querySelector<HTMLElement>('button[aria-label="Close"]')
    ;(first ?? panel.current)?.focus()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    // Inside a clickable row: keys stay in the viewer.
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key !== 'Tab' || !panel.current) return
    const focusable = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getAttribute('aria-hidden') !== 'true')
    if (focusable.length === 0) {
      e.preventDefault()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && (document.activeElement === first || !panel.current.contains(document.activeElement))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const context = source.context ? source.context.replace(/, /g, ' · ') : null
  const statement = source.context?.split(',')[0]?.trim() || null
  const title = source.from[0] ?? 'Where it comes from'
  const notes = detailLines(source)
  const at = selected?.source ?? null

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center sm:p-4"
      // A portal still bubbles React events to the ⓘ's parents (a clickable row): stop them here.
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      <div
        aria-hidden="true"
        data-testid="source-viewer-backdrop"
        onClick={onClose}
        className={cn('absolute inset-0 bg-black/45 transition-opacity duration-200 motion-reduce:transition-none', shown ? 'opacity-100 ease-out' : 'opacity-0 ease-in')}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={`Where ${label} comes from`}
        aria-describedby={titleId}
        tabIndex={-1}
        className={cn(
          'relative flex flex-col overflow-hidden bg-card text-left text-foreground shadow-2xl focus:outline-none',
          'h-[100dvh] w-screen sm:h-auto sm:rounded-[14px]',
          hasPdf ? 'sm:h-[840px] sm:max-h-[90vh] sm:w-[1360px] sm:max-w-[95vw]' : 'sm:max-h-[90vh] sm:w-[560px] sm:max-w-[95vw]',
          'transition-[opacity,transform] duration-200 motion-reduce:transition-none',
          shown ? 'scale-100 opacity-100 ease-out' : 'scale-[0.97] opacity-0 ease-in',
        )}
      >
        <header className="flex min-h-[72px] flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 pl-5 pr-3 sm:pl-7 sm:pr-5">
          <div className="flex min-w-0 flex-col gap-0.5">
            {context && <p className="text-xs text-muted">{context}</p>}
            <div className="flex flex-wrap items-baseline gap-x-3.5" data-explanation>
              <h2 id={titleId} className="text-xl font-semibold">
                {title}
              </h2>
              <span className="text-xl font-semibold tabular-nums">{label}</span>
            </div>
          </div>
          <div className="flex-1" />
          {source.copy && renderCopy?.(source.copy)}
          {hasPdf && documentId && (
            <a
              href={`/api/admin/documents/${documentId}/download?redirect=1`}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-[13px] text-foreground transition-colors hover:bg-surface"
            >
              <Download className="h-[15px] w-[15px]" aria-hidden="true" />
              Download PDF
            </a>
          )}
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-foreground/70 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className={cn('min-h-0 flex-1', hasPdf ? 'grid grid-rows-[minmax(0,40%)_minmax(0,1fr)] md:grid-cols-[400px_minmax(0,1fr)] md:grid-rows-1' : 'overflow-y-auto')}>
          <div className={cn('flex flex-col gap-6 overflow-y-auto p-6', hasPdf && 'border-b border-border md:border-b-0 md:border-r')}>
            {at && (
              <Section title="Where it's printed">
                <div className="flex gap-3 rounded-[10px] border border-border bg-surface p-3.5">
                  <FileText className="h-7 w-7 flex-none text-destructive" strokeWidth={1.8} aria-hidden="true" />
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="break-all text-[13px] font-medium">{at.filename}</p>
                    <p className="text-xs text-muted">
                      {[statement, `page ${at.page}${pageCount && at.documentId === documentId ? ` of ${pageCount}` : ''}`, at.header ? `column “${at.header}”` : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
              </Section>
            )}

            {figures.length > 0 && (
              <Section title={figures.length > 1 ? 'The printed lines' : 'The figure'}>
                <div className="flex flex-col gap-1.5">
                  {figures.map((f) => (
                    <Pick key={f.id} item={f} strong selectable={hasPdf} selected={f.id === selectedId} onSelect={() => setSelectedId(f.id)} subtitle={`${f.kind ?? 'Printed line'}${f.source ? ` · page ${f.source.page}` : ''}`} />
                  ))}
                </div>
              </Section>
            )}

            {parts.length > 0 && (
              <Section title="Lines that make it up">
                <div className="flex flex-col gap-1.5">
                  {parts.map((p) => (
                    <Pick key={p.id} item={p} selectable={hasPdf && !!p.source} selected={p.id === selectedId} onSelect={() => setSelectedId(p.id)} subtitle={p.source ? `Page ${p.source.page}` : 'Not printed in this column'} />
                  ))}
                </div>
              </Section>
            )}

            {source.check && (
              <div className={cn('flex gap-2.5 rounded-[10px] p-3.5', source.check.ok ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning')} data-explanation>
                {source.check.ok ? <Check className="mt-px h-[18px] w-[18px] flex-none" strokeWidth={2.2} aria-hidden="true" /> : <AlertCircle className="mt-px h-[18px] w-[18px] flex-none" aria-hidden="true" />}
                <div className="flex flex-col gap-1">
                  <p className="text-[13px] font-semibold tabular-nums">{source.check.sum}</p>
                  <p className="text-xs text-foreground/80">{source.check.note}</p>
                </div>
              </div>
            )}

            {source.calculation && (
              <Section title="Calculation">
                <p className="whitespace-pre-line text-[13px] tabular-nums text-foreground/80" data-explanation>
                  {source.calculation}
                </p>
              </Section>
            )}
            {source.rule && (
              <Section title="Rule">
                <p className="text-[13px] text-foreground/80">{source.rule}</p>
              </Section>
            )}

            {(notes.length > 0 || renderLink) && (
              <Section title={figures.length > 0 ? 'Details' : 'Where it comes from'}>
                <div className="flex flex-col gap-1 text-[13px] leading-relaxed text-foreground/80" data-explanation>
                  {notes.map((line, i) => (
                    <p key={i} className="whitespace-pre-line break-words">
                      {line}
                    </p>
                  ))}
                  {renderLink && <div className="pt-1">{renderLink()}</div>}
                </div>
              </Section>
            )}

            {hasPdf && items.length > 0 && <p className="text-xs text-muted">Click any line to find it in the PDF.</p>}
          </div>

          {hasPdf && documentId && (
            <PdfPane
              key={documentId}
              documentId={documentId}
              filename={filename}
              getPdf={getPdf}
              target={selected && selected.source?.documentId === documentId ? selected : null}
              startPage={selected?.source?.page ?? linkDoc?.page ?? 1}
              onPageCount={setPageCount}
            />
          )}
        </div>
      </div>
    </div>
  )
}

/** The `from` lines not already shown as items (notes, the statement, the ATO rows …). */
function detailLines(source: AmountSource): string[] {
  return source.from.slice(1)
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">{title}</h3>
      {children}
    </section>
  )
}

function Pick({ item, subtitle, selectable, selected, onSelect, strong = false }: { item: Item; subtitle: string; selectable: boolean; selected: boolean; onSelect: () => void; strong?: boolean }) {
  const nil = item.amount === null || item.amount === 0
  const body = (
    <>
      <span className="flex min-w-0 flex-col gap-0.5 text-left">
        <span className={cn(strong ? 'text-sm font-semibold' : 'text-[13px] font-medium')}>{item.label}</span>
        <span className="text-xs text-muted">{subtitle}</span>
      </span>
      <span className={cn('tabular-nums', strong ? 'text-sm font-semibold' : 'text-[13px] font-medium', nil && 'text-muted')} data-explanation>
        {printedText(item.amount)}
      </span>
    </>
  )
  const base = 'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5'
  if (!selectable) return <div className={cn(base, 'border-border bg-card')}>{body}</div>
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        base,
        'transition-[background-color,border-color,box-shadow] duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        selected ? 'border-accent bg-accent/10 ring-[3px] ring-accent/15' : 'border-border bg-card hover:border-accent/50',
      )}
    >
      {body}
    </button>
  )
}

// ─── The PDF ──────────────────────────────────────────────────────────────────

type PaneState = { status: 'loading' } | { status: 'ready'; pages: ViewerPage[] } | { status: 'error' }

function PdfPane({
  documentId,
  filename,
  getPdf,
  target,
  startPage,
  onPageCount,
}: {
  documentId: string
  filename: string | null
  getPdf: (id: string) => Promise<ViewerPdf>
  target: Item | null
  startPage: number
  onPageCount: (n: number | null) => void
}) {
  const [state, setState] = useState<PaneState>({ status: 'loading' })
  const [zoom, setZoom] = useState(1)
  const [current, setCurrent] = useState(startPage)
  const scroller = useRef<HTMLDivElement>(null)
  const pageEls = useRef(new Map<number, HTMLDivElement>())

  useEffect(() => {
    let live = true
    getPdf(documentId)
      .then((pdf) => Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.page(i + 1))))
      .then((pages) => {
        if (!live) return
        setState({ status: 'ready', pages })
        onPageCount(pages.length)
      })
      .catch(() => {
        if (live) setState({ status: 'error' })
      })
    return () => {
      live = false
    }
  }, [documentId, getPdf, onPageCount])

  const at = target?.source ?? null
  const pageNo = at?.page ?? startPage
  const pages = state.status === 'ready' ? state.pages : []
  const page = state.status === 'ready' ? (state.pages[pageNo - 1] ?? null) : null
  const location = useMemo(() => {
    const s = target?.source
    return s && page ? locateLine(page.items, { text: s.text, header: s.header, amount: target.amount }) : null
  }, [target, page])

  // Scroll to the selected line (instantly the first time).
  const first = useRef(true)
  useLayoutEffect(() => {
    if (state.status !== 'ready') return
    const box = scroller.current
    const el = pageEls.current.get(pageNo)
    if (!box || !el) return
    const top = el.offsetTop - 24 + (location ? location.row.y * zoom - 160 : 0)
    const behavior: ScrollBehavior = first.current || reducedMotion() ? 'auto' : 'smooth'
    first.current = false
    if (typeof box.scrollTo === 'function') box.scrollTo({ top: Math.max(0, top), behavior })
    else box.scrollTop = Math.max(0, top)
  }, [state.status, pageNo, location, zoom])

  function onScroll() {
    const box = scroller.current
    if (!box) return
    const mark = box.scrollTop + box.clientHeight / 3
    let n = 1
    for (const [k, el] of pageEls.current) if (el.offsetTop <= mark && k > n) n = k
    setCurrent(n)
  }

  const zoomIndex = ZOOMS.indexOf(zoom)
  const missed = at && ((state.status === 'ready' && !location) || state.status === 'error')

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className="flex h-12 flex-none items-center gap-3 border-b border-border px-4 text-[13px]">
        <p className="min-w-0 truncate text-foreground/80">{filename ?? 'PDF'}</p>
        <div className="flex-1" />
        {state.status === 'ready' && (
          <p className="whitespace-nowrap text-muted" aria-live="polite">
            Page {current} of {pages.length}
          </p>
        )}
        <div className="h-5 w-px bg-border" />
        <button type="button" aria-label="Zoom out" disabled={zoomIndex <= 0} onClick={() => setZoom(ZOOMS[zoomIndex - 1])} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-foreground/70 hover:bg-surface disabled:opacity-40">
          <Minus className="h-4 w-4" aria-hidden="true" />
        </button>
        <p className="w-11 text-center tabular-nums text-foreground/80">{Math.round(zoom * 100)}%</p>
        <button type="button" aria-label="Zoom in" disabled={zoomIndex >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[zoomIndex + 1])} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-foreground/70 hover:bg-surface disabled:opacity-40">
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {missed && at && (
        <div role="status" className="mx-4 mt-4 flex flex-none gap-2.5 rounded-[10px] border border-warning/50 bg-warning/10 px-3.5 py-3 text-[13px] text-foreground">
          <AlertCircle className="mt-px h-[18px] w-[18px] flex-none text-warning" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <p className="font-semibold">This line couldn&apos;t be marked on the page.</p>
            <p>
              It&apos;s printed on page {at.page}
              {at.header ? <>, column “{at.header}”</> : null}. Look for “{at.text}”.
            </p>
            {state.status === 'error' && (
              <a href={viewHref(documentId, at.page)} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent/80">
                Open the PDF
              </a>
            )}
          </div>
        </div>
      )}
      {!at && state.status === 'error' && (
        <div role="status" className="mx-4 mt-4 flex flex-none gap-2.5 rounded-[10px] border border-warning/50 bg-warning/10 px-3.5 py-3 text-[13px]">
          <AlertCircle className="mt-px h-[18px] w-[18px] flex-none text-warning" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <p className="font-semibold">The PDF couldn&apos;t be shown here.</p>
            <a href={viewHref(documentId, startPage)} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent/80">
              Open the PDF
            </a>
          </div>
        </div>
      )}

      <div ref={scroller} onScroll={onScroll} className="relative mt-0 flex min-h-0 flex-1 flex-col items-center gap-4 overflow-auto bg-surface p-6" data-testid="source-viewer-pdf">
        {state.status === 'loading' && <p className="py-10 text-[13px] text-muted">Loading the PDF…</p>}
        {pages.map((p) => (
          <PageView
            key={p.number}
            page={p}
            zoom={zoom}
            mark={p.number === pageNo ? location : null}
            markKey={target?.id ?? ''}
            setEl={(el) => {
              if (el) pageEls.current.set(p.number, el)
              else pageEls.current.delete(p.number)
            }}
          />
        ))}
      </div>
    </div>
  )
}

function PageView({ page, zoom, mark, markKey, setEl }: { page: ViewerPage; zoom: number; mark: { row: Box; cell: Box | null } | null; markKey: string; setEl: (el: HTMLDivElement | null) => void }) {
  const wrap = useRef<HTMLDivElement | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  // Without IntersectionObserver (old browsers, tests): draw at once.
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')

  // Draw only pages near the view.
  useEffect(() => {
    const el = wrap.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!visible || !canvas.current) return
    page.render(canvas.current, zoom).catch(() => {})
  }, [visible, zoom, page])

  const w = page.width * zoom
  const h = page.height * zoom
  return (
    <div
      ref={(el) => {
        wrap.current = el
        setEl(el)
      }}
      data-page={page.number}
      className="relative flex-none bg-white shadow-[0_1px_3px_rgba(0,0,0,0.12)]"
      style={{ width: w, height: h }}
    >
      <canvas ref={canvas} aria-label={`Page ${page.number}`} role="img" style={{ width: w, height: h }} className="block" />
      {mark && <Marks key={markKey} mark={mark} zoom={zoom} />}
    </div>
  )
}

/** The row lightly shaded, the amount outlined; fades in. */
function Marks({ mark, zoom }: { mark: { row: Box; cell: Box | null }; zoom: number }) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOn(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  const pad = (b: Box, px: number, py: number) => ({ left: (b.x - px) * zoom, top: (b.y - py) * zoom, width: (b.width + 2 * px) * zoom, height: (b.height + 2 * py) * zoom })
  return (
    <div className={cn('pointer-events-none absolute inset-0 transition-opacity duration-200 ease-out motion-reduce:transition-none', on ? 'opacity-100' : 'opacity-0')} data-testid="source-viewer-mark">
      <div className="absolute rounded-[3px] bg-warning/25 mix-blend-multiply" style={pad(mark.row, 6, 3)} />
      {mark.cell && <div className="absolute rounded-[3px] bg-warning/30 ring-2 ring-warning mix-blend-multiply" style={pad(mark.cell, 4, 2)} />}
    </div>
  )
}
