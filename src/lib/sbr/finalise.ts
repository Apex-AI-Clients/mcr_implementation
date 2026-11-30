/**
 * A saved SBR prediction is FINALISED while `input_overrides.finalise.finalisedAt`
 * is set and later than `unlockedAt`. The state lives in the existing jsonb column
 * (no schema change). Unlock keeps the finalise record and stamps its own, so
 * finalising again after an unlock works the same way.
 */
export interface FinaliseRecord {
  finalisedAt: string | null
  finalisedBy: string | null
  unlockedAt: string | null
  unlockedBy: string | null
}

export const FINALISE_KEY = 'finalise'

/** A row that may carry the state, as read from sbr_outcome_predictions. */
export interface FinaliseRow {
  input_overrides?: unknown
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isoOrNull(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** The stored record; a missing or malformed value reads as "never finalised". */
export function readFinaliseRecord(inputOverrides: unknown): FinaliseRecord {
  const raw = isObject(inputOverrides) ? inputOverrides[FINALISE_KEY] : null
  const o = isObject(raw) ? raw : {}
  return {
    finalisedAt: isoOrNull(o.finalisedAt),
    finalisedBy: textOrNull(o.finalisedBy),
    unlockedAt: isoOrNull(o.unlockedAt),
    unlockedBy: textOrNull(o.unlockedBy),
  }
}

export function isPredictionFinalised(row: FinaliseRow | null | undefined): boolean {
  const { finalisedAt, unlockedAt } = readFinaliseRecord(row?.input_overrides)
  if (!finalisedAt) return false
  if (!unlockedAt) return true
  return Date.parse(finalisedAt) > Date.parse(unlockedAt)
}

/** Shown on the page, returned by the finalise route. */
export interface FinaliseState extends FinaliseRecord {
  finalised: boolean
}

export function finaliseState(row: FinaliseRow | null | undefined): FinaliseState {
  return { finalised: isPredictionFinalised(row), ...readFinaliseRecord(row?.input_overrides) }
}

/** input_overrides with only the `finalise` key replaced; every other key is kept. */
export function withFinaliseRecord(inputOverrides: unknown, record: FinaliseRecord): Record<string, unknown> {
  const rest = isObject(inputOverrides) ? { ...inputOverrides } : {}
  return { ...rest, [FINALISE_KEY]: record }
}

export const FINALISED_MESSAGE = 'This prediction is finalised. Unlock it to change or re-run it.'
