// The Explorer's one scale, chosen at the foot of the knobs panel and kept in the link (`scale=log2`): fold change by
// default, log2 fold change as an option. Model output and measured data are positive in general, so the default draws
// them as they are, a fold change; log2 fold change is a view of the same values. It sets every curve the page draws
// (the curve cards: measured, as fitted, your change, the dose lines and the Δ view; the network band: sparklines,
// levels and the node card's numbers) and the CSV. It never sets the distance to the measured data, which stays on the
// comparison scale of compute/residuals.ts.
// - Fold change: a fold change is drawn as it is, a value at or below the solver's tolerance too (no gap on this
//   scale), but its number is never shown as if it were a measurement: a card says "at the solver's floor (≤ atol
//   1e-8)" in its place (floorWords); a log2 fold change is drawn as 2^value, computed by the atlas.
// - At the floor is judged on the engine's amounts, where the tolerance is stated (atFloor: amount ≤ atol, a simulated
//   fold change v / b at v / b ≤ atol / b), the same rule on both scales.
// - log2 fold change: a log2 fold change is drawn as it is; a fold change as its log2, computed by the atlas, where it
//   has one: a value at or below the solver's tolerance (the solver's noise) or ≤ 0 has none, a gap, with its reason.
// - A value that is neither (a stored unit, the model's own amounts) is not a fold change: drawn as it is on both.

export type ViewScale = 'fc' | 'log2'
/** What a value is, for the scale: a fold change, or its log2 */
export type ValueKind = 'fc' | 'log2fc'

export const DEFAULT_SCALE: ViewScale = 'fc'
/** The control's choices, in its order, in its words. */
export const SCALES: readonly (readonly [ViewScale, string])[] = [['fc', 'Fold change'], ['log2', 'log2 fold change']]
/** A scale's name in a sentence, an axis, a legend or a CSV column. */
export const SCALE_NAME: Record<ViewScale, string> = { fc: 'fold change', log2: 'log2 fold change' }
/** The kind of value each scale draws. */
const DRAWS: Record<ViewScale, ValueKind> = { fc: 'fc', log2: 'log2fc' }

/** Why a value has none on the scale (the predicate of "the value …"). */
export const NOT_FINITE = 'is not finite'
export const NO_LOG2 = 'is ≤ 0, so it has no log2'
export const AT_FLOOR = "is at or below the solver's tolerance, so it has no log2"
export const TOO_LARGE = 'is too large for its fold change (2^value) to be a number'

/** A value on the scale: null where it has none there, and why (no why: it was missing, null, to begin with). */
export interface Viewed {
  v: number | null
  why?: string
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ')

/** A value type or unit as the scale knows it (the names compute/residuals.ts compares): a fold change, its log2, or
 *  neither (null). */
export function kindOf(unit: string | null | undefined): ValueKind | null {
  const v = norm(unit)
  if (v === 'log2 fc' || v === 'log2 fold change' || /^log2 (of )?fold change over t = /.test(v)) return 'log2fc'
  if (v === 'fc' || v === 'fold change' || /^fold change over t = /.test(v)) return 'fc'
  return null
}

/** Whether a simulated value is at the solver's floor: at or below its absolute tolerance on the value's own scale (a
 *  fold change v / b: atol / b, so the amount v ≤ atol), negative amounts included. `atol` null: not the solver's value,
 *  never at its floor. One rule for both scales (toView's AT_FLOOR, the cards and the band). */
export const atFloor = (value: number, atol: number | null): boolean => atol !== null && value <= atol

/** A value at the solver's floor, in a card's words in place of its digits; `atol` the run's own (solverAtol). */
export const floorWords = (atol: number | null) => `at the solver's floor (≤ atol ${atol ?? 'not stated'})`

/** Whether a value of this kind is put on the scale by the atlas (a conversion), rather than drawn as it is. */
export const converts = (from: ValueKind | null, to: ViewScale): boolean => from !== null && from !== DRAWS[to]

/**
 * A value on the view scale, measured and model alike. `from` is what it is; `atol` the solver's absolute tolerance on
 * this value's own scale (a simulated fold change v / b: atol / b), null where the value is not the solver's (measured,
 * or stored). Null stays null; a value that is not finite has none; on log2 fold change a fold change at or below atol is
 * the solver's noise (none, AT_FLOOR) and one ≤ 0 has no log2 (NO_LOG2); on fold change every fold change is drawn as
 * it is.
 */
export function toView(value: number | null, from: ValueKind, to: ViewScale, atol: number | null): Viewed {
  if (value === null) return { v: null }
  if (!Number.isFinite(value)) return { v: null, why: NOT_FINITE }
  if (!converts(from, to)) return { v: value }
  if (to === 'fc') {
    const v = 2 ** value
    return Number.isFinite(v) ? { v } : { v: null, why: TOO_LARGE }
  }
  if (atFloor(value, atol)) return { v: null, why: AT_FLOOR }
  if (value <= 0) return { v: null, why: NO_LOG2 }
  return { v: Math.log2(value) }
}

/** The measured values' name (or the derived (ptmcurve) curve's) in a legend and a CSV column, saying what the atlas
 *  computed to put them on the scale. */
export function measuredLabel(from: ValueKind | null, to: ViewScale, name = 'measured'): string {
  if (!converts(from, to)) return name
  return to === 'fc' ? `${name}, as fold change from its log2 values (computed by the atlas)` : `${name}, as log2 of its fold change values (computed by the atlas)`
}

/** What the atlas computed to put a value of one of these on the scale, as a CSV's provenance names it. */
export function computedWords(to: ViewScale, of: 'model' | 'measured' | 'derived'): string {
  if (of === 'model') return to === 'log2' ? 'log2 of the model’s fold change' : 'fold change from the model’s log2 values'
  if (of === 'measured') return to === 'fc' ? 'fold change from the measured log2 values' : 'log2 of the measured fold change'
  return to === 'fc' ? 'fold change from the derived (ptmcurve) log2 values' : 'log2 of the derived (ptmcurve) fold change'
}

/** A model line's scale in words on the view scale (`words`: its own, "fold change over t = 0"), as an axis and a CSV
 *  column say it. */
export function lineWords(words: string, from: ValueKind | null, to: ViewScale): string {
  if (!converts(from, to)) return words
  return to === 'log2' ? `log2 of ${words}, computed by the atlas` : `fold change (2^value) of ${words}, computed by the atlas`
}

/** The card's line about the model lines, when the atlas put them on the scale; null when they are drawn as they are. */
export function lineNote(words: string, from: ValueKind | null, to: ViewScale): string | null {
  if (!converts(from, to)) return null
  return to === 'log2' ? `model lines: log2 of their ${words} (computed by the atlas)` : `model lines: fold change (2^value) of their ${words} (computed by the atlas)`
}

/** A value on the scale with none, in the few words of a hover card: "no log2: at or below the solver's tolerance (atol
 *  1e-8)". */
export function noneWords(why: string | undefined, atol: number | null): string {
  if (why === AT_FLOOR) return `no log2: at or below the solver's tolerance${atol === null ? '' : ` (atol ${atol})`}`
  if (why === NO_LOG2) return 'no log2: ≤ 0'
  if (why === TOO_LARGE) return 'too large to draw as a fold change'
  return 'no value'
}
