// The network band of the Explorer: the graph of a run's knobs.json and its two layouts, Cascade and SBGN. Pure and
// deterministic; units are CSS px.
import type { Knobs, KnobSpecies } from '../engine/types'
import { PT_MM, textWidth } from '../../vendor/pkv/lib/tikz/metrics'

export type NodeKind = KnobSpecies['kind']

export interface Node {
  /** "<kind>:<id>" */
  key: string
  kind: NodeKind
  /** the kinase, site or gene id */
  id: string
  label: string | null
  /** the end of the label that stays whole when a tile cuts it: a site's own name, after its gene's */
  keep?: string
  /** the species of knobs.json that carries this node's value; null where the model has none */
  sbml_id: string | null
}

export interface Edge {
  from: string
  to: string
  /** 'translation' (mRNA -> protein) and 'site-of' (site -> protein) are not in knobs.edges: no parameter, no value */
  kind: 'kinase-site' | 'tf-gene' | 'translation' | 'site-of'
  param: string | null
  value: number | null
  sign: number
}

export interface Graph {
  nodes: Node[]
  edges: Edge[]
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
  /** the node's label (else its id) as drawn at LABEL_PX: cut with "…" where the whole of it does not fit */
  text: string
}

/** d: an SVG path of M, L and C commands from the edge of `from`'s box to the edge of `to`'s. */
export interface Path {
  from: string
  to: string
  d: string
}

export interface Layout {
  nodes: Map<string, Box>
  edges: Path[]
  width: number
  height: number
  /** by lane, the height in px of each lane that does not fit in the box; in SBGN 'protein' is the gene grid */
  overflow: Map<NodeKind, number>
}

export const LABEL_PX = 11
const LABEL_PAD = 6

export const LANES: readonly { kind: NodeKind; title: string }[] = [
  { kind: 'kinase', title: 'Kinases' },
  { kind: 'site', title: 'Sites' },
  { kind: 'tf', title: 'TF activity' },
  { kind: 'mrna', title: 'mRNA' },
  { kind: 'protein', title: 'Protein' },
]

// ------------------------------------------------------------------ the graph
/** The id PhosKinTime's SBML gives an element (atlas/build/engine.py, sid and ident); null for a name with no token. */
function ident(prefix: string, ...parts: string[]): string | null {
  const tokens = [prefix, ...parts].map((p) => p.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, ''))
  if (tokens.includes('')) return null
  const id = tokens.join('_')
  return /^[A-Za-z_]/.test(id) ? id : `id_${id}`
}

export function buildGraph(k: Knobs): Graph {
  const species = new Set(k.species.map((s) => `${s.kind} ${s.sbml_id}`))
  const nodes: Node[] = []
  // the prefixes, in the order atlas/build/engine.py chooses between them
  const add = (kind: NodeKind, id: string, label: string | null, ...candidates: (string | null)[]) => {
    const sbml_id = candidates.find((c) => c !== null && species.has(`${kind} ${c}`)) ?? null
    nodes.push({ key: `${kind}:${id}`, kind, id, label, sbml_id })
  }
  for (const x of k.kinases) add('kinase', x.id, x.label, ident('Kt', x.id), ident('K', x.id))
  // a site's label names its gene too: two genes can have a site of the same name
  const geneName = (id: string) => k.genes.find((g) => g.id === id)?.label ?? id
  for (const s of k.sites) {
    const keep = s.label ?? s.id
    add('site', s.id, `${geneName(s.gene)} ${keep}`, s.label ? ident('X', s.gene, s.label) : ident('X', s.id))
    nodes[nodes.length - 1].keep = keep
  }
  for (const t of new Set(k.edges.filter((e) => e.kind === 'tf-gene').map((e) => e.from)))
    add('tf', t, k.genes.find((g) => g.id === t)?.label ?? null, ...['TFD', 'Ptotal', 'Kt', 'K'].map((p) => ident(p, t)))
  for (const g of k.genes) add('mrna', g.id, g.label, ident('R', g.id))
  for (const g of k.genes) add('protein', g.id, g.label, ident('Ptotal', g.id), ident('P', g.id))

  const edges: Edge[] = k.edges.map((e) => ({
    from: e.kind === 'kinase-site' ? `kinase:${e.from}` : `tf:${e.from}`,
    to: e.kind === 'kinase-site' ? `site:${e.to}` : `mrna:${e.to}`,
    kind: e.kind, param: e.param, value: e.value, sign: Math.sign(e.value ?? 0),
  }))
  for (const g of k.genes)
    edges.push({ from: `mrna:${g.id}`, to: `protein:${g.id}`, kind: 'translation', param: null, value: null, sign: 1 })
  for (const s of k.sites)
    edges.push({ from: `site:${s.id}`, to: `protein:${s.gene}`, kind: 'site-of', param: null, value: null, sign: 0 })
  return { nodes, edges }
}

