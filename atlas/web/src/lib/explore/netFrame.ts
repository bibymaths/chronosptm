// The network band's frame: what the time t changes (level bars and site rings, the sparkline playhead, halos, ▲ or
// ▼, dimming), as attributes by element id. NetCascade.svelte and NetSbgn.svelte draw their SVG once for a layout and
// its results; frameAttrs (pure) gives a frame and applyFrame writes it in place with setAttribute only, never adding,
// moving or removing an element. Values are the simulated values at the output time nearest t (nothing between two
// outputs is made up); a missing value stays missing. The levels, the sparklines and the node card's numbers are on the
// page's scale (scale.ts; `scaled`, cards.ts scaledCurves); the halos and ▲ ▼ compare the engine's own amounts, as the
// engine's tolerance is stated for them. Per frame this is a loop over the nodes, under a millisecond
// (200 species: about 0.5 ms in Node), so it stays TypeScript (the atlas's rule for hot loops); its cost is the
// attribute text, not arithmetic a kernel would shorten.
import type { SimResult } from '../engine/types'
import { fmtNum } from '../plots/segments'
import type { Change } from '../wasm/changepoints'
import type { EvidenceLookup } from './evidence'
import type { Box, Edge, Graph, Layout, Node, NodeKind } from './graph'

export type NetStyle = 'cascade' | 'sbgn'
/** By element id, the attributes to write. */
export type Frame = Map<string, Record<string, string>>
/** The engine's comparison tolerance, parity.json's (a ModelHandle's `parity` is one). */
export interface Tolerance {
  atol: number
  rtol: number
  factor: number
}
export interface Area {
  x: number
  y: number
  w: number
  h: number
}
/** What the pointer is on: a node (its key), an edge of the graph, or nothing. */
export type NetHover = { node: string } | { edge: Edge } | null

/** As fitted and your change on the page's scale (scale.ts; cards.ts scaledCurves), on the results' own times: what
 *  the sparklines, the levels and the node card's numbers draw. NaN where a value has none on that scale. */
export interface ScaledCurves {
  /** the page's scale in the band legend's words ("fold change", "log2 fold change (computed by the atlas)") */
  name: string
  fitted: SimResult
  changed: SimResult | null
  /** a species' curve's scale, in words ("fold change over t = 0") */
  words: (sbml: string) => string
  /** the words a hover card shows in place of a species' number at index i of as fitted or your change: why it has no
   *  value on the scale, or that it is at the solver's floor ("at the solver's floor (≤ atol 1e-8)": drawn as it is,
   *  never shown as digits); null: its number is shown (or it has no value at all) */
  why: (sbml: string, which: 'fitted' | 'changed', i: number) => string | null
}

/** The props of both renderers. */
/** A node's measured values at one measured time: under the curve cards' label for them ("measured", or how the atlas
 *  put them on the page's scale), each with its condition and replicate in words ("" where neither is stated). */
export interface MeasuredNear {
  t: number
  label: string
  points: { value: number; of: string }[]
}

/** What the hover card says of a node's measured values: those nearest in time, or why the card draws none of them
 *  ("not drawn: …", the card's own reason). */
export type MeasuredAt = MeasuredNear | { notDrawn: string }

export interface NetProps {
  graph: Graph
  /** cascadeLayout or sbgnLayout of `graph` (graph.ts); drawn 1 px to 1 px with a margin of PAD on every side */
  layout: Layout
  fitted: SimResult
  changed: SimResult | null
  t: number
  tolerance: Tolerance
  /** the network edges that join an edge's entities (evidence.ts evidenceLookup) */
  evidence: EvidenceLookup
  /** knobs.json's time_unit; null: the run names none */
  timeUnit: string | null
  /** node keys drawn dim */
  dim?: ReadonlySet<string>
  /** change points by "<node key>:fitted" and "<node key>:changed"; `at` indexes that result's times */
  changepoints?: ReadonlyMap<string, readonly Change[]>
  /** the curves on the page's scale; without it, the engine's amounts are drawn */
  scaled?: ScaledCurves | null
  /** a node's measured values at the measured time nearest t, on the page's scale as its card draws them (cards.ts
   *  nodeMeasured, nearestMeasured), or why its card draws none; null where it has none. Shown as given: nothing here
   *  converts it */
  measuredAt?: (nodeKey: string, t: number) => MeasuredAt | null
  onhover?: (h: NetHover) => void
  onpick?: (nodeKey: string) => void
}

