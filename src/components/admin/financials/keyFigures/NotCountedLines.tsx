import { formatPrinted } from '@/lib/printed/csv'

interface Line {
  rowKey: string
  label: string
  value: number | null
  column: string | null
  why: string
}

/**
 * "Other loans on the balance sheet (not counted)" (the user, 29 Nov 2026): loans naming an outside
 * person or company, and lines the AI or staff left out. Collapsed and neutral: no button, no colour,
 * nothing to do, never blocking.
 */
export function NotCountedLines({ lines, title = 'Other loans on the balance sheet (not counted)' }: { lines: Line[]; title?: string }) {
  if (lines.length === 0) return null
  const once = [...new Map(lines.map((l) => [l.label, l])).values()]
  return (
    <details data-testid="not-counted-lines" className="mt-2 text-[11px] text-foreground/60">
      <summary className="cursor-pointer select-none">
        {title} · {once.length}
      </summary>
      <ul className="mt-1 space-y-0.5 pl-3">
        {once.map((l) => (
          <li key={l.rowKey}>
            <span className="text-foreground/75">“{l.label}”</span>
            {l.value !== null && (
              <span className="tabular-nums">
                {' '}
                {formatPrinted(l.value)}
                {l.column ? ` (${l.column})` : ''}
              </span>
            )}
            <span className="block text-foreground/50">{l.why}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
