// The curves' log axes (the link's lx and ly, url.ts): what a card draws on them, and their ticks. Computed by the atlas
// to draw only: no value is changed, clamped or imputed. On log y a value ≤ 0 has no place and is not drawn (a gap in
// its line, counted and said on the card); the engine's solver can return such values for an amount that is in truth
// near 0 (at its floor, a few 1e-10 below 0), so they are never taken as measured or model values. Log x is the
// scrubber's log time (transport.ts timeMap): t goes to log(1 + (t − t0) / t₁), so t0 has its place.
import type { Low, Pt } from './cards'
import { timeMap } from './transport'

/** A value on log y: log10 of it, or null where it has none (≤ 0, missing, not finite). */
export function logY(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.log10(v) : null
}

/** A line on log y, and how many of its values had no place there: `floor`, those at the solver's floor (`floors`:
 *  the times the card marks so, cards.ts atFloor; as on log2 fold change they have no point, since their log is the
 *  solver's noise, down to 1e-47 or below 0), and `dropped`, the others ≤ 0. Missing values are not counted. */
export function logLine(pts: readonly Pt[] | null, floors: readonly Low[] = []): { pts: Pt[] | null; dropped: number; floor: number } {
  if (!pts) return { pts: null, dropped: 0, floor: 0 }
  let dropped = 0, floor = 0
  const out = pts.map((p) => {
    const has = typeof p.y === 'number' && Number.isFinite(p.y)
    if (has && floors.some((l) => p.t >= l.from && p.t <= l.to)) {
      floor++
      return { t: p.t, y: null }
    }
    const y = logY(p.y)
    if (y === null && has) dropped++
    return { t: p.t, y }
  })
  return { pts: out, dropped, floor }
}

/** The ticks of a log10 axis from lo to hi (both log10): each decade, and 2 and 5 of each where the axis spans fewer
 *  than two decades; at least the two ends' round values. Returned as log10 values, ascending. */
export function logTicks(lo: number, hi: number): number[] {
  if (!(hi > lo)) return [lo]
  const decades: number[] = []
  for (let k = Math.ceil(lo - 1e-9); k <= hi + 1e-9; k++) decades.push(k)
  if (hi - lo >= 2 && decades.length >= 2) return thin(decades, 6)
  const fine: number[] = []
  for (let k = Math.floor(lo) - 1; k <= Math.ceil(hi); k++)
    for (const m of [1, 2, 5]) {
      const v = k + Math.log10(m)
      if (v >= lo - 1e-9 && v <= hi + 1e-9) fine.push(v)
    }
  return fine.length >= 2 ? thin(fine, 6) : [lo, hi]
}

/** Every other one, until at most `n`. */
function thin(v: number[], n: number): number[] {
  let out = v
  while (out.length > n) out = out.filter((_, i) => i % 2 === 0)
  return out
}

/** The time axis's ticks: t0, the middle and t1 on a linear axis; on log x (`unit` t₁ not null) t0, then the round
 *  times (1, 2, 5 × 10ᵏ) at least `minGap` of the axis apart, and t1. `width`: the axis in px. */
export function timeTicks(t0: number, t1: number, unit: number | null, width: number, minGap = 44): number[] {
  if (unit === null || !(t1 > t0)) return [t0, (t0 + t1) / 2, t1]
  const map = timeMap(t0, t1, unit)
  const out = [t0]
  let last = 0
  const span = t1 - t0
  for (let k = Math.floor(Math.log10(Math.max(unit, span * 1e-6))) - 1; 10 ** k <= span; k++)
    for (const m of [1, 2, 5]) {
      const t = t0 + m * 10 ** k
      if (t <= t0 || t >= t1) continue
      const px = map.pos(t) * width
      if (px - last >= minGap && (1 - map.pos(t)) * width >= minGap) {
        out.push(+t.toPrecision(6))
        last = px
      }
    }
  out.push(t1)
  return out
}