export interface FrameOptions {
  graph: Graph
  /** the renderer's element id prefix */
  prefix: string
  style: NetStyle
  /** changed where |changed − fitted| > factor · (atol + rtol · |fitted|), the engine's comparison rule */
  tolerance: Tolerance
  dim?: ReadonlySet<string>
  /** the levels and the playhead on the page's scale (the halos and ▲ ▼ stay on the engine's amounts) */
  scaled?: Pick<ScaledCurves, 'fitted' | 'changed'> | null
}

export type Part = 'halo' | 'up' | 'down' | 'head' | 'level' | 'track'
/** The id of node i of the graph (its group without a part). */
export const nodeId = (prefix: string, i: number, part?: Part) => (part ? `${prefix}-n${i}-${part}` : `${prefix}-n${i}`)
export const edgeId = (prefix: string, j: number) => `${prefix}-e${j}`
/** The opacity of a dimmed node, and of an edge that touches one. */
export const DIM = '0.35'
export const EDGE_DIM = '0.25'

export const KIND_WORD: Record<NodeKind, string> = { kinase: 'kinase', site: 'site', tf: 'TF activity', mrna: 'mRNA', protein: 'protein', phospho: 'phospho' }

// ------------------------------------------------------------------ geometry shared by the SVG and the frame
/** The margin around a renderer's drawing (px): the halo and the ▲ or ▼ of a node on the layout's edge stay inside.
 *  The drawing is the layout's size plus PAD on every side; the layout's coordinates hold inside it. */
export const PAD = 8
const r2 = (v: number) => String(Math.round(v * 100) / 100)
/** A Cascade tile's sparkline: under its label, the tile's width less its padding. */
export const sparkArea = (b: Box): Area => ({ x: b.x + 6, y: b.y + 21, w: b.w - 12, h: b.h - 27 })
/** An SBGN glyph's level bar, at its foot (the site's level is its ring). */
export const levelBar = (b: Box): Area => ({ x: b.x + 6, y: b.y + b.h - 8, w: b.w - 12, h: 4 })
/** ▲ or ▼: on the top border near the right corner, clear of the label and the sparkline. */
export function markPath(b: Box, dir: 1 | -1): string {
  const cx = b.x + b.w - 10, cy = b.y
  return dir > 0 ? `M ${cx - 5} ${cy + 4} L ${cx} ${cy - 4} L ${cx + 5} ${cy + 4} Z` : `M ${cx - 5} ${cy - 4} L ${cx} ${cy + 4} L ${cx + 5} ${cy - 4} Z`
}
/** A site's ellipse from its top, clockwise: pathLength 100, so a dash of 100 · level draws the level. */
export function ringPath(b: Box): string {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, rx = b.w / 2, ry = b.h / 2
  return `M ${cx} ${cy - ry} A ${rx} ${ry} 0 0 1 ${cx} ${cy + ry} A ${rx} ${ry} 0 0 1 ${cx} ${cy - ry}`
}

// ------------------------------------------------------------------ values
/** The index of the time nearest t (the earlier of two as near); the first or last outside; -1 for no time. */
export function nearest(times: ArrayLike<number>, t: number): number {
  const n = times.length
  if (!n || Number.isNaN(t)) return -1
  if (t <= times[0]) return 0
  if (t >= times[n - 1]) return n - 1
  let lo = 0, hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) lo = mid
    else hi = mid
  }
  return t - times[lo] <= times[hi] - t ? lo : hi
}

