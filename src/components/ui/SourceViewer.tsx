'use client'

import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, Download, FileText, Loader2, Minus, Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { AmountSource, PrintedCandidate, PrintedItem } from '@/lib/sources'
import { locateLine, type Box } from '@/lib/pdf/locateLine'
import type { ViewerPage, ViewerPdf } from '@/lib/pdf/viewerPdf'
import { Button } from './Button'
import { Dropdown } from './Dropdown'
import { SourceEditorContext, type EditOutcome } from './SourceEditor'

/**
 * The source viewer: a wide pop-up opened from an amount's ⓘ. Left, how the
 * amount is read (where it is printed, the figure, the lines that make it up,
 * the check, the rule); right, the PDF with the selected line marked. A source
 * without a PDF shows the left column only. The PDF code loads only here.
 *
 * A key figure (source.edit, on a page that provides a SourceEditor) is also fixed here: remove one of
 * its printed lines, add a line from the PDF or a possible line, switch to another statement PDF.
 * Every other amount stays read-only.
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
  /** The comparison row this line is (a key figure's viewer only). */
  rowKey?: string | null
}

/** Ids that survive a line being removed: the document, page and printed line (the nth when it repeats). */
function withIds(list: PrintedItem[], prefix: string): Item[] {
  const seen = new Map<string, number>()
  return list.map((p) => {
    const base = `${prefix}:${p.source ? `${p.source.documentId}:${p.source.page}:${p.source.text}` : p.label}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    return { ...p, id: n ? `${base}#${n}` : base }
  })
}

interface SourceViewerProps {
  source: AmountSource
  /** The amount as shown ("$172,227"). */
  label: string
  open: boolean
  onClose: () => void
  /** Focus goes back here on close (the ⓘ); a function when the element is found only then (the ⓘ may be gone). */
  returnFocus?: React.RefObject<HTMLElement | null> | (() => HTMLElement | null)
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
    if (wasOpen.current && !open) (typeof returnFocus === 'function' ? returnFocus() : returnFocus?.current)?.focus()
    wasOpen.current = open
  }, [open, returnFocus])

  if (!mounted || typeof document === 'undefined') return null
  return createPortal(<ViewerDialog {...props} shown={shown && open} />, document.body)
}

