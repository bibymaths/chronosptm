// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/emit.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * PGFPlots from a paper layout. Data layers come from the shared mark emitter (tikz/emit.ts);
 * sizes, ticks, legend, colour bar and every label position come from the layout.
 */
import { accessor, axisScale, coord, Ctx, cssToHex, differencePolygons, emitMark, inCell, PDFLATEX_MAX_POINTS, resolveColor, symlogTrafo, type EmitResult } from '../emit'
import { short, tex } from '../escape'
import { PT_MM } from '../metrics'
import { rgb, sample, stopsFor } from './colormaps'
import { texPaper } from './labels'
import { xPad, type AxisLayout, type CellLayout, type Layout, type Settings } from './layout'
import type { AxisModel, BuiltModel, CellModel } from './model'
import { MIN_PT } from './settings'

const DASH = ['solid', 'dashed', 'densely dotted', 'dash dot', 'densely dashed', 'dotted', 'dash dot dot', 'loosely dashed']
const MARK = ['*', 'square*', 'triangle*', 'diamond*', 'pentagon*', 'o', 'square', 'triangle']

/** Paper figures stay below pdfLaTeX's fixed memory: the largest layers above this become images. */
export const PAPER_MAX_POINTS = PDFLATEX_MAX_POINTS - 300

const mm = (v: number) => `${v.toFixed(2)}mm`
const font = (pt: number) => `\\fontsize{${pt}}{${(pt * 1.2).toFixed(1)}}\\selectfont`
// \\{} so that a line starting with [ is not read as the optional argument of \\
const stack = (lines: string[], t: (s: string) => string) => lines.map(t).join('\\\\{}')

export interface AxisRecord {
  left: number
  top: number
  width: number
  height: number
  x: Pick<AxisModel, 'kind' | 'domain' | 'reverse' | 'constant'>
  y: Pick<AxisModel, 'kind' | 'domain' | 'reverse' | 'constant'>
  yBandReversed: boolean
  files: string[]
}

export interface PaperResult extends EmitResult {
  axes: AxisRecord[]
}

/** Paint a layer from its data into an image of exactly the axis box. Browser only. */
export type Painter = (cell: CellModel, marks: number[], layout: CellLayout) => Promise<string | null>

function pointsOf(model: BuiltModel, cell: CellModel, index: number): number {
  const p = model.plots[cell.plot]
  const mark = p.spec.marks[index]
  const props = mark.props()
  if (mark.kind === 'FastLines') return (props.xs as Float64Array).length
  if (!Array.isArray(props.data)) return 0
  const n = inCell(props, props.data, { fx: cell.fx, fy: cell.fy }).length
  const factor: Partial<Record<typeof mark.kind, number>> = { AreaY: 2, DifferenceY: 2.5, RectY: 6, RuleX: 3, RuleY: 3 }
  return n * (factor[mark.kind] ?? 1)
}

const RASTERISABLE = new Set(['Line', 'Dot', 'Cell', 'Raster', 'FastLines', 'AreaY', 'RuleX', 'RuleY', 'DifferenceY'])

/** Which layers must become images to stay under the limit (largest first). */
export function chooseRaster(counts: { key: string; n: number; kind: string }[], max = PAPER_MAX_POINTS): Set<string> {
  let total = counts.reduce((s, c) => s + c.n, 0)
  const out = new Set<string>()
  for (const c of [...counts].sort((a, b) => b.n - a.n)) {
    if (total <= max) break
    if (!RASTERISABLE.has(c.kind)) continue
    out.add(c.key)
    total -= c.n
  }
  return out
}

