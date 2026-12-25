// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/layout.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Pure layout: from a figure model and settings to positions (mm, origin top-left, y down) and one
 * box for every piece of text, so overlaps are computable before TeX runs.
 */
import { lineHeight, textWidth } from '../metrics'
import { abbreviate, plainLabel, shorten, wrap } from './labels'
import type { AxisModel, CellModel, ColorModel, FigureModel, LegendEntry } from './model'
import { fontsFor, targetSize, type Fonts, type resolveSettings } from './settings'

export type Settings = ReturnType<typeof resolveSettings>

export type Role = 'title' | 'cell-title' | 'xlabel' | 'ylabel' | 'xtick' | 'ytick' | 'legend' | 'cbar-tick' | 'cbar-label' | 'annotation'

export interface Box {
  role: Role
  text: string
  /** centre, mm */
  cx: number
  cy: number
  w: number
  h: number
  /** degrees, counter-clockwise */
  angle: number
  pt: number
}

export interface Tick {
  value: number
  /** display text; '' hides the label but keeps the tick */
  label: string
  /** position along the axis, 0..1 from the left / bottom */
  at: number
}

export interface AxisLayout {
  ticks: Tick[]
  rotate: 0 | 45 | 90
  titleLines: string[]
  /** distance from the axis line to the near edge of the axis title, mm */
  titleOffset: number
  showLabels: boolean
  showTitle: boolean
}

export interface CellLayout {
  left: number
  top: number
  width: number
  height: number
  titleLines: string[]
  x: AxisLayout
  y: AxisLayout
  annotations: { x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end'; px: number; py: number }[]
}

export interface ColorbarLayout {
  left: number
  top: number
  width: number
  height: number
  ticks: Tick[]
  title: string
  /** below the grid, running left to right */
  horizontal: boolean
}

export interface Layout {
  pageWidth: number
  pageHeight: number
  orientation: 'portrait' | 'landscape'
  fonts: Fonts
  columns: number
  rows: number
  hsep: number
  vsep: number
  cells: CellLayout[]
  title: { lines: string[]; cx: number; top: number } | null
  legend: { position: string; entries: { entry: LegendEntry; label: string; x: number; y: number }[] } | null
  colorbar: (ColorbarLayout & { color: ColorModel }) | null
  boxes: Box[]
  notes: string[]
}

const GAP = 1.0
const TICK_PAD = 1.0
/** x tick labels start low enough that the lowest y label cannot touch the leftmost one */
export const xPad = (pt: number) => Math.max(TICK_PAD, lineHeight(pt) / 2 + 0.4)
const SYM = 5 // legend symbol width, mm

/** d3-like "nice" ticks. */
export function niceTicks(lo: number, hi: number, count: number): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / Math.max(1, count)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const err = raw / mag
  const step = mag * (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1)
  const out: number[] = []
  for (let i = Math.ceil(lo / step - 1e-9); i <= Math.floor(hi / step + 1e-9); i++) out.push(Number((i * step).toPrecision(12)))
  return out
}

export function fraction(a: AxisModel, v: number): number {
  const f = (u: number) => (a.kind === 'log' ? Math.log10(u) : a.kind === 'symlog' ? Math.sign(u) * Math.log1p(Math.abs(u) / (a.constant ?? 1)) : u)
  const [lo, hi] = a.domain
  const t = (f(v) - f(lo)) / (f(hi) - f(lo) || 1)
  return a.reverse ? 1 - t : t
}

function formatNumber(v: number, step: number): string {
  if (v === 0) return '0'
  const d = Math.max(0, Math.min(8, -Math.floor(Math.log10(step) + 1e-9)))
  return v.toFixed(d).replace('-', '−')
}

const pow10 = (e: number) => `10^${e}`

/** Common power of ten for very large or very small linear axes (goes into the axis title). */
export function sciExponent(domain: [number, number]): number {
  const m = Math.max(Math.abs(domain[0]), Math.abs(domain[1]))
  if (!(m > 0)) return 0
  const e = Math.floor(Math.log10(m))
  return e >= 4 || e <= -3 ? e : 0
}

/** Whether tick labels along one direction collide: `size(t)` is the label's extent along it. */
function collides(ticks: Tick[], length: number, size: (t: Tick) => number): boolean {
  const s = ticks.filter((t) => t.label).sort((a, b) => a.at - b.at)
  return s.some((t, i) => i > 0 && (t.at - s[i - 1].at) * length < (size(t) + size(s[i - 1])) / 2 + 0.6)
}

