// chronosptm atlas: types for the vendored livegraph 1.0.0 viewer (viewer.js; MIT, Copyright (c) 2026 Aditya Mishra),
// written from livegraph's docs/SCHEMA.md, the header of viewer.js and its exports (onPick's null is from its pick()
// code; select and focusGroup take null as their code does, to clear). Only what those state is typed here, and what
// the atlas's patches add (CHANGES.md): the layoutKernel option, and Zen mode's three layers (norm "fitted").

export type Theme = 'midnight' | 'graphite' | 'daylight'
export type Mode = 'orbit' | 'flow'
export type Labels = 'off' | 'tap' | 'all'
export type Shape = 'circle' | 'diamond' | 'square' | 'triangle' | 'hexagon' | 'pill' | 'ring' | 'star' | 'pentagon' | 'plus' | 'wedge'

export interface Group {
  id: string
  label?: string
  color?: string
  shape?: Shape
  order?: number
}

export interface Kind {
  label?: string
  /** hub: bright anchor; mover: small satellite */
  role?: 'hub' | 'node' | 'mover'
  size?: number
  shape?: Shape
}

export interface Node {
  id: string
  label?: string
  group?: string
  kind?: string
  size?: number
  shape?: Shape
  value?: number | null
  valueLabel?: string
  unit?: string
  info?: string
  attrs?: Record<string, string>
  /** false keeps the node's label off, except when it is selected */
  tag?: boolean
}

export interface Link {
  /** `source->target` when left out */
  id?: string
  source: string
  target: string
  /** 1 solid with an arrow, -1 dashed with a bar, 0 neutral */
  sign?: 1 | -1 | 0
  directed?: boolean
  /** kept in the file; the viewer does not draw them */
  weight?: number
  kind?: string
}

export interface Meta {
  title?: string
  subtitle?: string
  note?: string
  value?: {
    label?: string
    unit?: string
    scale?: 'level' | 'diverging'
    /** (atlas patch) 'fitted': every value of a node divided by its as-fitted peak (Graph.fitted), drawn as Zen's three
     *  layers */
    norm?: 'node' | 'range' | 'group' | 'global' | 'fitted'
    /** (atlas patch, norm 'fitted') the most a fill is drawn at, in units of the as-fitted peak (1.5 when left out) */
    cap?: number
    /** (atlas patch, norm 'fitted') where the values come from, in words: under every card */
    source?: string
    /** (atlas patch, norm 'fitted') why your change is as fitted, when it is: beside the card's fill */
    same?: string | null
  }
  /** (atlas patch) one legend line in place of the value's and the measured data's rows */
  legend?: string
  /** duration: seconds that one full playback takes */
  time?: { unit?: string; duration?: number }
  links?: { positive?: string; negative?: string }
  particleLabel?: string
  /** false hides the point in the middle */
  core?: boolean
}

export interface Measured {
  t: number[]
  y: number[]
  /** null: no SD at that time */
  sd?: (number | null)[]
  /** (atlas patch, norm 'fitted') the measured values in words, on the card */
  label?: string
}

export interface Event {
  t?: number
  label?: string
  nodes?: string[]
  group?: string
}

/** a livegraph/1 graph */
export interface Graph {
  format?: 'livegraph/1'
  meta?: Meta
  groups?: Group[]
  kinds?: Record<string, Kind>
  nodes: Node[]
  links?: Link[]
  particles?: Record<string, number>
  time?: number[]
  /** one value per entry of time; null means no value */
  series?: Record<string, (number | null)[]>
  linkSeries?: Record<string, (number | null)[]>
  data?: Record<string, Measured>
  events?: Event[]
  /** (atlas patch, norm 'fitted') as fitted: one value per entry of time, beside `series` (your change) */
  fitted?: Record<string, (number | null)[]>
  /** (atlas patch, norm 'fitted') the words a card shows in place of a node's number at index i of a layer; null: the
   *  number. A function, so not part of livegraph/1's JSON: the atlas mounts the viewer in its own page. */
  words?: (nodeId: string, layer: 'fitted' | 'series', i: number) => string | null
}

/** a live message; parts can be combined. Time must not go backwards. */
export interface Message {
  t?: number
  values?: Record<string, number | null>
  links?: Record<string, number | null>
  events?: Event[]
  add?: { groups?: Group[]; nodes?: Node[]; links?: Link[]; particles?: Record<string, number> }
  remove?: { nodes?: string[]; links?: string[] }
  snapshot?: Graph
}