function axisKeys(k: 'x' | 'y', a: AxisModel, l: AxisLayout, symbols: Set<string>, pt: number): string[] {
  const out: string[] = []
  if (a.kind === 'band') {
    const n = a.categories!.length
    out.push(`${k}min=-0.5`, `${k}max=${short(n - 0.5)}`, `${k}tick style={draw=none}`)
    if (k === 'y') out.push('y dir=reverse')
  } else {
    if (a.kind === 'log') out.push(`${k}mode=log`, `log basis ${k}=10`)
    if (a.kind === 'symlog') out.push(...symlogTrafo(k, a.constant ?? 1))
    out.push(`${k}min=${short(a.domain[0])}`, `${k}max=${short(a.domain[1])}`)
    if (a.reverse) out.push(`${k} dir=reverse`)
  }
  if (a.hidden) return [...out, `hide ${k} axis`]
  const ticks = [...l.ticks].sort((p, q) => p.value - q.value)
  const label = (s: string) => {
    if (!l.showLabels || !s) return '{}'
    const power = /^10\^(-?\d+)$/.exec(s)
    return power ? `{$10^{${power[1]}}$}` : `{${a.kind === 'band' ? texPaper(s, symbols) : tex(s)}}`
  }
  out.push(ticks.length ? `${k}tick={${ticks.map((t) => short(t.value)).join(',')}}` : `${k}tick=\\empty`)
  if (ticks.length) out.push(`${k}ticklabels={${ticks.map((t) => label(t.label)).join(',')}}`)
  // shifts come before rotations: TikZ applies a later shift in the rotated frame
  const anchor = k === 'y' ? 'anchor=east, xshift=-1mm' : l.rotate === 90 ? `yshift=${mm(-xPad(pt))}, rotate=90, anchor=east` : l.rotate === 45 ? `yshift=${mm(-xPad(pt))}, rotate=45, anchor=north east` : `yshift=${mm(-xPad(pt))}, anchor=north`
  out.push(`${k}ticklabel style={font=${font(pt)}, inner sep=0pt, ${anchor}}`)
  return out
}

function titleKeys(k: 'x' | 'y', l: AxisLayout, symbols: Set<string>, pt: number): string[] {
  if (!l.showTitle || !l.titleLines.length) return []
  const at = k === 'x' ? `at={([yshift=${mm(-l.titleOffset)}]axis description cs:0.5,0)}, anchor=north` : `at={([xshift=${mm(-l.titleOffset)}]axis description cs:0,0.5)}, anchor=south`
  return [`${k}label={${stack(l.titleLines, (s) => texPaper(s, symbols))}}`, `${k}label style={font=${font(pt)}, align=center, inner sep=0pt, ${at}}`]
}

