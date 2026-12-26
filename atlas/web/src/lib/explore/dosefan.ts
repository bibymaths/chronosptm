// The dose response's fan on a card, pure: which dose lines the y axis takes (a line that would make the span more than
// 3× wider runs off the chart, and its label says where it goes; in the Δ view the span is the dose lines' own), which lines share a label (they end within a pixel of
// each other), and where the labels go (at their line ends, spread apart by at least a line of text, in order, inside
// the plot, joined to their line ends by leaders where moved). CurveCard.svelte draws what these give.

import { fmtNum } from '../plots/segments'

/** A label at a line's end: y in px. */
export interface LabelEnd {
  y: number
  text: string
}

export interface PlacedLabel extends LabelEnd {
  /** the line's end, in px */
  end: number
  /** the label moved off its line's end: a thin leader joins them */
  leader: boolean
}

/**
 * The labels spread apart: each at its line's end, then pushed apart so their centres are at least `gap` apart, in the
 * order of their ends, inside top … bottom (where there is no room for the gap, spread evenly over it). In the order of
 * their ends.
 */
export function placeLabels(ends: LabelEnd[], top: number, bottom: number, gap: number): PlacedLabel[] {
  const sorted = ends.map((e, i) => ({ ...e, i })).sort((a, b) => a.y - b.y || a.i - b.i)
  const n = sorted.length
  if (!n) return []
  const g = n > 1 ? Math.min(gap, (bottom - top) / (n - 1)) : gap
  const ys = sorted.map((e) => Math.min(bottom, Math.max(top, e.y)))
  for (let k = 1; k < n; k++) ys[k] = Math.max(ys[k], ys[k - 1] + g)
  ys[n - 1] = Math.min(ys[n - 1], bottom)
  for (let k = n - 2; k >= 0; k--) ys[k] = Math.min(ys[k], ys[k + 1] - g)
  ys[0] = Math.max(ys[0], top)
  for (let k = 1; k < n; k++) ys[k] = Math.max(ys[k], ys[k - 1] + g)
  return sorted.map((e, k) => ({ y: ys[k], text: e.text, end: e.y, leader: Math.abs(ys[k] - e.y) > 0.5 }))
}

/** A leader: from (x1, y1) to (x2, y2), in px. */
export interface Leader {
  x1: number
  y1: number
  x2: number
  y2: number
}

/**
 * The leader joining a dose label (in the column right of the plot, its centre at `labelY`) to its line: from that
 * line's last point inside the plot (`end`, in px) to the label, so it always meets the line where the line is. Drawn
 * where the label left that point's height, shares its words with another line, or the line ends before the plot's
 * right edge (`edge`, in px); null where the label sits at the line's end.
 */
export function leaderOf(end: { x: number; y: number }, labelY: number, edge: number, shared: boolean): Leader | null {
  const early = end.x < edge - 1
  if (!early && !shared && Math.abs(end.y - labelY) <= 0.5) return null
  return { x1: end.x + 2, y1: end.y, x2: edge + 3, y2: labelY }
}

/** Doses in words: three or more in a run of 25 % steps as a range ("25–100 %"), else a list ("25, 50 %"). */
export function labelText(pcts: number[]): string {
  const run = pcts.length >= 3 && pcts.every((p, i) => i === 0 || p - pcts[i - 1] === 25)
  return run ? `${pcts[0]}–${pcts.at(-1)} %` : `${pcts.join(', ')} %`
}

/** The lines that end within `within` px of the one before (by y) share one label, at the topmost's end. */
export function shareLabels(ends: { y: number; pct: number }[], within = 1): { y: number; pcts: number[]; text: string }[] {
  const sorted = [...ends].sort((a, b) => a.y - b.y || a.pct - b.pct)
  const groups: { y: number; last: number; pcts: number[] }[] = []
  for (const e of sorted) {
    const g = groups.at(-1)
    if (g && e.y - g.last <= within) {
      g.pcts.push(e.pct)
      g.last = e.y
    } else groups.push({ y: e.y, last: e.y, pcts: [e.pct] })
  }
  return groups.map((g) => {
    const pcts = [...g.pcts].sort((a, b) => a - b)
    return { y: g.y, pcts, text: labelText(pcts) }
  })
}

/**
 * When the column (top … bottom) cannot hold every label `gap` apart, the two labels whose ends are nearest share one
 * (at the middle of their ends), until it can. Never overlapping beats one label a line.
 */
export function fitLabels(groups: { y: number; pcts: number[]; text: string }[], top: number, bottom: number, gap: number): { y: number; pcts: number[]; text: string }[] {
  const room = Math.max(1, gap > 0 ? Math.floor((bottom - top) / gap + 1e-9) + 1 : groups.length)
  const g = [...groups].sort((a, b) => a.y - b.y)
  while (g.length > room) {
    let k = 0
    for (let i = 1; i < g.length - 1; i++) if (g[i + 1].y - g[i].y < g[k + 1].y - g[k].y) k = i
    const pcts = [...g[k].pcts, ...g[k + 1].pcts].sort((a, b) => a - b)
    g.splice(k, 2, { y: (g[k].y + g[k + 1].y) / 2, pcts, text: labelText(pcts) })
  }
  return g
}