/** A species' value at index i of a result; null where it has none (no species, not simulated, not finite). */
export function valueAt(r: SimResult | null, sbml: string | null, i: number): number | null {
  if (!r || sbml === null || i < 0) return null
  const v = r.series.get(sbml)?.[i]
  return v !== undefined && Number.isFinite(v) ? v : null
}

const ranges = new WeakMap<SimResult, Map<string, [number, number] | null>>()
/** The least and greatest finite value of a species in a result (a result is never changed: cached). */
function rangeIn(r: SimResult, sbml: string): [number, number] | null {
  let of = ranges.get(r)
  if (!of) ranges.set(r, (of = new Map()))
  let range = of.get(sbml)
  if (range === undefined) {
    let lo = Infinity, hi = -Infinity
    for (const v of r.series.get(sbml) ?? []) {
      if (!Number.isFinite(v)) continue
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    range = lo <= hi ? [lo, hi] : null
    of.set(sbml, range)
  }
  return range
}

/** The range a node's sparkline and level are drawn on: of as fitted and your change together; null: no curve. */
export function curveRange(n: Node, fitted: SimResult, changed: SimResult | null): [number, number] | null {
  if (n.sbml_id === null) return null
  const a = rangeIn(fitted, n.sbml_id), b = changed ? rangeIn(changed, n.sbml_id) : null
  if (!a || !b) return a ?? b
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])]
}

/** ▲ (1) or ▼ (-1) where your change leaves the tolerance around as fitted; 0 within it or where either is missing. */
export function direction(f: number | null, c: number | null, tol: Tolerance): -1 | 0 | 1 {
  if (f === null || c === null) return 0
  const d = c - f
  return Math.abs(d) > tol.factor * (tol.atol + tol.rtol * Math.abs(f)) ? (d > 0 ? 1 : -1) : 0
}

/** A halo's stroke: wider for a larger change relative to as fitted, from 2.5 to 6 px; a change from 0 is the widest. */
const haloWidth = (f: number, c: number) => r2(Math.min(6, Math.max(2.5, (Math.abs(c - f) / Math.abs(f)) * 16)))
const fraction = (t: number, t0: number, t1: number) => (t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0)

// ------------------------------------------------------------------ the frame
const HIDDEN = { visibility: 'hidden' }

/** The attributes of every element the time t changes, for every node of `layout` and every edge it draws. */
export function frameAttrs(layout: Layout, fitted: SimResult, changed: SimResult | null, t: number, o: FrameOptions): Frame {
  const frame: Frame = new Map()
  const fi = nearest(fitted.times, t), ci = changed ? nearest(changed.times, t) : -1
  const u = fraction(t, fitted.times[0], fitted.times[fitted.times.length - 1])
  // on the page's scale (the same times): the levels and the playhead's curve
  const sf = o.scaled?.fitted ?? fitted, sc = o.scaled ? o.scaled.changed : changed
  o.graph.nodes.forEach((n, i) => {
    const box = layout.nodes.get(n.key)
    if (!box) return
    const id = (part?: Part) => nodeId(o.prefix, i, part)
    const f = valueAt(fitted, n.sbml_id, fi), c = valueAt(changed, n.sbml_id, ci)
    const dir = direction(f, c, o.tolerance)
    const range = curveRange(n, sf, sc)
    frame.set(id(), { opacity: o.dim?.has(n.key) ? DIM : '1' })
    frame.set(id('halo'), dir ? { visibility: 'visible', 'data-dir': dir > 0 ? 'up' : 'down', 'stroke-width': haloWidth(f!, c!) } : HIDDEN)
    frame.set(id('up'), { visibility: dir > 0 ? 'visible' : 'hidden' })
    frame.set(id('down'), { visibility: dir < 0 ? 'visible' : 'hidden' })
    if (o.style === 'cascade') {
      const a = sparkArea(box), x = r2(a.x + a.w * u)
      frame.set(id('head'), range ? { visibility: 'visible', x1: x, x2: x } : HIDDEN)
    } else {
      // the level of your change where there is one, else of as fitted; a constant curve is half full (its card says
      // "constant"). No value now: neither the level nor its track, so it never looks like a level at its least.
      const v = changed ? valueAt(sc, n.sbml_id, ci) : valueAt(sf, n.sbml_id, fi)
      const level = v === null || !range ? null : range[1] === range[0] ? 0.5 : (v - range[0]) / (range[1] - range[0])
      frame.set(id('level'), level === null ? HIDDEN
        : n.kind === 'site' ? { visibility: 'visible', 'stroke-dasharray': `${r2(level * 100)} 100` }
        : { visibility: 'visible', width: r2(levelBar(box).w * level) })
      frame.set(id('track'), level === null ? HIDDEN : { visibility: 'visible' })
    }
  })
  layout.edges.forEach((e, j) => frame.set(edgeId(o.prefix, j), { opacity: o.dim && (o.dim.has(e.from) || o.dim.has(e.to)) ? EDGE_DIM : '1' }))
  return frame
}