export async function emitPaper(model: BuiltModel, layout: Layout, s: Settings, name: string, paint: Painter | null): Promise<PaperResult> {
  const seriesIndex = new Map(model.legend.map((e) => [e.label, e.index]))
  const many = model.legend.length > 1
  const bandRows = model.cells[0].y.kind === 'band' ? (model.cells[0].y.categories?.length ?? 1) : 0
  const c = new Ctx({
    name,
    fontPt: s.baseFont,
    downsample: false,
    barWidthPt: bandRows ? (layout.cells[0].height / bandRows / PT_MM) * 0.75 : undefined,
    series: (key, kind) => {
      const i = seriesIndex.get(key)
      if (i === undefined || !many) return ''
      return kind === 'line' ? DASH[i % DASH.length] : kind === 'mark' ? `mark=${MARK[i % MARK.length]}` : ''
    },
  })
  const { fonts } = layout
  const L = layout.cells
  const counts = model.cells.flatMap((cell) => model.marksOf(cell).map(({ mark, index }, k) => ({ key: `${model.cells.indexOf(cell)}:${k}`, n: pointsOf(model, cell, index), kind: mark.kind })))
  const raster = chooseRaster(counts)
  const axes: AxisRecord[] = []
  const bodies: string[][] = []
  const options: string[][] = []

  for (const [i, cell] of model.cells.entries()) {
    const l = L[i]
    const p = model.plots[cell.plot]
    const X = axisScale(p.spec, 'x')
    const Y = axisScale(p.spec, 'y')
    const o = ['clip=true', ...axisKeys('x', cell.x, l.x, model.symbols, fonts.tick), ...axisKeys('y', cell.y, l.y, model.symbols, fonts.tick), ...titleKeys('x', l.x, model.symbols, fonts.label), ...titleKeys('y', l.y, model.symbols, fonts.label)]
    o.push(l.titleLines.length ? `title={${stack(l.titleLines, (t) => texPaper(t, model.symbols))}}` : 'title={}')
    if (cell.grid) o.push('xmajorgrids', 'ymajorgrids', 'grid style={draw=black!12}')
    if (cell.color) {
      const cmap = `pkvmap${++c.seq}`
      const stops = stopsFor(s.colormap, cell.color).map((h) => `rgb255=(${rgb(h).join(',')})`)
      o.push(`colormap={${cmap}}{${stops.join(' ')}}`, `point meta min=${short(cell.color.domain[0])}`, `point meta max=${short(cell.color.domain[1])}`)
      c.libs.add('colormaps')
    }
    options.push(o)

    const before = new Set(Object.keys(c.files))
    const marks = model.marksOf(cell)
    const body: string[] = []
    // all of a cell's oversized layers become ONE opaque image under the vector layers: some
    // LuaTeX installations drop PNG transparency, which would turn a transparent layer black
    const heavy = marks.filter((_, k) => raster.has(`${i}:${k}`))
    const url = heavy.length && paint ? await paint(cell, heavy.map((h) => h.index), l) : null
    if (url) {
      const file = `${name}-layer-${c.images.length + 1}.png`
      c.images.push({ name: file, dataUrl: url })
      const n = Math.round(marks.reduce((sum, _, k) => sum + (raster.has(`${i}:${k}`) ? counts.find((q) => q.key === `${i}:${k}`)!.n : 0), 0))
      const kinds = [...new Set(heavy.map((h) => h.mark.kind))].join(', ')
      c.rasterised.push(`${kinds} (${n} points)`)
      c.notes.push(`Data layers (${kinds}, ${n.toLocaleString('en')} points) are a 600 dpi image (${file}) so that the figure compiles with pdfLaTeX; axes and labels are PGFPlots.`)
      const x = cell.x.kind === 'band' ? [-0.5, cell.x.categories!.length - 0.5] : cell.x.domain
      const y = cell.y.kind === 'band' ? [-0.5, cell.y.categories!.length - 0.5] : cell.y.domain
      body.push(`\\addplot graphics[xmin=${short(x[0])}, xmax=${short(x[1])}, ymin=${short(y[0])}, ymax=${short(y[1])}] {\\pkvdir ${file}};`)
    } else if (heavy.length) c.notes.push('large layers could not be rasterised and are written as vectors (LuaLaTeX)')
    for (const [k, { mark, index }] of marks.entries()) {
      if (mark.kind === 'Text' || (url && raster.has(`${i}:${k}`))) continue
      body.push(...(await emitMark(mark, index, p, c, X, Y, { fx: cell.fx, fy: cell.fy }, new Set(), Number.POSITIVE_INFINITY, false)))
    }
    for (const a of l.annotations) {
      const x = (a.px - l.left) / l.width
      const y = 1 - (a.py - l.top) / l.height
      body.push(`\\node[font=${font(fonts.tick)}, inner sep=0pt] at (rel axis cs:${x.toFixed(4)},${y.toFixed(4)}) {${texPaper(a.text, model.symbols)}};`)
    }
    bodies.push(body)
    const files = Object.keys(c.files).filter((f) => !before.has(f))
    const pick = (a: AxisModel) => ({ kind: a.kind, domain: a.kind === 'band' ? ([-0.5, a.categories!.length - 0.5] as [number, number]) : a.domain, reverse: a.reverse, constant: a.constant })
    axes.push({ left: l.left, top: l.top, width: l.width, height: l.height, x: pick(cell.x), y: pick(cell.y), yBandReversed: cell.y.kind === 'band', files })
  }

  const out: string[] = []
  out.push(`\\providecommand{\\pkvdir}{}% set to the folder holding data/ when it is not the current one`)
  out.push(`\\begin{tikzpicture}[font=\\sffamily${font(fonts.tick)}]`)
  out.push(`\\useasboundingbox (0mm,0mm) rectangle (${mm(layout.pageWidth)},${mm(-layout.pageHeight)});`)
  const common = ['scale only axis', `width=${mm(L[0].width)}`, `height=${mm(L[0].height)}`, 'unbounded coords=jump', 'axis line style={draw=black!60}', 'tick style={draw=black!60}', 'tick align=inside', 'major tick length=0.8mm', 'xtick pos=bottom', 'ytick pos=left', 'scaled ticks=false', 'clip mode=individual', `every axis title/.style={font=${font(fonts.label)}, align=center, inner sep=0pt, at={(axis description cs:0.5,1)}, anchor=south, yshift=1mm}`]
  const data = (line: string) => line.replace(/\{(data\/[^}]+\.dat)\}/g, '{\\pkvdir $1}')
  out.push(`\\begin{scope}[shift={(${mm(L[0].left)},${mm(-L[0].top)})}]`)
  if (L.length > 1) {
    c.libs.add('groupplots')
    out.push(`\\begin{groupplot}[group style={group size=${layout.columns} by ${layout.rows}, horizontal sep=${mm(layout.hsep)}, vertical sep=${mm(layout.vsep)}}, ${common.join(', ')}, anchor=north west]`)
    for (let i = 0; i < L.length; i++) {
      out.push(`\\nextgroupplot[${options[i].join(', ')}]`)
      out.push(...bodies[i].map(data))
    }
    out.push('\\end{groupplot}')
  } else {
    out.push(`\\begin{axis}[${[...common, ...options[0]].join(', ')}, at={(0,0)}, anchor=north west]`)
    out.push(...bodies[0].map(data))
    out.push('\\end{axis}')
  }
  out.push('\\end{scope}')

  const at = (x: number, y: number) => `(${mm(x)},${mm(-y)})`
  if (layout.title) layout.title.lines.forEach((line, i) => out.push(`\\node[font=${font(fonts.title)}\\bfseries, inner sep=0pt] at ${at(layout.title!.cx, (i + 0.5) * fonts.title * 1.2 * PT_MM)} {${texPaper(line, model.symbols)}};`))
  for (const { entry, label, x, y } of layout.legend?.entries ?? []) {
    const col = c.color(entry.color)
    if (entry.kind === 'line') out.push(`\\draw[${col}, line width=0.8pt${many ? `, ${DASH[entry.index % DASH.length]}` : ''}] ${at(x, y)} -- ${at(x + 5, y)};`)
    else if (entry.kind === 'mark') out.push(`\\draw[${col}, fill=${col}] plot[only marks, mark=${many ? MARK[entry.index % MARK.length] : '*'}, mark size=1.5pt] coordinates {${at(x + 2.5, y)}};`)
    else out.push(`\\fill[${col}] ${at(x + 1, y - 1)} rectangle ${at(x + 4, y + 1)};`)
    out.push(`\\node[anchor=west, font=${font(fonts.legend)}, inner sep=0pt] at ${at(x + 6, y)} {${texPaper(label, model.symbols)}};`)
  }
  const bar = layout.colorbar
  if (bar) {
    const stops = stopsFor(s.colormap, bar.color)
    const flat = bar.horizontal
    for (let i = 0; i < 64; i++) {
      const [r, g, b] = rgb(sample(stops, (i + 0.5) / 64))
      const overlap = i < 63 ? 0.05 : 0
      const lo = bar.top + bar.height - (bar.height * i) / 64
      const x = bar.left + (bar.width * i) / 64
      const [from, to] = flat ? [at(x, bar.top + bar.height), at(x + bar.width / 64 + overlap, bar.top)] : [at(bar.left, lo), at(bar.left + bar.width, lo - bar.height / 64 - overlap)]
      out.push(`\\fill[fill={rgb,255:red,${r};green,${g};blue,${b}}] ${from} rectangle ${to};`)
    }
    out.push(`\\draw[black!60, line width=0.3pt] ${at(bar.left, bar.top)} rectangle ${at(bar.left + bar.width, bar.top + bar.height)};`)
    for (const t of bar.ticks) {
      const x = bar.left + t.at * bar.width
      const y = bar.top + (1 - t.at) * bar.height
      const end = bar.top + bar.height
      out.push(`\\draw[black!60, line width=0.3pt] ${flat ? `${at(x, end)} -- ${at(x, end + 0.6)}` : `${at(bar.left + bar.width, y)} -- ${at(bar.left + bar.width + 0.6, y)}`};`)
      if (!t.label) continue
      const box = flat ? layout.boxes.find((b) => b.role === 'cbar-tick' && Math.abs(b.cx - x) < 0.01) : null
      out.push(flat ? `\\node[font=${font(fonts.tick)}, inner sep=0pt] at ${at(x, box?.cy ?? end + 2)} {${tex(t.label)}};` : `\\node[anchor=west, font=${font(fonts.tick)}, inner sep=0pt] at ${at(bar.left + bar.width + 1, y)} {${tex(t.label)}};`)
    }
    const box = layout.boxes.find((b) => b.role === 'cbar-label')
    if (box) out.push(`\\node[${flat ? '' : 'rotate=90, '}font=${font(fonts.label)}, inner sep=0pt] at ${at(box.cx, box.cy)} {${texPaper(bar.title, model.symbols)}};`)
  }
  // the trailing % keeps the line end from widening a standalone page
  out.push('\\end{tikzpicture}%', '')

  c.notes.push(...layout.notes, ...model.captionNotes)
  return { picture: out.join('\n'), colors: c.colors, files: c.files, images: c.images, notes: c.notes, libraries: c.libs, tikzLibraries: c.tlibs, rasterised: c.rasterised, points: c.points, pdflatexOk: c.points <= PDFLATEX_MAX_POINTS, axes }
}

