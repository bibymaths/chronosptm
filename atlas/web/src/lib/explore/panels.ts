// The sizes of the Explorer's panels (the user's request: every panel hides and resizes). The network band and the
// curves share the main column's height, split by a splitter; the knobs panel's width is set by another. Sizes are a
// personal preference, kept in this browser's local storage and never in a link; shown or hidden is the link's
// (url.ts). Zen mode's knobs panel (H2) uses the same rules.
import type { Shown } from './url'

export interface PanelSizes {
  /** the open band's height in px, its bar included */
  bandHeight: number
  /** the open knobs panel's width in px */
  knobsWidth: number
}

export const PANEL = {
  bandDefault: 320,
  bandMin: 160,
  /** the curves keep this much height below an open band */
  curvesMin: 240,
  knobsDefault: 330,
  knobsMin: 280,
  knobsMax: 560,
  /** the folded knobs panel */
  rail: 48,
  /** a folded band or folded curves: one bar */
  bar: 36,
  /** a splitter's arrow-key step */
  step: 16,
  /** the transport at the foot, a fixed height so the band's limits are the same in every browser (its words' line
   *  heights and its controls' widths are not): a row of controls over a line of words */
  transport: 68,
  /** narrower than this, the transport puts its speed, time axis, state and sources on a row of their own: chosen by
   *  its width, never by how wide its words come out */
  transportWide: 1160,
  /** the transport then */
  transportNarrow: 104,
} as const

export const DEFAULT_SIZES: PanelSizes = { bandHeight: PANEL.bandDefault, knobsWidth: PANEL.knobsDefault }
const KEY = 'atlas.panels'

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/** The band's limits when it shares `height` px with the curves: 160 px up to the room left after the curves' 240 px;
 *  where the room is smaller than both, the curves keep their minimum first. */
export function bandLimits(height: number): { min: number; max: number } {
  const max = Math.max(0, height - PANEL.curvesMin)
  return { min: Math.min(PANEL.bandMin, max), max }
}

/** Sizes within their limits; `viewport.height` is the height the band and the curves share. A size that is not a
 *  number is the default's. */
export function clampSizes(sizes: PanelSizes, viewport: { height: number }): PanelSizes {
  const band = bandLimits(viewport.height)
  const or = (v: number, d: number) => (Number.isFinite(v) ? v : d)
  return {
    bandHeight: clamp(or(sizes.bandHeight, DEFAULT_SIZES.bandHeight), band.min, band.max),
    knobsWidth: clamp(or(sizes.knobsWidth, DEFAULT_SIZES.knobsWidth), PANEL.knobsMin, PANEL.knobsMax),
  }
}

type Store = Pick<Storage, 'getItem' | 'setItem'> | null | undefined
const local = (): Store => {
  try {
    return globalThis.localStorage
  } catch {
    return null
  }
}

/** The sizes this browser keeps (local storage); the default for any it does not keep or that is not a number. */
export function loadSizes(storage: Store = local(), key = KEY): PanelSizes {
  try {
    const raw = storage?.getItem(key)
    const v = raw ? (JSON.parse(raw) as Partial<Record<keyof PanelSizes, unknown>>) : {}
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d)
    return { bandHeight: num(v?.bandHeight, DEFAULT_SIZES.bandHeight), knobsWidth: num(v?.knobsWidth, DEFAULT_SIZES.knobsWidth) }
  } catch {
    return { ...DEFAULT_SIZES }
  }
}

/** Keeps the sizes in this browser; a storage that refuses (private mode, quota) keeps nothing, silently. */
export function saveSizes(sizes: PanelSizes, storage: Store = local(), key = KEY): void {
  try {
    storage?.setItem(key, JSON.stringify({ bandHeight: sizes.bandHeight, knobsWidth: sizes.knobsWidth }))
  } catch {
    // the sizes stay for this page only
  }
}

/** The band and the curves after one of them is set: they are never both hidden, so hiding one while the other is
 *  hidden opens the other. */
export function shownPanels(now: { net: Shown; plots: Shown }, which: 'net' | 'plots', to: Shown): { net: Shown; plots: Shown } {
  const next = { ...now, [which]: to }
  if (next.net === 'closed' && next.plots === 'closed') next[which === 'net' ? 'plots' : 'net'] = 'open'
  return next
}
