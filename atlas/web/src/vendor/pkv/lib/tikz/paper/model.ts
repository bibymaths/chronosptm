// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/model.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** What a figure contains, independent of any target: one cell per axis, plus legend entries. */
import type { MarkSpec } from '../../plot/spec'
import type { EmitPlot } from '../emit'

export type ScaleKind = 'linear' | 'log' | 'symlog' | 'band'

export interface AxisModel {
  kind: ScaleKind
  domain: [number, number]
  categories?: string[]
  reverse?: boolean
  label: string
  hidden?: boolean
  /** ticks the panel asked for (numeric) */
  ticks?: number[]
  tickFormat?: (v: number) => string
  /** symlog constant */
  constant?: number
}

export interface ColorModel {
  domain: [number, number]
  diverging: boolean
  label: string
  /** colour of the screen scale at t in [0, 1] */
  at: (t: number) => string
}

export interface LegendEntry {
  label: string
  color: string
  kind: 'line' | 'mark' | 'fill'
  /** index among the series of its figure: selects dash pattern and mark shape */
  index: number
}

export interface Annotation {
  x: number
  y: number
  text: string
  anchor: 'start' | 'middle' | 'end'
  dyPx: number
  /** inside a heatmap cell */
  inCell: boolean
}

/** Simplified data of one mark, in data coordinates, for the preview and legend placement. */
export interface Shape {
  kind: 'line' | 'dot' | 'area' | 'rect'
  color: string
  pts: [number, number][]
}

export interface CellModel {
  plot: number
  fx?: unknown
  fy?: unknown
  title: string
  x: AxisModel
  y: AxisModel
  color?: ColorModel
  /** axis height / width of the plot on screen */
  screenAspect: number
  square: boolean
  grid: boolean
  annotations: Annotation[]
  shapes: Shape[]
}

export interface FigureModel {
  title: string
  cells: CellModel[]
  legend: LegendEntry[]
  /** parameter families that are typeset as math */
  symbols: Set<string>
  /** explanatory legend sentences of the panel, for the caption */
  captionNotes: string[]
}

export interface BuiltModel extends FigureModel {
  plots: EmitPlot[]
  marksOf: (cell: CellModel) => { mark: MarkSpec; index: number }[]
}