/** Math sizes down to 6 pt, so that subscripts never drop below the minimum. */
export function mathSizes(layout: Layout): string[] {
  const sizes = [...new Set(Object.values(layout.fonts))]
  return sizes.map((pt) => `\\DeclareMathSizes{${pt}}{${pt}}{${Math.max(MIN_PT, Math.round(pt * 0.7))}}{${MIN_PT}}`)
}

/** Canvas painter for layers above the pdfLaTeX limit (600 dpi, drawn from the data). */
export function canvasPainter(model: BuiltModel, s: Settings): Painter {
  return async (cell, indices, { width: widthMm, height: heightMm, x: xAxis, y: yAxis }) => {
    if (typeof document === 'undefined') return null
    const k = 600 / 25.4
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(widthMm * k)
    canvas.height = Math.round(heightMm * k)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    // the opaque image covers the axis grid, so the grid is painted under the data (black!12)
    if (cell.grid) {
      ctx.fillStyle = '#e0e0e0'
      const w = 0.14 * k
      for (const t of xAxis.ticks) ctx.fillRect(t.at * canvas.width - w / 2, 0, w, canvas.height)
      for (const t of yAxis.ticks) ctx.fillRect(0, (1 - t.at) * canvas.height - w / 2, canvas.width, w)
    }
    const p = model.plots[cell.plot]
    const X = axisScale(p.spec, 'x')
    const Y = axisScale(p.spec, 'y')
    const { fraction } = await import('./layout')
    const px = (v: number) => fraction(cell.x, v) * canvas.width
    const py = (v: number) => (1 - fraction(cell.y, v)) * canvas.height
    const bandY = (v: number) => (cell.y.kind === 'band' ? fraction(cell.y, v) * canvas.height : py(v))
    const pt = k * PT_MM
    const colour = (v: unknown) => cssToHex(resolveColor(v, p.spec) ?? '#333333') ?? '#333333'
    for (const index of indices) {
    const mark = p.spec.marks[index]
    const props = mark.props()
    const all: any[] = Array.isArray(props.data) ? props.data : []
    const data = inCell(props, all, { fx: cell.fx, fy: cell.fy })
    const get = (name: string, fallback?: unknown) => accessor(props[name] ?? fallback, all)
    ctx.globalAlpha = Number(props.fillOpacity ?? props.strokeOpacity ?? props.opacity ?? 1) || 1
    ctx.lineWidth = (Number(props.strokeWidth ?? props.width ?? 1) / 5.6) * k
    if (mark.kind === 'FastLines') {
      const xs = props.xs as Float64Array
      const ys = props.ys as Float64Array
      const starts = props.starts as Int32Array
      ctx.strokeStyle = colour(props.stroke)
      ctx.beginPath()
      for (let n = 0; n < starts.length; n++) {
        let pen = false
        for (let i = starts[n]; i < (n + 1 < starts.length ? starts[n + 1] : xs.length); i++) {
          if (!Number.isFinite(ys[i])) pen = false
          else {
            if (pen) ctx.lineTo(px(xs[i]), py(ys[i]))
            else ctx.moveTo(px(xs[i]), py(ys[i]))
            pen = true
          }
        }
      }
      ctx.stroke()
    } else if (mark.kind === 'Cell' || mark.kind === 'Raster') {
      const v = get('fill')!
      const x = get('x')!
      const y = get('y')!
      const color = cell.color
      const stops = color ? stopsFor(s.colormap, color) : null
      const w = canvas.width / Math.abs(X.domain[1] - X.domain[0])
      const h = canvas.height / Math.abs(Y.domain[1] - Y.domain[0])
      data.forEach((d, i) => {
        const value = Number(v(d, i))
        const cx = coord(X, x(d, i))
        const cy = coord(Y, y(d, i))
        if (![value, cx, cy].every(Number.isFinite)) return
        ctx.fillStyle = stops && color ? sample(stops, (value - color.domain[0]) / (color.domain[1] - color.domain[0] || 1)) : colour(value)
        ctx.fillRect(px(cx) - w / 2, bandY(cy) - h / 2, w + 0.5, h + 0.5)
      })
    } else if (mark.kind === 'AreaY') {
      const x = get('x')!
      const y1 = get('y1') ?? (() => 0)
      const y2 = get('y2') ?? get('y')!
      const fill = get('fill', '#999999')!
      const z = get('z')
      const groups = new Map<string, any[]>()
      data.forEach((d, i) => {
        const key = z ? String(z(d, i)) : '_'
        ;(groups.get(key) ?? groups.set(key, []).get(key)!).push(d)
      })
      for (const g of groups.values()) {
        const rows = g.map((d, i) => [coord(X, x(d, i)), Number(y1(d, i)), Number(y2(d, i))]).filter((r) => r.every(Number.isFinite)).sort((a, b) => a[0] - b[0])
        ctx.fillStyle = colour(fill(g[0], 0))
        ctx.beginPath()
        rows.forEach((r, i) => (i ? ctx.lineTo(px(r[0]), py(r[2])) : ctx.moveTo(px(r[0]), py(r[2]))))
        for (const r of [...rows].reverse()) ctx.lineTo(px(r[0]), py(r[1]))
        ctx.fill()
      }
    } else if (mark.kind === 'Line') {
      const x = get('x')!
      const y = get('y')!
      const z = get('z')
      const stroke = get('stroke', '#333333')!
      const groups = new Map<string, any[]>()
      data.forEach((d, i) => {
        const key = z ? String(z(d, i)) : String(stroke(d, i))
        ;(groups.get(key) ?? groups.set(key, []).get(key)!).push(d)
      })
      for (const g of groups.values()) {
        ctx.strokeStyle = colour(stroke(g[0], 0))
        ctx.beginPath()
        let pen = false
        g.forEach((d, i) => {
          const a = coord(X, x(d, i))
          const b = coord(Y, y(d, i))
          if (!Number.isFinite(a) || !Number.isFinite(b)) pen = false
          else {
            if (pen) ctx.lineTo(px(a), py(b))
            else ctx.moveTo(px(a), py(b))
            pen = true
          }
        })
        ctx.stroke()
      }
    } else if (mark.kind === 'Dot') {
      const x = get('x')!
      const y = get('y')!
      const fill = get('fill', props.stroke ?? '#333333')!
      const r = Number(typeof props.r === 'number' ? props.r : 3) * (72 / 25.4 / 5.6) * pt
      data.forEach((d, i) => {
        ctx.fillStyle = colour(fill(d, i))
        ctx.beginPath()
        ctx.arc(px(coord(X, x(d, i))), py(coord(Y, y(d, i))), r, 0, 2 * Math.PI)
        ctx.fill()
      })
    } else if (mark.kind === 'RuleX' || mark.kind === 'RuleY') {
      const isX = mark.kind === 'RuleX'
      const pos = accessor(props[isX ? 'x' : 'y'] ?? ((d: unknown) => d), all)!
      const a1 = get(isX ? 'y1' : 'x1')
      const a2 = get(isX ? 'y2' : 'x2')
      ctx.strokeStyle = colour(props.stroke)
      ctx.beginPath()
      data.forEach((d, i) => {
        const v = coord(isX ? X : Y, pos(d, i))
        const lo = a1 ? (isX ? py : px)(Number(a1(d, i))) : 0
        const hi = a2 ? (isX ? py : px)(Number(a2(d, i))) : isX ? canvas.height : canvas.width
        if (!Number.isFinite(v)) return
        if (isX) {
          ctx.moveTo(px(v), lo)
          ctx.lineTo(px(v), hi)
        } else {
          ctx.moveTo(lo, py(v))
          ctx.lineTo(hi, py(v))
        }
      })
      ctx.stroke()
    } else if (mark.kind === 'DifferenceY') {
      const x = get('x')!
      const y1 = get('y1')!
      const y2 = get('y2')!
      const rows = data.map((d, i) => [coord(X, x(d, i)), Number(y1(d, i)), Number(y2(d, i))]).sort((a, b) => a[0] - b[0])
      for (const poly of differencePolygons(rows.map((r) => r[0]), rows.map((r) => r[1]), rows.map((r) => r[2]))) {
        ctx.fillStyle = colour(poly.sign > 0 ? (props.positiveFill ?? 'red') : (props.negativeFill ?? 'blue'))
        ctx.beginPath()
        poly.pts.forEach(([a, b], i) => (i ? ctx.lineTo(px(a), py(b)) : ctx.moveTo(px(a), py(b))))
        ctx.fill()
      }
    }
    }
    return canvas.toDataURL('image/png')
  }
}