const found = new WeakMap<object, Map<string, Element>>()
function index(root: ParentNode): Map<string, Element> {
  const byId = new Map<string, Element>()
  for (const el of Array.from(root.querySelectorAll('[id]'))) byId.set(el.getAttribute('id')!, el)
  found.set(root, byId)
  return byId
}

/** Writes a frame into the elements under `root`: setAttribute only, and only where the value differs. The elements
 *  are found once, and again (at most once a frame) after a re-render replaced one or gave it another id; an id
 *  `root` does not hold is skipped. */
export function applyFrame(root: ParentNode, frame: Frame): void {
  let byId = found.get(root)
  let fresh = false
  const held = (el: Element | undefined, id: string): el is Element => !!el && el.isConnected && el.getAttribute('id') === id
  for (const [id, attrs] of frame) {
    let el = byId?.get(id)
    if (!held(el, id) && !fresh) {
      byId = index(root)
      fresh = true
      el = byId.get(id)
    }
    if (!held(el, id)) continue
    for (const name in attrs) if (el.getAttribute(name) !== attrs[name]) el.setAttribute(name, attrs[name])
  }
}

// ------------------------------------------------------------------ the static drawing
/** Sparkline paths are in whole 1/SPARK_SCALE px, drawn under scale(1 / SPARK_SCALE). */
export const SPARK_SCALE = 10

/** A curve in a sparkline's area, in whole tenths of a px: x on [t0, t1], y on [lo, hi] (a flat curve through the
 *  middle); broken at a missing value. Built once per result for every node, never per frame. Its cost is the text,
 *  not the arithmetic (one multiply-add a point, nothing a SIMD kernel would shorten): integers write about four
 *  times faster than decimals (200 species: about 8 ms a result, against 30). */
export function sparkPath(times: ArrayLike<number>, values: ArrayLike<number>, a: Area, t0: number, t1: number, lo: number, hi: number): string {
  const span = t1 - t0, range = hi - lo, foot = a.y + a.h, middle = a.y + a.h / 2
  let d = '', open = false
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!Number.isFinite(v)) {
      open = false
      continue
    }
    const t = times[i]
    const x = a.x + (span > 0 ? (t <= t0 ? 0 : t >= t1 ? a.w : (a.w * (t - t0)) / span) : 0)
    const y = range > 0 ? foot - (a.h * (v - lo)) / range : middle
    d += (d ? (open ? ' L' : ' M') : 'M') + Math.round(x * SPARK_SCALE) + ' ' + Math.round(y * SPARK_SCALE)
    open = true
  }
  return d
}