export interface Options {
  theme?: Theme
  mode?: Mode
  labels?: Labels
  /** the address of a WebSocket or of server-sent events */
  live?: string
  /** called with the picked node's id, and with null when the pick is cleared */
  onPick?: (nodeId: string | null) => void
  /** (atlas patch, CHANGES.md) runs the layout iterations in place of the viewer's own loop: given the seeded layout,
   *  it resolves with the positions. Until it does, the nodes stay at the seeded positions; a result that comes after
   *  the graph changed again is dropped; when it rejects, the viewer warns once and lays out by itself from then on. */
  layoutKernel?: (input: LayoutInput) => Promise<LayoutPositions>
  /** (atlas patch) the theme stays opts.theme (midnight when left out): no Theme row, and setTheme keeps it */
  lockTheme?: boolean
  /** (atlas patch) the width (px) below which the viewer takes its narrow layout; 700 when left out */
  narrowBelow?: number
  /** (atlas patch) fit the whole graph, in any turn, inside the area the legend, the toolbar and the time bar leave
   *  free (refit as the viewer resizes) */
  fitFree?: boolean
  /** (atlas patch) called with the mode the user chose on the viewer's own switch (not with setMode's) */
  onMode?: (mode: Mode) => void
}

/** (atlas patch) what Zen's Flow draws: σ on its own grid `t` (src/lib/zen/flow.ts). Each node's term by node id (null
 *  missing: no dots), the total (null missing), their largest values (the dots' and the heartbeat's scale), the
 *  readout's words of time index i, the card's words of a node's term, and the legend's lines. */
export interface SigmaView {
  t: ArrayLike<number>
  total: ArrayLike<number | null>
  nodes: Record<string, ArrayLike<number | null>>
  max: number
  maxTotal: number
  readout(i: number): string
  over(i: number): string
  card(nodeId: string, i: number): string | null
  /** the legend's line for the dots */
  dots: string
  legend: string[]
}

/** what the viewer hands opts.layoutKernel: n nodes in the viewer's order, with the positions it seeded (velocities
 *  are 0), each node's radius, role (0 node, 1 mover, 2 hub) and group (an index into anchors); each group's anchor
 *  (x, y, z); the links (source, target pairs of node indices); and the spread, starting alpha (1, or 0.6 for a warm
 *  layout) and number of iterations of relayout */
export interface LayoutInput {
  x: Float64Array
  y: Float64Array
  z: Float64Array
  r: Float64Array
  role: Uint32Array
  group: Uint32Array
  anchors: Float64Array
  links: Uint32Array
  spread: number
  alpha: number
  iters: number
}

/** the positions the kernel leaves the nodes at, n each, in the order of LayoutInput */
export interface LayoutPositions {
  x: ArrayLike<number>
  y: ArrayLike<number>
  z: ArrayLike<number>
}

export interface View {
  update(message: Message): void
  connect(url: string): void
  disconnect(): void
  play(): void
  pause(): void
  seek(t: number): void
  select(nodeId: string | null): void
  focusGroup(groupId: string | null): void
  setTheme(theme: Theme): void
  setMode(mode: Mode): void
  setLabels(labels: Labels): void
  resize(): void
  /** (atlas patch) with norm 'fitted', also `levels` (each node's ring, fill and dashed ring at the playhead, in units
   *  of its as-fitted peak; null: not drawn) and `card` (the open card's rows: their label and value in words) */
  state(): Record<string, unknown>
  /** (atlas patch) new values for the same nodes and links: series, fitted, data, words, time and meta; the layout,
   *  the camera, the playhead and the open card stay */
  setValues(graph: Graph): void
  /** (atlas patch) new meta alone: the panel's words (title, subtitle, note) are set in place; its lists (groups, key)
   *  are rebuilt only when more than its words changed */
  setMeta(meta: Meta): void
  /** (atlas patch) σ for Flow, or null for none; in Orbit nothing of it is drawn */
  setSigma(sigma: SigmaView | null): void
  destroy(): void
}

/** what viewer.js puts on the global object as LiveGraph */
export interface LiveGraphApi {
  mount(element: HTMLElement, graph: Graph, options?: Options): View
  SHAPES: Shape[]
  THEMES: Theme[]
  version: string
  /** (atlas patch) a sprite's size in device pixels for the size wanted: to the pixel up to 48, then in 6 % steps */
  spriteSize(px: number): number
}