function ViewerDialog({ source: shownSource, label: shownLabel, onClose, shown, renderCopy, renderLink }: SourceViewerProps & { shown: boolean }) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const editor = useContext(SourceEditorContext)
  // After a change: the figure as the server worked it out, shown before the page reloads.
  const [live, setLive] = useState<EditOutcome | null>(null)
  const source = live?.source ?? shownSource
  const label = live?.amount ?? shownLabel
  // An editable figure keeps its PDF after its last line is removed, so the right line can be added from it.
  const shownPdf = source.link?.kind === 'pdf' ? source.link : null
  const lastPdf = useRef(shownPdf)
  if (shownPdf) lastPdf.current = shownPdf
  const linkDoc = shownPdf ?? (source.edit ? lastPdf.current : null)
  const hasPdf = !!linkDoc
  const editMeaning = source.edit?.meaning
  const editColumn = source.edit?.column
  const edit = useMemo(() => (editMeaning && editColumn ? { meaning: editMeaning, column: editColumn } : null), [editMeaning, editColumn])
  const editState = useMemo(() => (editor && edit ? (live?.state ?? editor.state(edit)) : null), [editor, edit, live])

  const figures: Item[] = useMemo(() => {
    const list = withIds(source.printed ?? [], 'figure')
    return editor && editState ? list.map((f) => ({ ...f, rowKey: f.source ? editor.rowKeyOf(f.source) : null })) : list
  }, [source.printed, editor, editState])
  const parts: Item[] = useMemo(() => withIds(source.parts ?? [], 'part'), [source.parts])
  const items = useMemo(() => [...figures, ...parts], [figures, parts])
  const [selectedId, setSelectedId] = useState<string | null>(figures[0]?.id ?? null)
  const selected = items.find((i) => i.id === selectedId) ?? figures[0] ?? null
  // A statement picked in the PDF's own list; until then the PDF follows the selected line.
  const [pickedDoc, setPickedDoc] = useState<string | null>(null)

  const selectionDoc = selected?.source?.documentId ?? linkDoc?.documentId ?? null
  const documentId = pickedDoc ?? selectionDoc
  const documents = useMemo(() => {
    const all = editor && edit ? editor.documents() : []
    const current = selected?.source ?? null
    return current && !all.some((d) => d.id === current.documentId) ? [{ id: current.documentId, filename: current.filename }, ...all] : all
  }, [editor, edit, selected])
  const filename = documents.find((d) => d.id === documentId)?.filename ?? selected?.source?.filename ?? figures.find((f) => f.source)?.source?.filename ?? null
  const startPage = documentId === selectionDoc ? (selected?.source?.page ?? linkDoc?.page ?? 1) : 1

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

  // Fixing the figure: one change at a time, each confirmed first, each answered with the new figure.
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')
  async function run(key: string, job: () => Promise<EditOutcome>, done: string) {
    setBusy(key)
    setProblem(null)
    setAnnounce('')
    try {
      setLive(await job())
      setAnnounce(done)
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Could not save the change')
    } finally {
      setBusy(null)
    }
  }
  // A change can remove the button that had focus (a −); keep focus in the pop-up so Escape and Tab still work.
  useEffect(() => {
    if (live && panel.current && !panel.current.contains(document.activeElement)) panel.current.focus()
  }, [live])
  const figureName = editState?.figure ?? ''
  function remove(rowKey: string, name: string) {
    if (!editor || !edit || !editState || busy) return
    // Removes straight away, the last line too (the figure is then "not printed"), no confirm (the owner, 30 Nov 2026); "+ Add" in the PDF puts it back.
    void run(`remove:${rowKey}`, () => editor.remove(edit, rowKey), `Removed “${name}” from ${figureName}.`)
  }
  function add(rowKey: string, name: string) {
    if (!editor || !edit || !editState || busy) return
    // Adds straight away, no confirm (the owner, 30 Nov 2026); "−" takes it out again.
    const done = editState.multiple ? `Added “${name}” to ${figureName}.` : `Used “${name}” as ${figureName}.`
    void run(`add:${rowKey}`, () => editor.add(edit, rowKey), done)
  }
  function use(rowKey: string, name: string) {
    if (!editor || !edit || busy) return
    void run(`use:${rowKey}`, () => editor.add(edit, rowKey), `Added “${name}” to ${figureName}.`)
  }
  function notLoan(rowKey: string, name: string) {
    if (!editor || !edit || busy) return
    void run(`dismiss:${rowKey}`, () => editor.dismiss(edit, rowKey), `“${name}” is not a loan account.`)
  }
  function select(id: string) {
    setSelectedId(id)
    setPickedDoc(null)
  }
  const included = useMemo(() => new Set((editState?.lines ?? []).map((l) => l.rowKey)), [editState])
  const candidates = useMemo(() => (editor && edit ? editor.candidates(edit) : []), [editor, edit])
  const tools: RowTools | null = editState ? { figure: figureName, multiple: editState.multiple, candidates, included, busy, onAdd: add, onRemove: remove } : null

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
          hasPdf ? 'sm:h-[840px] sm:max-h-[90vh] sm:w-[1600px] sm:max-w-[95vw]' : 'sm:max-h-[90vh] sm:w-[560px] sm:max-w-[95vw]',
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

        <div className={cn('min-h-0 flex-1', hasPdf ? 'grid grid-rows-[minmax(0,40%)_minmax(0,1fr)] md:grid-cols-[440px_minmax(0,1fr)] md:grid-rows-1' : 'overflow-y-auto')}>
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

            {figures.length === 0 && editState && (
              <Section title="The printed lines">
                <p className="text-[13px] text-foreground/80" data-testid="no-lines">
                  {editState.lines.length === 0
                    ? `No line is used for this figure now.${hasPdf ? ' Point at a line in the PDF to add it.' : ''}`
                    : 'No line of this figure is printed for this period.'}
                </p>
              </Section>
            )}

            {figures.length > 0 && (
              <Section title={figures.length > 1 || editState ? 'The printed lines' : 'The figure'}>
                <div className="flex flex-col gap-1.5">
                  {figures.map((f, i) => (
                    <div key={f.id} className="flex flex-col gap-1.5">
                      {f.group && f.group !== figures[i - 1]?.group && <p className={cn('text-xs font-medium text-foreground/80', i > 0 && 'pt-1.5')}>{f.group}</p>}
                      <div className="flex items-stretch gap-1.5">
                        <div className="min-w-0 flex-1">
                          <Pick item={f} strong selectable={hasPdf} selected={f.id === selected?.id} onSelect={() => select(f.id)} subtitle={`${f.kind ?? 'Printed line'}${f.source ? ` · page ${f.source.page}` : ''}`} />
                        </div>
                        {editState && f.rowKey && included.has(f.rowKey) && (
                          <button
                            type="button"
                            aria-label={`Remove ${f.label} from ${figureName}`}
                            title={`Remove from ${figureName}`}
                            disabled={busy !== null}
                            onClick={() => remove(f.rowKey!, f.label)}
                            className="inline-flex min-h-11 w-11 flex-none items-center justify-center rounded-lg border border-border bg-card text-foreground/70 transition-colors hover:border-destructive/60 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                          >
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {editState && (
              <>
                <p aria-live="polite" className="sr-only">
                  {announce}
                </p>
                {problem && (
                  <p role="alert" className="-mt-3 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-xs text-foreground">
                    {problem}
                  </p>
                )}
              </>
            )}

            {editState && editState.possible.length > 0 && (
              <Section title="Possible lines">
                <div className="flex flex-col gap-1.5" data-testid="possible-lines">
                  {editState.possible.map((p) => (
                    <div key={p.rowKey} className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-[13px]">
                      <p className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 font-medium">“{p.label}”</span>
                        {p.amount !== null && (
                          <span className="flex-none tabular-nums text-foreground/80">
                            {printedText(p.amount)}
                            {p.column ? ` (${p.column})` : ''}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-foreground/70">{p.why}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="accent" loading={busy === `use:${p.rowKey}`} disabled={busy !== null} onClick={() => use(p.rowKey, p.label)}>
                          Use it
                        </Button>
                        {editState.canDismiss && (
                          <Button size="sm" variant="ghost" loading={busy === `dismiss:${p.rowKey}`} disabled={busy !== null} onClick={() => notLoan(p.rowKey, p.label)}>
                            Not a loan account
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {parts.length > 0 && (
              <Section title="Lines that make it up">
                <div className="flex flex-col gap-1.5">
                  {parts.map((p) => (
                    <Pick key={p.id} item={p} selectable={hasPdf && !!p.source} selected={p.id === selected?.id} onSelect={() => select(p.id)} subtitle={p.source ? `Page ${p.source.page}` : 'Not printed in this column'} />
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
            {/* The PDF shows the printed lines; what is said beside the figure stays. */}
            {hasPdf && source.note && (
              <Section title="Note">
                <p className="text-[13px] text-foreground/80">{source.note}</p>
              </Section>
            )}

            {/* No PDF (the ATO rows, an amount staff typed): the short explanation. */}
            {!hasPdf && (notes.length > 0 || renderLink) && (
              <Section title="Where it comes from">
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

            {hasPdf && items.length > 0 && <p className="text-xs text-muted">Click any line to find it in the PDF.{tools && ' Point at a printed line in the PDF to add it to this figure.'}</p>}
          </div>

          {hasPdf && documentId && (
            <PdfPane
              key={documentId}
              documentId={documentId}
              filename={filename}
              getPdf={getPdf}
              target={selected && selected.source?.documentId === documentId ? selected : null}
              startPage={startPage}
              onPageCount={setPageCount}
              documents={documents}
              onPickDocument={setPickedDoc}
              tools={tools}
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

/** What the PDF side needs to add a printed line to the figure (a key figure's viewer only). */
interface RowTools {
  figure: string
  multiple: boolean
  /** Every line the app has read, with where it is printed. */
  candidates: PrintedCandidate[]
  /** Row keys already in the figure. */
  included: ReadonlySet<string>
  busy: string | null
  onAdd: (rowKey: string, label: string) => void
  onRemove: (rowKey: string, label: string) => void
}

/** A printed line the app has read, found on a page of the PDF. */
interface FoundRow {
  rowKey: string
  label: string
  page: number
  box: Box
}

function PdfPane({
  documentId,
  filename,
  getPdf,
  target,
  startPage,
  onPageCount,
  documents,
  onPickDocument,
  tools,
}: {
  documentId: string
  filename: string | null
  getPdf: (id: string) => Promise<ViewerPdf>
  target: Item | null
  startPage: number
  onPageCount: (n: number | null) => void
  /** The statement PDFs staff can switch between (a key figure's viewer; fewer than two: none). */
  documents: { id: string; filename: string }[]
  onPickDocument: (id: string) => void
  tools: RowTools | null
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

  // The lines the app has read that are printed on this document's pages, found on the page.
  const found = useMemo<FoundRow[]>(() => {
    if (!tools || state.status !== 'ready') return []
    const out: FoundRow[] = []
    const seen = new Set<string>()
    for (const c of tools.candidates) {
      for (const at of c.at) {
        if (at.documentId !== documentId || seen.has(c.rowKey)) continue
        const p = state.pages[at.page - 1]
        const hit = p ? locateLine(p.items, { text: at.text, header: at.header }) : null
        if (!hit) continue
        seen.add(c.rowKey)
        out.push({ rowKey: c.rowKey, label: c.label, page: at.page, box: hit.row })
      }
    }
    return out.sort((a, b) => a.page - b.page || a.box.y - b.box.y)
  }, [tools, state, documentId])
  // One tab stop for all of them; the arrow keys move between them.
  const [activeRow, setActiveRow] = useState<string | null>(null)
  const tabbable = found.some((f) => f.rowKey === activeRow) ? activeRow : (found[0]?.rowKey ?? null)
  function moveRow(from: string, key: string) {
    const at = found.findIndex((f) => f.rowKey === from)
    const next = key === 'Home' ? 0 : key === 'End' ? found.length - 1 : Math.max(0, Math.min(found.length - 1, at + (key === 'ArrowDown' ? 1 : -1)))
    const target = found[next]
    if (!target) return
    setActiveRow(target.rowKey)
    const all = scroller.current?.querySelectorAll<HTMLElement>('[data-row-action]') ?? []
    for (const el of all) if (el.dataset.rowAction === target.rowKey) el.focus()
  }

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
        {documents.length > 1 ? (
          <Dropdown
            label="Statement PDF"
            value={documentId}
            options={documents.map((d) => ({ value: d.id, label: d.filename }))}
            onChange={onPickDocument}
            className="h-8 min-w-0 max-w-[340px] flex-1"
          />
        ) : (
          <p className="min-w-0 truncate text-foreground/80">{filename ?? 'PDF'}</p>
        )}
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
            rows={found.filter((f) => f.page === p.number)}
            tools={tools}
            tabbable={tabbable}
            onFocusRow={setActiveRow}
            onMoveRow={moveRow}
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

function PageView({
  page,
  zoom,
  mark,
  markKey,
  setEl,
  rows,
  tools,
  tabbable,
  onFocusRow,
  onMoveRow,
}: {
  page: ViewerPage
  zoom: number
  mark: { row: Box; cell: Box | null } | null
  markKey: string
  setEl: (el: HTMLDivElement | null) => void
  rows: FoundRow[]
  tools: RowTools | null
  tabbable: string | null
  onFocusRow: (rowKey: string) => void
  onMoveRow: (from: string, key: string) => void
}) {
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
      {tools && rows.length > 0 && (
        <div role="group" aria-label={`Printed lines on page ${page.number}`}>
          {rows.map((r) => (
            <RowActions key={r.rowKey} row={r} zoom={zoom} tools={tools} tabbable={tabbable === r.rowKey} onFocusRow={onFocusRow} onMoveRow={onMoveRow} />
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * A printed line the app has read: lightly shaded under the pointer or the keyboard, with a small
 * "+ Add to <figure>" (or "Included" and "−" when it is already in) just right of the line, centred on it,
 * so it never covers another line's figures. Reachable by keyboard: one tab stop
 * for all the lines, the arrow keys between them, each button labelled with its line.
 */
function RowActions({
  row,
  zoom,
  tools,
  tabbable,
  onFocusRow,
  onMoveRow,
}: {
  row: FoundRow
  zoom: number
  tools: RowTools
  tabbable: boolean
  onFocusRow: (rowKey: string) => void
  onMoveRow: (from: string, key: string) => void
}) {
  const inside = tools.included.has(row.rowKey)
  const adding = tools.busy === `add:${row.rowKey}`
  const removing = tools.busy === `remove:${row.rowKey}`
  const workingHere = adding || removing
  const b = row.box
  const reveal = workingHere
    ? 'opacity-100'
    : 'opacity-0 transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none'
  function keys(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      e.stopPropagation()
      onMoveRow(row.rowKey, e.key)
    }
  }
  return (
    <div
      data-testid="pdf-row"
      className={cn(
        'group absolute rounded-[3px] transition-colors duration-150 focus-within:bg-accent/10 hover:bg-accent/10 motion-reduce:transition-none',
        workingHere && 'bg-accent/15',
      )}
      style={{ left: (b.x - 4) * zoom, top: (b.y - 2) * zoom, width: (b.width + 8) * zoom, height: (b.height + 4) * zoom }}
    >
      <div className={cn('absolute left-full top-1/2 z-10 ml-1.5 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap', reveal)}>
        {inside ? (
          <>
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-success/15 px-2 text-[11px] font-medium text-success">
              {removing ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
              {removing ? 'Removing…' : 'Included'}
            </span>
            <button
              type="button"
              data-row-action={row.rowKey}
              tabIndex={tabbable ? 0 : -1}
              disabled={tools.busy !== null}
              aria-label={`Remove ${row.label} from ${tools.figure} (line in the PDF)`}
              title={`Remove from ${tools.figure}`}
              onFocus={() => onFocusRow(row.rowKey)}
              onKeyDown={keys}
              onClick={() => tools.onRemove(row.rowKey, row.label)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-border bg-card text-foreground/80 shadow-sm hover:border-destructive/60 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        ) : (
          <button
            type="button"
            data-row-action={row.rowKey}
            tabIndex={tabbable ? 0 : -1}
            disabled={tools.busy !== null}
            aria-label={`${tools.multiple ? 'Add' : 'Use'} ${row.label} ${tools.multiple ? 'to' : 'for'} ${tools.figure}`}
            onFocus={() => onFocusRow(row.rowKey)}
            onKeyDown={keys}
            onClick={() => tools.onAdd(row.rowKey, row.label)}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-full bg-accent px-2.5 text-[11px] font-medium text-white shadow-sm hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1',
              adding ? 'opacity-90' : 'disabled:opacity-40',
            )}
          >
            {adding ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Plus className="h-3 w-3" aria-hidden="true" />}
            {adding ? 'Adding…' : `${tools.multiple ? 'Add to' : 'Use for'} ${tools.figure}`}
          </button>
        )}
      </div>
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
