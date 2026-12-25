// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/build.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** Figure model from the captured figure spec (the same marks, data and scales the emitter reads). */
import { accessor, axisScale, coord, cssToHex, facetValues, inCell, isColor, resolveColor, type EmitPlot } from '../emit'
import type { MarkSpec } from '../../plot/spec'
import type { Annotation, AxisModel, BuiltModel, CellModel, ColorModel, LegendEntry, Shape } from './model'

const SHAPE_MAX = 600

function axisModel(p: EmitPlot, k: 'x' | 'y'): AxisModel {
  const o = p.spec.options()
  const oo = (o[k] ?? {}) as Record<string, any>
  const s = axisScale(p.spec, k)
  const label = oo.label === false || oo.axis === false ? '' : typeof oo.label === 'string' ? oo.label : (p.spec.scales[k]?.label ?? '')
  return {
    kind: s.kind,
    domain: [s.domain[0], s.domain[1]],
    categories: s.categories,
    reverse: s.reverse,
    label,
    hidden: oo.axis === false,
    ticks: Array.isArray(oo.ticks) ? oo.ticks.map(Number) : undefined,
    tickFormat: typeof oo.tickFormat === 'function' ? (v: number) => String(oo.tickFormat(v, 0, [v])) : undefined,
    constant: Number(oo.constant ?? 1) || 1,
  }
}

const isContinuous = (type: string) => !['ordinal', 'categorical', 'band', 'point'].includes(type)

function colorModel(p: EmitPlot): ColorModel | undefined {
  const sc = p.spec.scales.color
  const o = (p.spec.options().color ?? {}) as Record<string, any>
  if (!sc || !isContinuous(sc.type)) return undefined
  const d = (sc.domain as number[]).map(Number)
  const domain: [number, number] = [Math.min(...d), Math.max(...d)]
  if (!domain.every(Number.isFinite) || !p.spec.marks.some((m) => m.kind === 'Cell' || m.kind === 'Raster' || o.legend)) return undefined
  const fn = sc.fn as (v: number) => string
  return { domain, diverging: sc.type === 'diverging' || o.type === 'diverging', label: String(o.label ?? ''), at: (t) => cssToHex(String(fn(d[0] + (d[d.length - 1] - d[0]) * t))) ?? '#000000' }
}

const thinned = <T>(a: T[]): T[] => (a.length > SHAPE_MAX ? a.filter((_, i) => i % Math.ceil(a.length / SHAPE_MAX) === 0) : a)

/** Simplified geometry of one mark in one cell, for the preview and for placing the legend. */
function shapeOf(m: MarkSpec, p: EmitPlot, cell: { fx: unknown; fy: unknown }): Shape[] {
  const props = m.props()
  const all: any[] = Array.isArray(props.data) ? props.data : []
  const data = inCell(props, all, cell)
  const X = axisScale(p.spec, 'x')
  const Y = axisScale(p.spec, 'y')
  const get = (k: string) => accessor(props[k], all)
  const colour = (v: unknown) => cssToHex(resolveColor(v, p.spec) ?? '#555555') ?? '#555555'
  const finite = (q: number[]) => q.every(Number.isFinite)
  if (m.kind === 'FastLines') {
    const xs = props.xs as Float64Array
    const pts: [number, number][] = []
    for (let i = 0; i < xs.length; i += Math.max(1, Math.ceil(xs.length / SHAPE_MAX))) pts.push([xs[i], (props.ys as Float64Array)[i]])
    return [{ kind: 'dot', color: colour(props.stroke), pts: pts.filter(finite) }]
  }
  const x = get('x') ?? get('x1')
  const y = get('y') ?? get('y2') ?? get('y1')
  if (!x || !y || !data.length) return []
  const col = accessor(props.stroke ?? props.fill ?? '#555555', all)!
  const kind: Shape['kind'] = m.kind === 'Line' ? 'line' : m.kind === 'AreaY' || m.kind === 'DifferenceY' ? 'area' : m.kind === 'BarX' || m.kind === 'RectY' || m.kind === 'Cell' || m.kind === 'Raster' || m.kind === 'BoxY' ? 'rect' : 'dot'
  const z = get('z')
  const groups = new Map<string, { color: string; pts: [number, number][] }>()
  thinned(data).forEach((d, i) => {
    const color = m.kind === 'Cell' || m.kind === 'Raster' ? colour(get('fill')?.(d, i)) : colour(col(d, i))
    const key = z ? String(z(d, i)) : color
    const q: [number, number] = [coord(X, x(d, i)), coord(Y, y(d, i))]
    if (!finite(q)) return
    ;(groups.get(key) ?? groups.set(key, { color, pts: [] }).get(key)!).pts.push(q)
  })
  return [...groups.values()].map((g) => ({ kind, color: g.color, pts: g.pts }))
}