/** The x of each change point in a sparkline's area: the time of its `at` in the result it was found on. */
export function tickXs(changes: readonly Change[] | undefined, r: SimResult | null, a: Area, t0: number, t1: number): number[] {
  if (!changes || !r) return []
  return changes.flatMap((c) => {
    const at = r.times[c.at]
    return at === undefined || !Number.isFinite(at) ? [] : [Math.round((a.x + a.w * fraction(at, t0, t1)) * 100) / 100]
  })
}

/** The y span of a change-point tick: as fitted's stand on the sparkline's foot, your change's hang from its top, so
 *  the two never meet (a shared time included) and differ by place, not by colour alone. */
export function tickY(a: Area, curve: 'fitted' | 'changed'): [number, number] {
  return curve === 'fitted' ? [a.y + a.h - 5, a.y + a.h] : [a.y, a.y + 5]
}

/** Where a card goes in a box `width` × `height` (the window: the card is position: fixed, netView.svelte.ts): right of
 *  its anchor and level with its top where it fits, else left; above it in the lower half. It is never taller than the
 *  box has room for on that side, so nothing of it is out of sight: an edge card shows the evidence rows that fit and
 *  ends with how many more there are (rowsThatFit), a node card the rows that fit, with the line naming its measured
 *  values' scale (nodeRowsThatFit). */
export function cardStyle(a: Area, width: number, height: number, cardWidth = 280): string {
  const x = a.x + a.w + 8 + cardWidth <= width ? `left: ${a.x + a.w + 8}px` : `right: ${width - a.x + 8}px`
  const upper = a.y < height / 2
  const y = upper ? `top: ${a.y}px` : `bottom: ${height - a.y - a.h}px`
  return `${x}; ${y}; max-height: ${Math.max(0, upper ? height - a.y : a.y + a.h)}px`
}

/** How many of an edge card's evidence rows it shows: all where the last ends within `limit` (the card's room, from its
 *  top to the inside of its bottom edge); else as many whole rows as leave room for the "N more" line (`more` px)
 *  after them. `bottoms`: each row's bottom from the card's top, in order (px). */
export function rowsThatFit(bottoms: readonly number[], limit: number, more: number): number {
  if (!bottoms.length || bottoms[bottoms.length - 1] <= limit) return bottoms.length
  let n = 0
  while (n < bottoms.length && bottoms[n] + more <= limit) n++
  return n
}

/** How many of a node card's rows it shows: all where they end within `limit` with the measured values' label line
 *  (`tail` px, where the card has one) under them; else as many whole rows as leave room for the "N more" line (`more`
 *  px) and, where a measured row is among them, the label line under it. A measured row is never shown without that
 *  line, and the line never without a measured row: the line is never the part cut. `first`: the first measured row's
 *  index (-1: none); `bottoms`: each row's bottom from the card's top, in order (px). */
export function nodeRowsThatFit(bottoms: readonly number[], limit: number, more: number, tail: number, first: number): number {
  const all = bottoms.length
  const withTail = first >= 0 && first < all ? tail : 0
  if (!all || bottoms[all - 1] + withTail <= limit) return all
  let n = 0
  while (n < all && bottoms[n] + more + (first >= 0 && n >= first ? withTail : 0) <= limit) n++
  return n
}

// ------------------------------------------------------------------ the node's hover card
export interface CardRow {
  label: string
  value: string
  /** ▲ or ▼ against as fitted; the difference itself is never shown */
  dir?: 1 | -1
  /** a label that may wrap (a measured value's condition and replicate) */
  wrap?: true
}
export interface NodeCard {
  title: string
  kind: string
  /** the numbers' scale in words, when the page gives its scale (ScaledCurves) */
  scale?: string
  rows: CardRow[]
  /** the measured values' label where it is not plain "measured" (the atlas put them on the page's scale) */
  measured?: string
}