const finiteOf = (ys: (number | null)[]) => ys.filter((y): y is number => y !== null && Number.isFinite(y))

/** The half-span a card's y axis gives a flat line at v (CurveCard.svelte pads lo = hi by it): a tenth of |v|, or 1. */
export const flatPad = (v: number) => Math.abs(v) * 0.1 || 1

/**
 * The y axis of a card with the dose response: measured, as fitted and your change (`base`), and each dose line (in
 * dose order) unless taking it would make the span more than `factor` times wider than theirs. With `grow`, the span a
 * line is weighed against is the one so far (the base and the lines taken before it), and the first line that has a
 * value is taken while that span is flat (the Δ view: its base is the zero line). Unpadded; `off[i]`: dose line i runs
 * off the chart.
 */
export function fanDomain(base: number[], doses: (number | null)[][], factor = 3, grow = false): { lo: number; hi: number; off: boolean[] } {
  const b = base.filter((y) => Number.isFinite(y))
  if (!b.length) {
    const all = doses.flatMap(finiteOf)
    return { lo: all.length ? Math.min(...all) : 0, hi: all.length ? Math.max(...all) : 0, off: doses.map(() => false) }
  }
  let lo = Math.min(...b), hi = Math.max(...b)
  // the span the card would have without the dose lines (a flat one: the card's own padding of a single value)
  const ref = hi > lo ? hi - lo : 2 * flatPad(lo)
  const off = doses.map((ys) => {
    const v = finiteOf(ys)
    if (!v.length) return false
    const nlo = Math.min(lo, ...v), nhi = Math.max(hi, ...v)
    const span = grow ? hi - lo : ref
    if ((!grow || span > 0) && nhi - nlo > factor * span) return true
    lo = nlo
    hi = nhi
    return false
  })
  return { lo, hi, off }
}

/**
 * The y axis of the Δ view, whose base is as fitted's zero line: the dose lines' own span, from the first that has a
 * value (the 25 % line), each next line taken unless it makes the span so far more than `factor` times wider, so a
 * card in raw amounts or in a large fold change keeps its lines. `still` (no dose moves the curve beyond the engine's
 * tolerance): the zero line's own axis (±flatPad(0)) while every line fits inside it, else wide enough for every line:
 * a line is never cut off without words.
 */
export function deltaDomain(doses: (number | null)[][], still: boolean, factor = 3): { lo: number; hi: number; off: boolean[] } {
  if (!still) return fanDomain([0], doses, factor, true)
  const all = doses.flatMap(finiteOf)
  const fits = all.every((v) => Math.abs(v) <= flatPad(0))
  return { lo: fits ? 0 : Math.min(0, ...all), hi: fits ? 0 : Math.max(0, ...all), off: doses.map(() => false) }
}

const minus = (s: string) => s.replace(/^-/, '−')
const num = (v: number) => minus(String(+v.toPrecision(3)))
/** A y tick: round values, so an exponent needs two digits (it fits the axis); minus signs as the chart's words have. */
export const tickWords = (v: number) => (v !== 0 && (Math.abs(v) >= 1e4 || Math.abs(v) < 1e-3) ? v.toExponential(1) : fmtNum(v)).replaceAll('-', '−')

/**
 * Where a dose line that runs off the chart goes, in words ("100 % ↓ to −20.3 by 10 min": its farthest value beyond the
 * axis and when), and when it leaves the chart (`exit`, by linear interpolation between the samples either side).
 */
export function offWords(pct: number, times: ArrayLike<number>, ys: (number | null)[], d: { lo: number; hi: number }, unit: string | null): { dir: 'up' | 'down'; text: string; t: number; exit: number } {
  let iMin = -1, iMax = -1
  ys.forEach((y, i) => {
    if (y === null || !Number.isFinite(y)) return
    if (iMin < 0 || y < ys[iMin]!) iMin = i
    if (iMax < 0 || y > ys[iMax]!) iMax = i
  })
  const below = iMin >= 0 ? d.lo - ys[iMin]! : -Infinity, above = iMax >= 0 ? ys[iMax]! - d.hi : -Infinity
  const dir = above > below ? 'up' : 'down'
  const i = dir === 'up' ? iMax : iMin
  const edge = dir === 'up' ? d.hi : d.lo
  // the first sample beyond the edge, and the time the line crosses it on the way there
  let exit = times[i]
  for (let k = 0; k < ys.length; k++) {
    const y = ys[k]
    if (y === null || !Number.isFinite(y) || (dir === 'up' ? y <= edge : y >= edge)) continue
    const p = k > 0 ? ys[k - 1] : null
    exit = p !== null && Number.isFinite(p) && p !== y ? times[k - 1] + ((times[k] - times[k - 1]) * (edge - p)) / (y - p) : times[k]
    break
  }
  return { dir, t: times[i], exit, text: `${pct} % ${dir === 'up' ? '↑' : '↓'} to ${num(ys[i]!)} by ${num(times[i])}${unit ? ` ${unit}` : ''}` }
}
