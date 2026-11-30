'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * The app's dropdown: a custom listbox on the design tokens, never the browser's own. Opens on click and
 * keyboard (arrows, Home, End, Enter, Space, Escape, type-ahead); a press outside closes it; the menu is
 * drawn in a portal, so a dialog or a scrolling table never clips it, and flips up when there is no room
 * below. It fades and slides in and out (none under prefers-reduced-motion). Focus stays on the button;
 * the active option is announced through aria-activedescendant.
 */

export interface DropdownOption {
  value: string
  label: string
  disabled?: boolean
}

interface DropdownProps {
  /** What it chooses ("Document"): the accessible name of the button and the list. */
  label: string
  options: DropdownOption[]
  value: string
  onChange: (value: string) => void
  id?: string
  disabled?: boolean
  className?: string
  menuClassName?: string
}

const MOTION_MS = 160
const MENU_MAX = 288
const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function Dropdown({ label, options, value, onChange, id, disabled = false, className, menuClassName }: DropdownProps) {
  const listId = useId()
  const optionId = (i: number) => `${listId}-option-${i}`
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [shown, setShown] = useState(false)
  const [active, setActive] = useState(-1)
  const [place, setPlace] = useState<{ style: CSSProperties; up: boolean }>({ style: {}, up: false })
  const typed = useRef({ text: '', timer: 0 as unknown as ReturnType<typeof setTimeout> })

  const selected = options.findIndex((o) => o.value === value)
  const enabled = (i: number) => i >= 0 && i < options.length && !options[i].disabled
  const first = () => options.findIndex((_, i) => enabled(i))
  const last = () => options.reduce((found, _, i) => (enabled(i) ? i : found), -1)

  // Mount on open; stay mounted while it fades out.
  useEffect(() => {
    if (open) {
      setMounted(true)
      const frame = requestAnimationFrame(() => setShown(true))
      return () => cancelAnimationFrame(frame)
    }
    setShown(false)
    const timer = setTimeout(() => setMounted(false), reducedMotion() ? 0 : MOTION_MS)
    return () => clearTimeout(timer)
  }, [open])

  // Under the button, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open || !trigger.current) return
    const rect = trigger.current.getBoundingClientRect()
    const room = { below: window.innerHeight - rect.bottom, above: rect.top }
    const need = Math.min(MENU_MAX, options.length * 36 + 8)
    const up = room.below < need && room.above > room.below
    setPlace({
      up,
      style: {
        left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
        minWidth: rect.width,
        maxWidth: Math.max(rect.width, Math.min(window.innerWidth - 16, 560)),
        ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
        maxHeight: Math.max(120, Math.min(MENU_MAX, (up ? room.above : room.below) - 12)),
      },
    })
  }, [open, options.length])

  const close = useCallback(() => {
    typed.current.text = ''
    setOpen(false)
  }, [])

  // A press outside, a resize or a scroll elsewhere closes it.
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      const t = e.target as Node
      if (!trigger.current?.contains(t) && !menu.current?.contains(t)) close()
    }
    const scrolled = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', scrolled, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', scrolled, true)
    }
  }, [open, close])

  // Keep the active option in view.
  useEffect(() => {
    if (open && active >= 0) menu.current?.querySelector<HTMLElement>(`[id="${optionId(active)}"]`)?.scrollIntoView?.({ block: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active])

  function openMenu(at = selected) {
    if (disabled) return
    setActive(enabled(at) ? at : first())
    setOpen(true)
  }

  function choose(i: number) {
    if (!enabled(i)) return
    if (options[i].value !== value) onChange(options[i].value)
    close()
    trigger.current?.focus()
  }

  function move(from: number, step: 1 | -1): number {
    for (let i = from + step; i >= 0 && i < options.length; i += step) if (enabled(i)) return i
    return from
  }

  function typeAhead(char: string) {
    clearTimeout(typed.current.timer)
    typed.current.text += char.toLowerCase()
    typed.current.timer = setTimeout(() => (typed.current.text = ''), 600)
    const text = typed.current.text
    const from = open ? active : selected
    // One letter steps to the next option starting with it; several letters keep the current one when it still matches.
    const start = text.length > 1 && from >= 0 ? from : from + 1
    const order = [...options.keys()].slice(start).concat([...options.keys()].slice(0, start))
    // The same letter pressed again steps through the options that start with it.
    const found = order.find((i) => enabled(i) && options[i].label.toLowerCase().startsWith(text)) ?? (text.length > 1 && new Set(text).size === 1 ? order.find((i) => enabled(i) && options[i].label.toLowerCase().startsWith(text[0])) : undefined)
    if (found === undefined) return
    if (open) setActive(found)
    else openMenu(found)
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    // Tab moves on (and closes it); a dialog around this sees it.
    if (e.key === 'Tab') return void close()
    const handled = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        handled()
        openMenu()
      } else if (e.key === 'Home' || e.key === 'End') {
        handled()
        openMenu(e.key === 'Home' ? first() : last())
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        handled()
        typeAhead(e.key)
      }
      return
    }
    switch (e.key) {
      case 'Escape':
        handled()
        close()
        return
      case 'ArrowDown':
        handled()
        setActive((a) => move(a, 1))
        return
      case 'ArrowUp':
        handled()
        setActive((a) => move(a, -1))
        return
      case 'Home':
        handled()
        setActive(first())
        return
      case 'End':
        handled()
        setActive(last())
        return
      case 'Enter':
        handled()
        choose(active)
        return
      case ' ':
        handled()
        if (typed.current.text) typeAhead(' ')
        else choose(active)
        return
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          handled()
          typeAhead(e.key)
        }
    }
  }

  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={mounted ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
        className={cn(
          'inline-flex h-9 min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-input-bg px-3 text-left text-[13px] text-foreground transition-colors hover:border-accent/50',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span className="min-w-0 truncate">{selected >= 0 ? options[selected].label : ''}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 flex-none text-muted transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <ul
            ref={menu}
            id={listId}
            role="listbox"
            aria-label={label}
            // Keep focus on the button while the pointer picks.
            onMouseDown={(e) => e.preventDefault()}
            // A portal still bubbles React events to the dialog around the button.
            onClick={(e) => e.stopPropagation()}
            style={place.style}
            className={cn(
              'fixed z-[90] overflow-y-auto rounded-lg border border-border bg-card py-1 text-[13px] text-foreground shadow-xl',
              'transition-[opacity,transform] duration-150 motion-reduce:transition-none',
              shown ? 'translate-y-0 opacity-100 ease-out' : cn('opacity-0 ease-in', place.up ? 'translate-y-1' : '-translate-y-1'),
              menuClassName,
            )}
          >
            {options.map((o, i) => (
              <li
                key={o.value}
                id={optionId(i)}
                role="option"
                aria-selected={i === selected}
                aria-disabled={o.disabled || undefined}
                onMouseEnter={() => enabled(i) && setActive(i)}
                onClick={() => choose(i)}
                className={cn(
                  'flex min-h-9 cursor-pointer items-center justify-between gap-3 px-3 py-1.5',
                  i === active && 'bg-surface',
                  i === selected && 'font-medium',
                  o.disabled && 'cursor-not-allowed opacity-50',
                )}
              >
                <span className="break-all">{o.label}</span>
                {i === selected && <Check className="h-3.5 w-3.5 flex-none text-accent" aria-hidden="true" />}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  )
}