/** A row of a node's hover card that is about its measured values (a value, why none is drawn, or that it has none). */
export const isMeasuredRow = (r: CardRow): boolean => r.label === 'measured' || r.label.startsWith('measured,')

/** The hover card of a node at t: as fitted, your change (when there is one), "constant" when both curves hold one
 *  value throughout, and the measured values nearest in time (when the page gives them: each a row naming its kind,
 *  its condition and replicate, and its time; "no measured value" where there is none, never 0); "no value" where a
 *  model value is missing. With `scaled`, the numbers are on the page's scale, named; a value with none there says why, and one at the
 *  solver's floor says so in place of its digits; ▲ or ▼ always compare the engine's amounts. */
export function nodeCard(n: Node, fitted: SimResult, changed: SimResult | null, t: number,
  o: { tolerance: Tolerance; timeUnit: string | null; measuredAt?: NetProps['measuredAt']; scaled?: ScaledCurves | null }): NodeCard {
  const show = (v: number | null) => (v === null ? 'no value' : fmtNum(v))
  const sc = o.scaled ?? null
  /** the number on the page's scale at index i, or the words in its place (no value there, at the solver's floor) */
  const said = (which: 'fitted' | 'changed', i: number, raw: number | null) => {
    if (!sc || n.sbml_id === null) return show(raw)
    const words = sc.why(n.sbml_id, which, i)
    if (words !== null) return words
    return show(valueAt(which === 'fitted' ? sc.fitted : sc.changed, n.sbml_id, i))
  }
  const fi = nearest(fitted.times, t)
  const f = valueAt(fitted, n.sbml_id, fi)
  const rows: CardRow[] = [{ label: 'as fitted', value: said('fitted', fi, f) }]
  if (changed) {
    const ci = nearest(changed.times, t)
    const c = valueAt(changed, n.sbml_id, ci), dir = direction(f, c, o.tolerance)
    rows.push(dir ? { label: 'your change', value: said('changed', ci, c), dir } : { label: 'your change', value: said('changed', ci, c) })
  }
  const range = curveRange(n, sc?.fitted ?? fitted, sc ? sc.changed : changed)
  if (range && range[0] === range[1]) rows.push({ label: 'over time', value: 'constant' })
  const m = o.measuredAt ? o.measuredAt(n.key, t) : undefined
  if (m === null) rows.push({ label: 'measured', value: 'no measured value' })
  else if (m && 'notDrawn' in m) rows.push({ label: 'measured', value: m.notDrawn })
  else if (m) {
    const at = `${fmtNum(m.t)}${o.timeUnit ? ` ${o.timeUnit}` : ''}`
    for (const p of m.points) rows.push(p.of ? { label: `measured, ${p.of}, ${at}`, value: show(p.value), wrap: true } : { label: `measured, ${at}`, value: show(p.value) })
  }
  return {
    title: n.label ?? n.id, kind: KIND_WORD[n.kind], ...(sc && n.sbml_id !== null ? { scale: sc.words(n.sbml_id) } : {}), rows,
    ...(m && 'points' in m && m.label !== 'measured' ? { measured: m.label } : {}),
  }
}

/** Each path of a layout with the graph's edge it draws (layout and frame share the index j). */
export function drawnEdges(g: Graph, layout: Layout): { j: number; d: string; edge: Edge | undefined }[] {
  const byEnds = new Map(g.edges.map((e) => [`${e.from}\n${e.to}`, e]))
  return layout.edges.map((p, j) => ({ j, d: p.d, edge: byEnds.get(`${p.from}\n${p.to}`) }))
}

/** The nodes of a layout, each with its index in the graph (the frame's ids) and its box. */
export function drawnNodes(g: Graph, layout: Layout): { n: Node; i: number; box: Box }[] {
  return g.nodes.flatMap((n, i) => {
    const box = layout.nodes.get(n.key)
    return box ? [{ n, i, box }] : []
  })
}