/** Keep labels greedily so that none collide (ticks stay). */
function thin(ticks: Tick[], length: number, size: (t: Tick) => number): Tick[] {
  const order = [...ticks].sort((a, b) => a.at - b.at)
  let last: Tick | null = null
  const keep = new Set<Tick>()
  for (const t of order) {
    if (!last || (t.at - last.at) * length >= (size(t) + size(last)) / 2 + 0.6) {
      keep.add(t)
      last = t
    }
  }
  return ticks.map((t) => (keep.has(t) ? t : { ...t, label: '' }))
}

function numericTicks(a: AxisModel, length: number, horizontal: boolean, pt: number, want: number | null): { ticks: Tick[]; exp: number } {
  const [lo, hi] = a.domain
  const size = (t: Tick) => (horizontal ? textWidth(t.label, pt) : lineHeight(pt))
  const make = (values: number[], label: (v: number) => string) => values.filter((v) => v >= lo - 1e-12 && v <= hi + 1e-12).map((v) => ({ value: v, label: label(v), at: fraction(a, v) }))
  const custom = a.tickFormat ? (v: number) => String(a.tickFormat!(v)) : null
  if (a.kind === 'symlog') {
    const values = a.ticks?.length ? a.ticks : [0, 1, 10, 100, 1000, 10000]
    return { ticks: thin(make(values, custom ?? ((v) => (Math.abs(v) >= 1000 ? `${v / 1000}k` : String(v)))), length, size), exp: 0 }
  }
  if (a.kind === 'log') {
    const decades: number[] = []
    for (let e = Math.ceil(Math.log10(lo) - 1e-9); e <= Math.floor(Math.log10(hi) + 1e-9); e++) decades.push(e)
    if (decades.length >= 2) {
      const every = Math.max(1, Math.ceil(decades.length / (want ?? Math.max(2, Math.floor(length / (horizontal ? 9 : 6))))))
      return { ticks: thin(make(decades.filter((_, i) => i % every === 0).map((e) => 10 ** e), (v) => pow10(Math.round(Math.log10(v)))), length, size), exp: 0 }
    }
  }
  const exp = a.kind === 'linear' && !custom ? sciExponent(a.domain) : 0
  const scale = 10 ** exp
  let n = want ?? Math.max(2, Math.min(8, Math.floor(length / (horizontal ? 10 : 7))))
  for (;;) {
    const values = niceTicks(lo / scale, hi / scale, n)
    const step = values.length > 1 ? values[1] - values[0] : Math.abs(values[0] || 1)
    const ticks = values.map((v) => ({ value: v * scale, label: custom ? custom(v * scale) : formatNumber(v, step), at: fraction(a, v * scale) }))
    // an explicit tick count is honoured; only the automatic one is reduced
    if (want || n <= 2 || !collides(ticks, length, size)) return { ticks: want ? ticks : thin(ticks, length, size), exp }
    n--
  }
}

interface BandResult {
  ticks: Tick[]
  rotate: 0 | 45 | 90
  notes: string[]
  extent: number
}

/** Categorical labels: keep, rotate, abbreviate, then thin. `extent` = depth they need off the axis. */
function bandTicks(a: AxisModel, length: number, horizontal: boolean, pt: number, maxDepth: number, forced: 0 | 45 | 90 | null, name: string): BandResult {
  const cats = (a.categories ?? []).map(plainLabel)
  const n = Math.max(1, cats.length)
  const slot = length / n
  const lh = lineHeight(pt)
  const notes: string[] = []
  const widest = (l: string[]) => Math.max(0, ...l.map((s) => textWidth(s, pt)))
  let rotate: 0 | 45 | 90 = 0
  if (horizontal) {
    if (forced != null) rotate = forced
    else if (widest(cats) + 0.8 > slot) rotate = lh * 1.5 <= slot ? 45 : 90
  }
  const sin = Math.SQRT1_2
  const room = rotate === 45 ? maxDepth / sin - lh : maxDepth
  let labels = cats
  const limit = horizontal && rotate === 0 ? Math.max(4, slot - 0.8) : Math.max(4, room)
  if (widest(cats) > limit) {
    const ab = abbreviate(cats, limit, pt)
    labels = ab.short
    if (ab.key.length) notes.push(`${name} abbreviations: ${ab.key.map(([s, f]) => `${s} = ${f}`).join('; ')}`)
  }
  // thickness of one label across the axis direction
  const across = !horizontal ? lh : rotate === 0 ? widest(labels) + 0.8 : rotate === 45 ? lh / sin : lh
  const every = Math.max(1, Math.ceil(across / slot))
  if (every > 1) notes.push(`${name}: every ${every}${every === 2 ? 'nd' : every === 3 ? 'rd' : 'th'} of ${n} labels shown`)
  const ticks = cats.map((_, i) => {
    const centre = (i + 0.5) / n
    // y categories read top to bottom
    return { value: i, label: i % every === 0 ? labels[i] : '', at: horizontal ? centre : 1 - centre }
  })
  const w = widest(ticks.map((t) => t.label))
  const extent = !horizontal ? w : rotate === 0 ? lh : rotate === 90 ? w : (w + lh) * sin
  return { ticks, rotate, notes, extent }
}