// ------------------------------------------------------------------ drawing
const widthPx = (s: string) => textWidth(s, LABEL_PX) / PT_MM

/** `text`, or its longest start that fits with `end` after it; null if not even one character does. */
function cut(text: string, room: number, end: string): string | null {
  if (widthPx(text + end) <= room) return text + end
  const chars = [...text]
  do chars.pop()
  while (chars.length && widthPx(`${chars.join('')}…${end}`) > room)
  return chars.length ? `${chars.join('')}…${end}` : null
}

function box(n: Node, x: number, y: number, w: number, h: number): Box {
  const full = n.label ?? n.id, room = w - 2 * LABEL_PAD
  let text = full
  if (widthPx(full) > room) {
    // a site: its gene is cut and its own name kept; the name is cut only where it does not fit by itself
    const { keep } = n
    text = (keep === undefined ? cut(full, room, '')
      : cut(full.slice(0, -keep.length - 1), room, ` ${keep}`) ?? cut(keep, room, '')) ?? '…'
  }
  return { x, y, w, h, text }
}

const byKey = (a: Node, b: Node) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
const ofKind = (g: Graph, kind: NodeKind) => g.nodes.filter((n) => n.kind === kind).sort(byKey)
/** The height of n tiles of height h, one under the other. */
const stack = (n: number, h: number, gap: number) => (n ? n * (h + gap) - gap : 0)