function annotationsOf(p: EmitPlot, cell: { fx: unknown; fy: unknown }): Annotation[] {
  const out: Annotation[] = []
  const X = axisScale(p.spec, 'x')
  const Y = axisScale(p.spec, 'y')
  for (const m of p.spec.marks) {
    if (m.kind !== 'Text') continue
    const props = m.props()
    const all: any[] = Array.isArray(props.data) ? props.data : []
    const x = accessor(props.x, all)
    const y = accessor(props.y, all)
    const t = accessor(props.text, all)
    if (!x || !y || !t) continue
    inCell(props, all, cell).forEach((d, i) => {
      const xv = coord(X, x(d, i))
      const yv = typeof props.y === 'number' ? props.y : coord(Y, y(d, i))
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) return
      const anchor = typeof props.textAnchor === 'function' ? props.textAnchor(d, i) : props.textAnchor
      out.push({ x: xv, y: yv, text: String(t(d, i)), anchor: anchor === 'start' || anchor === 'end' ? anchor : 'middle', dyPx: typeof props.dy === 'number' ? props.dy : 0, inCell: X.kind === 'band' && Y.kind === 'band' })
    })
  }
  return out
}

/** Categorical series of the marks that show a legend on screen, in the order the emitter meets them. */
function legendOf(p: EmitPlot, entries: LegendEntry[]) {
  const o = p.spec.options()
  if (!(o.color as Record<string, any> | undefined)?.legend) return
  const sc = p.spec.scales.color
  if (sc && isContinuous(sc.type)) return
  for (const m of p.spec.marks) {
    if (!['Line', 'Dot', 'CustomMark', 'BarX'].includes(m.kind)) continue
    const props = m.props()
    const all: any[] = Array.isArray(props.data) ? props.data : []
    const channel = m.kind === 'Line' ? props.stroke : (props.fill ?? props.stroke)
    if (channel === undefined || isColor(channel)) continue
    const acc = accessor(channel, all)
    if (!acc) continue
    all.forEach((d, i) => {
      const v = acc(d, i)
      if (v === null || v === undefined || isColor(v)) return
      const label = String(v)
      if (entries.some((e) => e.label === label)) return
      entries.push({ label, color: cssToHex(resolveColor(v, p.spec) ?? '#333333') ?? '#333333', kind: m.kind === 'Line' ? 'line' : m.kind === 'BarX' ? 'fill' : 'mark', index: entries.length })
    })
  }
}

export function buildModel(plots: EmitPlot[], meta: { title: string; symbols: Set<string>; captionNotes: string[] }): BuiltModel {
  const cells: CellModel[] = []
  const legend: LegendEntry[] = []
  const cellMarks = new Map<CellModel, { mark: MarkSpec; index: number }[]>()
  plots.forEach((p, pi) => {
    const o = p.spec.options()
    const fxv = facetValues(p.spec, 'fx')
    const fyv = facetValues(p.spec, 'fy')
    const g = p.geom
    const innerW = (g.width - g.marginLeft - g.marginRight) / Math.max(1, fxv?.length ?? 1)
    const innerH = (g.height - g.marginTop - g.marginBottom) / Math.max(1, fyv?.length ?? 1)
    const title = typeof o.title === 'string' ? o.title : ''
    legendOf(p, legend)
    for (const fy of fyv ?? [undefined]) {
      for (const fx of fxv ?? [undefined]) {
        const at = { fx, fy }
        const cell: CellModel = {
          plot: pi,
          fx,
          fy,
          title: [title, fx === undefined ? '' : String(fx), fy === undefined ? '' : String(fy)].filter(Boolean).join(' · '),
          x: axisModel(p, 'x'),
          y: axisModel(p, 'y'),
          color: colorModel(p),
          screenAspect: innerW > 0 ? innerH / innerW : 0.62,
          square: o.aspectRatio === 1,
          grid: !!(o.grid || (o.x as any)?.grid || (o.y as any)?.grid),
          annotations: annotationsOf(p, at),
          shapes: p.spec.marks.filter((m) => !['Text', 'Rect', 'Brush', 'RuleX', 'RuleY', 'Vector', 'RegressionY'].includes(m.kind)).flatMap((m) => shapeOf(m, p, at)),
        }
        cells.push(cell)
        cellMarks.set(cell, p.spec.marks.map((mark, index) => ({ mark, index })))
      }
    }
  })
  return { title: meta.title, cells, legend, symbols: meta.symbols, captionNotes: meta.captionNotes, plots, marksOf: (c) => cellMarks.get(c) ?? [] }
}