const rows = (lines: string[], pt: number) => lines.length * lineHeight(pt)

function sameAxis(a: AxisModel, b: AxisModel): boolean {
  return a.kind === b.kind && a.label === b.label && a.reverse === b.reverse && a.domain[0] === b.domain[0] && a.domain[1] === b.domain[1] && (a.categories ?? []).join('\u0000') === (b.categories ?? []).join('\u0000')
}

const sameColor = (a: ColorModel, b: ColorModel) => a.domain[0] === b.domain[0] && a.domain[1] === b.domain[1] && a.label === b.label

function chooseOrientation(m: FigureModel, s: Settings, columns: number): 'portrait' | 'landscape' {
  if (s.orientation !== 'auto') return s.orientation
  if (s.target === 'a4-landscape' || s.target === 'slide') return 'landscape'
  const c = m.cells[0]
  const nx = c.x.categories?.length ?? 0
  const ny = c.y.categories?.length ?? 0
  if (ny > 25 && ny > nx) return 'portrait'
  if (columns > 1 || nx > 12) return 'landscape'
  if (c.x.kind === 'symlog') return 'landscape'
  return c.screenAspect > 1.15 ? 'portrait' : 'landscape'
}

function chooseColumns(m: FigureModel, s: Settings, width: number, maxHeight: number): number {
  const n = m.cells.length
  if (s.columns) return Math.min(n, Math.round(s.columns))
  // more columns when one row per cell would not fit the target height
  const needed = Math.ceil(n / Math.max(1, Math.floor((maxHeight - 10) / 34)))
  const max = Math.max(Math.min(needed, Math.floor(width / 38)), width >= 220 ? 4 : width >= 150 ? 3 : width >= 110 ? 2 : 1)
  if (n <= max) return n
  return n === 4 && max >= 2 ? 2 : max
}

/** Legend entries in rows (top/bottom) or one column (right/inside). */
function legendGrid(entries: LegendEntry[], pt: number, width: number, columns: number | null, vertical: boolean) {
  const maxText = Math.min(width - SYM - 2, vertical ? width : Math.max(20, width / 2))
  const labels = entries.map((e) => shorten(plainLabel(e.label), maxText, pt))
  const cell = Math.max(...labels.map((l) => textWidth(l, pt))) + SYM + 3
  const cols = vertical ? (columns ?? 1) : Math.max(1, Math.min(entries.length, columns ?? Math.floor(width / cell)))
  const nrows = Math.ceil(entries.length / cols)
  return { labels, cell, cols, nrows, width: cols * cell, height: nrows * (lineHeight(pt) + 0.4) }
}

export function layoutFigure(m: FigureModel, s: Settings, opts: { title: boolean } = { title: true }): Layout {
  if (!m.cells.length) throw new Error('nothing to lay out')
  const wanted = chooseColumns(m, s, targetSize(s).widthMm, targetSize(s).maxHeightMm)
  for (let columns = wanted; ; columns--) {
    try {
      return layoutGrid(m, s, columns, opts)
    } catch (e) {
      // an explicit column count is honoured or refused; the automatic one steps down
      if (!(e instanceof NarrowGrid) || s.columns || columns <= 1) throw e
    }
  }
}

class NarrowGrid extends Error {}