type Point = [number, number]
const at = ([x, y]: Point) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`

/** A path through the points (each leg horizontal or vertical) with its corners rounded by a cubic. */
function route(points: Point[], radius = 5): string {
  let d = `M ${at(points[0])}`
  for (let i = 1; i < points.length - 1; i++) {
    const [a, p, b] = [points[i - 1], points[i], points[i + 1]]
    const toward = (q: Point): Point => {
      const length = Math.hypot(q[0] - p[0], q[1] - p[1])
      const r = Math.min(radius, length / 2)
      return length ? [p[0] + ((q[0] - p[0]) * r) / length, p[1] + ((q[1] - p[1]) * r) / length] : p
    }
    d += ` L ${at(toward(a))} C ${at(p)} ${at(p)} ${at(toward(b))}`
  }
  return `${d} L ${at(points[points.length - 1])}`
}

// ------------------------------------------------------------------ Cascade
const TILE = { w: 104, h: 56, gap: 8 }
/** the least width between the tiles of two lanes, for their edges */
const GUTTER = 24

/** Five lanes left to right, each in the order of 4 barycentric sweeps; a lane taller than the box scrolls. */
export function cascadeLayout(g: Graph, size: { width: number; height: number }): Layout {
  const lanes = LANES.map((l) => ofKind(g, l.kind))
  const laneOf = new Map(lanes.flatMap((lane, i) => lane.map((n) => [n.key, i] as const)))
  const drawn = g.edges.filter((e) => e.kind !== 'site-of' && laneOf.has(e.from) && laneOf.has(e.to))
  const neighbours = new Map<string, string[]>(g.nodes.map((n) => [n.key, []]))
  for (const e of drawn) {
    neighbours.get(e.from)!.push(e.to)
    neighbours.get(e.to)!.push(e.from)
  }

  // the place of a node in its lane, from the lane's middle
  const place = new Map<string, number>()
  const settle = (lane: Node[]) => lane.forEach((n, i) => place.set(n.key, i - (lane.length - 1) / 2))
  lanes.forEach(settle)
  for (let sweep = 0; sweep < 4; sweep++) {
    const step = sweep % 2 ? -1 : 1
    for (let i = step > 0 ? 1 : lanes.length - 2; i >= 0 && i < lanes.length; i += step) {
      const mean = new Map(lanes[i].map((n) => {
        const near = neighbours.get(n.key)!.filter((k) => (laneOf.get(k)! - i) * step < 0)
        return [n.key, near.length ? near.reduce((sum, k) => sum + place.get(k)!, 0) / near.length : place.get(n.key)!]
      }))
      lanes[i].sort((a, b) => mean.get(a.key)! - mean.get(b.key)! || byKey(a, b))
      settle(lanes[i])
    }
  }

  const laneWidth = Math.max(size.width / lanes.length, TILE.w + GUTTER)
  const nodes = new Map<string, Box>()
  const overflow = new Map<NodeKind, number>()
  let height = size.height
  lanes.forEach((lane, i) => {
    const total = stack(lane.length, TILE.h, TILE.gap)
    if (total > size.height) overflow.set(LANES[i].kind, total)
    height = Math.max(height, total)
    const top = Math.max(0, (size.height - total) / 2)
    lane.forEach((n, j) => nodes.set(n.key, box(n, i * laneWidth + (laneWidth - TILE.w) / 2, top + j * (TILE.h + TILE.gap), TILE.w, TILE.h)))
  })

  // every drawn edge joins neighbouring lanes, so a cubic between their facing sides crosses no tile
  const edges = drawn.map(({ from, to }) => {
    const a = nodes.get(from)!, b = nodes.get(to)!
    const start: Point = [a.x + a.w, a.y + a.h / 2], end: Point = [b.x, b.y + b.h / 2]
    const middle = (start[0] + end[0]) / 2
    return { from, to, d: `M ${at(start)} C ${at([middle, start[1]])} ${at([middle, end[1]])} ${at(end)}` }
  })
  return { nodes, edges, width: laneWidth * lanes.length, height, overflow }
}

// ------------------------------------------------------------------ SBGN
const KINASE = { w: 104, h: 40, gap: 8 }
const TF = { w: 104, h: 40, gap: 8 }
const SITE = { w: 88, h: 20, gap: 4 }
const PROTEIN = { w: 104, h: 40 }
const MRNA = { w: 104, h: 32 }
/** a gene's cell: a gutter for the edges that come into it, then its glyphs; CELL from one cell to the next */
const CELL = 128
const CELL_GUTTER = 16
/** between the sites and their protein, the protein and its mRNA, the rows of genes, and under the kinases */
const SITE_TO_PROTEIN = 12
const PROTEIN_TO_MRNA = 20
const ROW_GAP = 24
const CHANNEL = 24
const TF_CHANNEL = 16

/**
 * Kinases in one row at the top, TFs down the left side, and a grid of genes: the sites over their protein, its mRNA
 * under it. Edges run in the gutters and channels between the glyphs.
 */
export function sbgnLayout(g: Graph, size: { width: number; height: number }): Layout {
  const kinases = ofKind(g, 'kinase'), tfs = ofKind(g, 'tf'), proteins = ofKind(g, 'protein')
  const byId = new Map(g.nodes.map((n) => [n.key, n]))
  const sitesOf = new Map<string, Node[]>(proteins.map((p) => [p.key, []]))
  for (const e of g.edges) if (e.kind === 'site-of') sitesOf.get(e.to)?.push(byId.get(e.from)!)

  const gridX = tfs.length ? TF.w + TF_CHANNEL : 0
  const columns = Math.max(1, Math.floor((size.width - gridX) / CELL))
  const gridTop = kinases.length ? KINASE.h + CHANNEL : 0
  const kinaseRow = stack(kinases.length, KINASE.w, KINASE.gap)
  const width = Math.max(size.width, kinaseRow, gridX + Math.min(columns, proteins.length) * CELL)

  const nodes = new Map<string, Box>()
  kinases.forEach((n, i) => nodes.set(n.key, box(n, (width - kinaseRow) / 2 + i * (KINASE.w + KINASE.gap), 0, KINASE.w, KINASE.h)))
  tfs.forEach((n, i) => nodes.set(n.key, box(n, 0, gridTop + i * (TF.h + TF.gap), TF.w, TF.h)))

  /** by the key of a gene's sites, mRNA and protein: its cell's left side, and the middle of the channel under its row */
  const cell = new Map<string, { x: number; under: number }>()
  let top = gridTop
  for (let first = 0; first < proteins.length; first += columns) {
    const row = proteins.slice(first, first + columns)
    const proteinY = top + Math.max(...row.map((p) => stack(sitesOf.get(p.key)!.length, SITE.h, SITE.gap))) + SITE_TO_PROTEIN
    const mrnaY = proteinY + PROTEIN.h + PROTEIN_TO_MRNA
    const under = mrnaY + MRNA.h + ROW_GAP / 2
    row.forEach((p, i) => {
      const x = gridX + i * CELL, glyphs = x + CELL_GUTTER
      const sites = sitesOf.get(p.key)!.sort(byKey)
      const sitesTop = proteinY - SITE_TO_PROTEIN - stack(sites.length, SITE.h, SITE.gap)
      sites.forEach((s, j) => nodes.set(s.key, box(s, glyphs + (PROTEIN.w - SITE.w) / 2, sitesTop + j * (SITE.h + SITE.gap), SITE.w, SITE.h)))
      const mrna = byId.get(`mrna:${p.id}`)!
      nodes.set(p.key, box(p, glyphs, proteinY, PROTEIN.w, PROTEIN.h))
      nodes.set(mrna.key, box(mrna, glyphs, mrnaY, MRNA.w, MRNA.h))
      for (const n of [p, mrna, ...sites]) cell.set(n.key, { x, under })
    })
    top = under + ROW_GAP / 2
  }

  const edges = g.edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)).map(({ from, to, kind }) => {
    const a = nodes.get(from)!, b = nodes.get(to)!
    const aMid = a.y + a.h / 2, bMid = b.y + b.h / 2
    let points: Point[]
    if (kind === 'kinase-site') {
      const channel = gridTop - CHANNEL / 2, gutter = cell.get(to)!.x + 5
      points = [[a.x + a.w / 2, a.y + a.h], [a.x + a.w / 2, channel], [gutter, channel], [gutter, bMid], [b.x, bMid]]
    } else if (kind === 'tf-gene') {
      const { x, under } = cell.get(to)!
      const side = a.x + a.w + TF_CHANNEL / 2, gutter = x + 11
      points = [[a.x + a.w, aMid], [side, aMid], [side, under], [gutter, under], [gutter, bMid], [b.x, bMid]]
    } else if (kind === 'site-of') {
      // down the free margin beside the sites under this one
      const margin = b.x + b.w - (PROTEIN.w - SITE.w) / 4
      points = [[a.x + a.w, aMid], [margin, aMid], [margin, b.y]]
    } else {
      points = [[a.x + a.w / 2, a.y], [b.x + b.w / 2, b.y + b.h]]
    }
    return { from, to, d: route(points) }
  })

  const tfBottom = gridTop + stack(tfs.length, TF.h, TF.gap)
  const overflow = new Map<NodeKind, number>()
  if (top > size.height) overflow.set('protein', top)
  if (tfBottom > size.height) overflow.set('tf', tfBottom)
  return { nodes, edges, width, height: Math.max(size.height, top, tfBottom), overflow }
}