function layoutGrid(m: FigureModel, s: Settings, columns: number, opts: { title: boolean }): Layout {
  const fonts = fontsFor(s)
  const { widthMm: W, maxHeightMm } = targetSize(s)
  const n = m.cells.length
  const nrows = Math.ceil(n / columns)
  const orientation = chooseOrientation(m, s, columns)
  const notes: string[] = []
  const boxes: Box[] = []
  const box = (role: Role, text: string, cx: number, cy: number, pt: number, angle = 0) => boxes.push({ role, text, cx, cy, w: textWidth(text, pt), h: lineHeight(pt), angle, pt })

  const colors = m.cells.map((c) => c.color).filter((c): c is ColorModel => !!c)
  const colorbarColor = colors[0] ?? null
  if (colorbarColor && colors.some((c) => !sameColor(c, colorbarColor))) notes.push(`panels have different colour ranges; the colour bar shows ${colorbarColor.domain.join(' to ')}`)

  // ---- title, legend, colour bar reserve space around the grid
  const titleLines = opts.title && m.title ? wrap(plainLabel(m.title), W - 2, fonts.title) : []
  const titleH = titleLines.length ? rows(titleLines, fonts.title) + 1.5 : 0

  let legendPos: string = m.legend.length ? s.legend : 'none'
  let inside: { corner: [number, number] } | null = null
  if (legendPos === 'auto' || legendPos === 'inside') {
    const free = n === 1 ? emptyCorner(m.cells[0]) : null
    if (legendPos === 'inside') inside = { corner: free ?? [1, 1] }
    else if (free && m.legend.length <= 5) {
      legendPos = 'inside'
      inside = { corner: free }
    } else {
      const g = legendGrid(m.legend, fonts.legend, W - 2, s.legendColumns, false)
      legendPos = g.nrows <= 3 || W < 130 ? 'top' : 'right'
    }
  }
  const lg = legendPos === 'none' ? null : legendGrid(m.legend, fonts.legend, legendPos === 'right' ? W * 0.3 : W - 2, s.legendColumns, legendPos === 'right' || legendPos === 'inside')

  const cbarW = 3
  let cbarTicks: Tick[] = []
  let cbarExp = 0
  let cbarRight = 0
  const cbarBelow = !!colorbarColor && s.colorbar === 'bottom'
  const cbarLength = Math.min(60, W - 4)
  const cbarBottomH = cbarBelow ? cbarW + TICK_PAD + lineHeight(fonts.tick) + (colorbarColor!.label ? GAP + lineHeight(fonts.label) : 0) + 2 : 0
  if (colorbarColor) {
    const axis: AxisModel = { kind: 'linear', domain: colorbarColor.domain, label: colorbarColor.label }
    const t = numericTicks(axis, cbarBelow ? cbarLength : 35, cbarBelow, fonts.tick, 4)
    cbarTicks = t.ticks
    cbarExp = t.exp
    if (!cbarBelow) cbarRight = 2 + cbarW + TICK_PAD + Math.max(...cbarTicks.map((k) => textWidth(k.label, fonts.tick))) + (colorbarColor.label ? GAP + lineHeight(fonts.label) : 0)
  }
  const legendRight = legendPos === 'right' && lg ? lg.width + 2 : 0
  const rightReserve = Math.max(1.5, cbarRight + legendRight)

  // ---- margins of each cell (y side first: it decides the width)
  const shareY = m.cells.every((c) => sameAxis(c.y, m.cells[0].y))
  const shareX = m.cells.every((c) => sameAxis(c.x, m.cells[0].x))
  const aspect = (c: CellModel) => (c.square ? 1 : (s.aspect ?? (orientation === 'landscape' ? 0.62 : 1.2)))
  const showY = (i: number) => !shareY || i % columns === 0
  const showX = (i: number) => !shareX || i + columns >= n
  const yTitle = (c: CellModel) => {
    const e = c.y.kind === 'linear' ? sciExponent(c.y.domain) : 0
    return [plainLabel(c.y.label), e ? `(×10^${e})` : ''].filter(Boolean).join(' ')
  }
  const xTitle = (c: CellModel) => {
    const e = c.x.kind === 'linear' && !c.x.tickFormat ? sciExponent(c.x.domain) : 0
    return [plainLabel(c.x.label), e ? `(×10^${e})` : ''].filter(Boolean).join(' ')
  }

  // estimate the axis height for the y ticks, then refine once the width is known
  const approxW = Math.max(20, (W - rightReserve) / columns - 14)
  const bandRows = Math.max(0, ...m.cells.map((c) => (c.y.kind === 'band' ? (c.y.categories?.length ?? 0) : 0)))
  const legendTopH = (legendPos === 'top' || legendPos === 'bottom') && lg ? lg.height + 1.5 : 0
  const gridMaxH = (maxHeightMm - titleH - legendTopH - cbarBottomH) / nrows
  const wanted = (w: number) => Math.max(18, bandRows ? Math.min(gridMaxH - 16, Math.max(25, bandRows * lineHeight(fonts.tick) * 1.15)) : Math.min(gridMaxH - 14, w * aspect(m.cells[0])))
  const solve = (assumedH: number, edge: number) => {
    let cellH = assumedH

  const yParts = m.cells.map((c) => {
    if (c.y.hidden) return { ticks: [] as Tick[], extent: 0, notes: [] as string[] }
    if (c.y.kind === 'band') return bandTicks(c.y, cellH, false, fonts.tick, Math.min(35, (W / columns) * 0.35), null, plainLabel(c.y.label) || 'Row labels')
    const t = numericTicks(c.y, cellH, false, fonts.tick, s.yTicks)
    return { ticks: t.ticks, extent: Math.max(0, ...t.ticks.map((k) => textWidth(k.label, fonts.tick))), notes: [] as string[] }
  })
  const yTitleLines = m.cells.map((c) => (yTitle(c) ? wrap(yTitle(c), cellH, fonts.label) : []))
  // without an axis title nothing separates the tick labels from the page edge, and pdfLaTeX's Helvetica
  // runs up to ~7 % wider than the metrics used here (long labels in capitals with underscores)
  const leftOf = (i: number) => (showY(i) ? yParts[i].extent + TICK_PAD + (yTitleLines[i].length ? GAP + rows(yTitleLines[i], fonts.label) : 0.08 * yParts[i].extent) + 0.5 : 1)
  const colLeft = Array.from({ length: columns }, (_, col) => Math.max(...m.cells.map((_, i) => (i % columns === col ? leftOf(i) : 0))))
  const left = colLeft[0]
  let hsep = columns > 1 ? Math.max(3, ...colLeft.slice(1).map((v) => v + 2.5)) : 0
  const fitColumns = () => {
    const cellW = (W - left - edge - hsep * (columns - 1)) / columns
    if (cellW < 15) throw new NarrowGrid(`${columns} columns do not fit ${W} mm; choose fewer columns or a wider target`)
    cellH = wanted(cellW)
    const xParts = m.cells.map((c) => {
      if (c.x.hidden) return { ticks: [] as Tick[], rotate: 0 as const, extent: 0, notes: [] as string[] }
      if (c.x.kind === 'band') return bandTicks(c.x, cellW, true, fonts.tick, 28, s.rotate, plainLabel(c.x.label) || 'Column labels')
      const t = numericTicks(c.x, cellW, true, fonts.tick, s.xTicks)
      return { ticks: t.ticks, rotate: (s.rotate ?? 0) as 0 | 45 | 90, extent: s.rotate ? Math.max(0, ...t.ticks.map((k) => textWidth(k.label, fonts.tick))) * (s.rotate === 90 ? 1 : Math.SQRT1_2) + (s.rotate === 45 ? lineHeight(fonts.tick) * Math.SQRT1_2 : 0) : lineHeight(fonts.tick), notes: [] as string[] }
    })
    return { cellW, xParts }
  }
  let { cellW, xParts } = fitColumns()
  // x labels at the edges of neighbouring cells stick out into the gap between them: widen it to hold both
  for (let pass = 0; pass < 3 && columns > 1; pass++) {
    const stick = (i: number, side: 'left' | 'right') =>
      Math.max(0, ...xParts[i].ticks.filter((t) => t.label).map((t) => (xParts[i].rotate === 0 ? textWidth(t.label, fonts.tick) / 2 : lineHeight(fonts.tick) / 2) - (side === 'left' ? t.at : 1 - t.at) * cellW))
    const needed = Math.max(0, ...m.cells.map((_, i) => (i % columns < columns - 1 && i + 1 < n && showX(i) && showX(i + 1) ? stick(i, 'right') + stick(i + 1, 'left') + 1 : 0)))
    if (needed <= hsep + 0.01) break
    hsep = needed
    ;({ cellW, xParts } = fitColumns())
  }
  const xTitleLines = m.cells.map((c) => (xTitle(c) ? wrap(xTitle(c), cellW, fonts.label) : []))
  const cellTitles = m.cells.map((c) => (c.title ? wrap(plainLabel(c.title), cellW, fonts.label) : []))
  const below = (i: number) => (showX(i) ? xParts[i].extent + xPad(fonts.tick) + (xTitleLines[i].length ? GAP + rows(xTitleLines[i], fonts.label) : 0) + 0.5 : 1)
  const above = Math.max(0, ...cellTitles.map((l) => (l.length ? rows(l, fonts.label) + GAP : 0)))
  const belowMax = Math.max(...m.cells.map((_, i) => below(i)))
  const vsep = nrows > 1 ? Math.max(3, Math.max(...m.cells.map((_, i) => (i + columns < n ? below(i) : 0))) + above + 2) : 0
  const fixed = titleH + legendTopH + cbarBottomH + Math.max(above, lineHeight(fonts.tick) / 2 + 0.5) + belowMax + vsep * (nrows - 1)
  // never taller than the target
  cellH = Math.max(12, Math.min(cellH, (maxHeightMm - fixed) / nrows))

    // half of the last x label may stick out to the right of the grid
    const overhang = Math.max(0, ...xParts.map((x, i) => (i % columns === columns - 1 || i === n - 1 ? Math.max(0, ...x.ticks.filter((t) => t.label).map((t) => (x.rotate === 0 ? textWidth(t.label, fonts.tick) / 2 : lineHeight(fonts.tick) / 2) - (1 - t.at) * cellW)) : 0)))
    return { cellH, cellW, yParts, left, hsep, xParts, xTitleLines, cellTitles, above, vsep, fixed, edge: Math.max(rightReserve, overhang + 0.5) }
  }
  // margins depend on the axis height (wrapped titles, tick count) and the height on the margins
  let g = solve(wanted(approxW), rightReserve)
  for (let pass = 0; pass < 3; pass++) g = solve(g.cellH, g.edge)
  const { cellH, cellW, yParts, left, hsep, xParts, xTitleLines, cellTitles, above, vsep, fixed } = g

  const gridTop = titleH + (legendPos === 'top' ? legendTopH : 0) + Math.max(above, lineHeight(fonts.tick) / 2 + 0.5)
  const pageHeight = fixed + nrows * cellH
  for (const [i, l] of titleLines.entries()) box('title', l, W / 2, (i + 0.5) * lineHeight(fonts.title), fonts.title)

  // ---- cells
  const cells: CellLayout[] = m.cells.map((c, i) => {
    const col = i % columns
    const row = Math.floor(i / columns)
    const x0 = left + col * (cellW + hsep)
    const y0 = gridTop + row * (cellH + vsep)
    // the y ticks were chosen for the estimated height: choose again for the final one
    const y = c.y.hidden ? yParts[i] : c.y.kind === 'band' ? bandTicks(c.y, cellH, false, fonts.tick, Math.min(35, (W / columns) * 0.35), null, plainLabel(c.y.label) || 'Row labels') : { ...yParts[i], ticks: numericTicks(c.y, cellH, false, fonts.tick, s.yTicks).ticks }
    const x = xParts[i]
    for (const note of [...(showX(i) ? x.notes : []), ...(showY(i) ? y.notes : [])]) if (!notes.includes(note)) notes.push(note)
    const yLines = yTitle(c) ? wrap(yTitle(c), cellH, fonts.label) : []
    const yExtent = Math.max(0, ...y.ticks.map((t) => textWidth(t.label, fonts.tick)))
    const xl: AxisLayout = { ticks: x.ticks, rotate: x.rotate, titleLines: xTitleLines[i], titleOffset: x.extent + xPad(fonts.tick) + GAP, showLabels: showX(i), showTitle: showX(i) && !c.x.hidden }
    const yl: AxisLayout = { ticks: y.ticks, rotate: 0, titleLines: yLines, titleOffset: yExtent + TICK_PAD + GAP, showLabels: showY(i), showTitle: showY(i) && !c.y.hidden }

    cellTitles[i].forEach((l, k) => box('cell-title', l, x0 + cellW / 2, y0 - GAP - (cellTitles[i].length - k - 0.5) * lineHeight(fonts.label), fonts.label))
    if (xl.showLabels) {
      const lh = lineHeight(fonts.tick)
      for (const t of x.ticks) {
        if (!t.label) continue
        const tx = x0 + t.at * cellW
        const w = textWidth(t.label, fonts.tick)
        const ty = y0 + cellH + xPad(fonts.tick)
        if (x.rotate === 0) box('xtick', t.label, tx, ty + lh / 2, fonts.tick)
        else if (x.rotate === 90) box('xtick', t.label, tx, ty + w / 2, fonts.tick, 90)
        else box('xtick', t.label, tx - (w / 2) * Math.SQRT1_2, ty + (w / 2 + lh / 2) * Math.SQRT1_2, fonts.tick, 45)
      }
    }
    if (xl.showTitle) xl.titleLines.forEach((l, k) => box('xlabel', l, x0 + cellW / 2, y0 + cellH + xl.titleOffset + (k + 0.5) * lineHeight(fonts.label), fonts.label))
    if (yl.showLabels) for (const t of y.ticks) if (t.label) box('ytick', t.label, x0 - TICK_PAD - textWidth(t.label, fonts.tick) / 2, y0 + (1 - t.at) * cellH, fonts.tick)
    if (yl.showTitle) yLines.forEach((l, k) => box('ylabel', l, x0 - yl.titleOffset - (yLines.length - k - 0.5) * lineHeight(fonts.label), y0 + cellH / 2, fonts.label, 90))
    return { left: x0, top: y0, width: cellW, height: cellH, titleLines: cellTitles[i], x: xl, y: yl, annotations: [] }
  })

  // ---- legend
  let legend: Layout['legend'] = null
  if (lg) {
    const entries: NonNullable<Layout['legend']>['entries'] = []
    let lx = Math.max(0, (W - lg.width) / 2)
    let ly = titleH
    if (legendPos === 'bottom') ly = pageHeight - lg.height - cbarBottomH
    if (legendPos === 'right') {
      lx = W - legendRight + 1
      ly = gridTop
    }
    if (legendPos === 'inside') {
      const c = cells[0]
      const [cx, cy] = inside!.corner
      lx = c.left + (cx ? c.width - lg.width - 0.5 : 1)
      ly = c.top + (cy ? 0.5 : c.height - lg.height - 0.5)
    }
    m.legend.forEach((entry, i) => {
      const x = lx + (i % lg.cols) * lg.cell
      const y = ly + (Math.floor(i / lg.cols) + 0.5) * (lineHeight(fonts.legend) + 0.4)
      entries.push({ entry, label: lg.labels[i], x, y })
      box('legend', lg.labels[i], x + SYM + 1 + textWidth(lg.labels[i], fonts.legend) / 2, y, fonts.legend)
    })
    const cut = m.legend.filter((e, i) => lg.labels[i] !== plainLabel(e.label))
    if (cut.length) notes.push(`legend abbreviations: ${cut.map((e) => `${lg.labels[m.legend.indexOf(e)]} = ${plainLabel(e.label)}`).join('; ')}`)
    legend = { position: legendPos, entries }
  }

  // ---- colour bar
  let colorbar: Layout['colorbar'] = null
  if (colorbarColor && cbarBelow) {
    const left = (W - cbarLength) / 2
    const top = pageHeight - cbarBottomH + 1.5
    const title = [plainLabel(colorbarColor.label), cbarExp ? `(×10^${cbarExp})` : ''].filter(Boolean).join(' ')
    colorbar = { left, top, width: cbarLength, height: cbarW, ticks: cbarTicks, title, color: colorbarColor, horizontal: true }
    const ty = top + cbarW + TICK_PAD + lineHeight(fonts.tick) / 2
    for (const t of cbarTicks) if (t.label) box('cbar-tick', t.label, left + t.at * cbarLength, ty, fonts.tick)
    if (title) box('cbar-label', title, W / 2, ty + lineHeight(fonts.tick) / 2 + GAP + lineHeight(fonts.label) / 2, fonts.label)
  } else if (colorbarColor) {
    const first = cells[0]
    const gridH = nrows * cellH + vsep * (nrows - 1)
    const height = Math.min(gridH, 60)
    const cl = W - rightReserve + 2
    const top = first.top + (gridH - height) / 2
    const title = [plainLabel(colorbarColor.label), cbarExp ? `(×10^${cbarExp})` : ''].filter(Boolean).join(' ')
    colorbar = { left: cl, top, width: cbarW, height, ticks: cbarTicks, title, color: colorbarColor, horizontal: false }
    for (const t of cbarTicks) if (t.label) box('cbar-tick', t.label, cl + cbarW + TICK_PAD + textWidth(t.label, fonts.tick) / 2, top + (1 - t.at) * height, fonts.tick)
    if (title) {
      const tx = cl + cbarW + TICK_PAD + Math.max(...cbarTicks.map((k) => textWidth(k.label, fonts.tick))) + GAP + lineHeight(fonts.label) / 2
      box('cbar-label', title, tx, top + height / 2, fonts.label, 90)
    }
  }

  placeAnnotations(s.cellLabels === 'never' ? { ...m, cells: m.cells.map((c) => ({ ...c, annotations: c.annotations.filter((a) => !a.inCell) })) } : m, cells, fonts, boxes, notes)
  if (s.cellLabels === 'never' && m.cells.some((c) => c.annotations.some((a) => a.inCell))) notes.push('cell values left out on request (the data files hold every value)')

  if (pageHeight > maxHeightMm + 0.5) notes.push(`the figure is ${pageHeight.toFixed(0)} mm tall, more than the ${maxHeightMm} mm of this target; choose a larger target or more grid columns`)

  return { pageWidth: W, pageHeight, orientation, fonts, columns, rows: nrows, hsep, vsep, cells, title: titleLines.length ? { lines: titleLines, cx: W / 2, top: 0 } : null, legend, colorbar, boxes, notes }
}

/** Heatmap values go in only if every one fits its cell; other labels are kept greedily. */
function placeAnnotations(m: FigureModel, cells: CellLayout[], fonts: Fonts, boxes: Box[], notes: string[]) {
  m.cells.forEach((cm, i) => {
    if (!cm.annotations.length) return
    const c = cells[i]
    const pt = fonts.tick
    const placed = cm.annotations.map((a) => {
      const px = c.left + fraction(cm.x, a.x) * c.width
      const py = c.top + (1 - fraction(cm.y, a.y)) * c.height
      const w = textWidth(a.text, pt)
      const h = lineHeight(pt)
      const dy = a.dyPx / 5.6
      const cx = a.anchor === 'start' ? px + 1 + w / 2 : a.anchor === 'end' ? px - 1 - w / 2 : px
      return { a, px, py: py + dy, box: { role: 'annotation' as const, text: a.text, cx, cy: py + dy, w, h, angle: 0, pt } }
    })
    if (cm.annotations.some((a) => a.inCell)) {
      const cw = c.width / Math.max(1, cm.x.categories?.length ?? 1)
      const ch = c.height / Math.max(1, cm.y.categories?.length ?? 1)
      if (placed.some((p) => p.box.w > cw - 0.3 || p.box.h > ch)) {
        notes.push('cell values omitted: they do not fit the cells at this size (the data files hold every value)')
        return
      }
    }
    let dropped = 0
    for (const p of placed) {
      const inside = p.box.cx - p.box.w / 2 >= c.left && p.box.cx + p.box.w / 2 <= c.left + c.width && p.box.cy - p.box.h / 2 >= c.top && p.box.cy + p.box.h / 2 <= c.top + c.height
      if (!inside || boxes.some((b) => overlap(b, p.box))) {
        dropped++
        continue
      }
      boxes.push(p.box)
      c.annotations.push({ x: p.a.x, y: p.a.y, text: p.a.text, anchor: p.a.anchor, px: p.box.cx, py: p.box.cy })
    }
    if (dropped) notes.push(`${dropped} of ${placed.length} point labels omitted to avoid overlap`)
  })
}

/** A corner of the axes without data, large enough for a small legend: [right?, top?]. */
function emptyCorner(c: CellModel): [number, number] | null {
  if (c.color || !c.shapes.length) return null
  const corners: [number, number][] = [[1, 1], [0, 1], [1, 0], [0, 0]]
  const pts = c.shapes.flatMap((s) => s.pts).map(([x, y]) => [fraction(c.x, x), fraction(c.y, y)])
  for (const [r, t] of corners) {
    if (!pts.some(([x, y]) => (r ? x > 0.55 : x < 0.45) && (t ? y > 0.6 : y < 0.4))) return [r, t]
  }
  return null
}

type Pt = [number, number]
function polygon(b: Box, shrink: number): Pt[] {
  const a = (b.angle * Math.PI) / 180
  const w = Math.max(0, b.w / 2 - shrink)
  const h = Math.max(0, b.h / 2 - shrink)
  // y grows downwards, so a counter-clockwise rotation uses -sin
  return ([[-w, -h], [w, -h], [w, h], [-w, h]] as Pt[]).map(([x, y]) => [b.cx + x * Math.cos(a) + y * Math.sin(a), b.cy - x * Math.sin(a) + y * Math.cos(a)])
}

/** Separating-axis test for two rotated rectangles (0.15 mm of line spacing may touch). */
export function overlap(p: Box, q: Box, tolerance = 0.15): boolean {
  const A = polygon(p, tolerance)
  const B = polygon(q, tolerance)
  for (const poly of [A, B]) {
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = poly[i]
      const [x2, y2] = poly[(i + 1) % 4]
      const nx = y2 - y1
      const ny = x1 - x2
      const proj = (s: Pt[]) => s.map(([x, y]) => x * nx + y * ny)
      const a = proj(A)
      const b = proj(B)
      if (Math.max(...a) <= Math.min(...b) || Math.max(...b) <= Math.min(...a)) return false
    }
  }
  return true
}

export interface Problem {
  kind: 'overlap' | 'outside' | 'small'
  detail: string
}

export function checkLayout(l: Pick<Layout, 'boxes' | 'pageWidth' | 'pageHeight'>): Problem[] {
  const out: Problem[] = []
  l.boxes.forEach((a, i) => {
    if (a.pt < 6) out.push({ kind: 'small', detail: `${a.role} "${a.text}" at ${a.pt} pt` })
    if (polygon(a, 0).some(([x, y]) => x < -0.8 || y < -0.8 || x > l.pageWidth + 0.8 || y > l.pageHeight + 0.8)) out.push({ kind: 'outside', detail: `${a.role} "${a.text}" leaves the page` })
    for (let j = i + 1; j < l.boxes.length; j++) if (overlap(a, l.boxes[j])) out.push({ kind: 'overlap', detail: `${a.role} "${a.text}" and ${l.boxes[j].role} "${l.boxes[j].text}"` })
  })
  return out
}
