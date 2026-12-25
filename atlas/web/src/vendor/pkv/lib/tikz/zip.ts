// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/zip.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import { zipSync, strToU8 } from 'fflate'
import type { ExportTarget, Rendered } from '../export/render'
import type { ExportSettings, Provenance } from '../export/settings'
import { atlasProvenanceLines, provenanceText } from '../export/settings'
import { UNVERIFIED_NOTE } from '../export/formats'
import { toCsv } from '../transforms/table'
import { fontBase64 } from '../export/fonts'
import type { PlotSpec } from '../plot/spec'
import { emitFigure, setVarScope, type EmitPlot, type EmitResult } from './emit'
import { tex } from './escape'
import { buildModel } from './paper/build'
import { canvasPainter, emitPaper, mathSizes, type PaperResult } from './paper/emit'
import { layoutFigure, type Layout } from './paper/layout'
import type { BuiltModel } from './paper/model'
import { resolveSettings, settingsComment } from './paper/settings'

export const PGFPLOTS_COMPAT = '1.18'

/** Pixel extent [min, max] of a positional scale: from its range, else from fn at the domain ends. */
export function pixelExtent(sc: PlotSpec['scales'][string] | undefined): [number, number] | null {
  if (!sc) return null
  const r = (sc.range ?? []).map(Number).filter(Number.isFinite)
  if (r.length >= 2) return [Math.min(...r), Math.max(...r)]
  const d = sc.domain ?? []
  const fn = sc.fn as ((v: unknown) => number) | undefined
  if (fn && d.length) {
    const a = Number(fn(d[0]))
    const b = Number(fn(d[d.length - 1]))
    const bw = (fn as any).bandwidth?.() ?? 0
    if (Number.isFinite(a) && Number.isFinite(b)) return [Math.min(a, b), Math.max(a, b) + bw]
  }
  return null
}

function geometry(spec: PlotSpec, figure: HTMLElement) {
  const base = figure.getBoundingClientRect()
  const svg = spec.body?.querySelector('svg') ?? spec.body
  const r = svg?.getBoundingClientRect() ?? base
  const m = spec.margins ?? { left: 0, right: 0, top: 0, bottom: 0 }
  const fx = spec.scales.fx
  const fy = spec.scales.fy
  const fin = (v: number, d: number) => (Number.isFinite(v) ? v : d)
  let left = m.left
  let right = m.right
  let top = m.top
  let bottom = m.bottom
  const xe = pixelExtent(spec.scales.x)
  const ye = pixelExtent(spec.scales.y)
  if (fx) {
    const fe = pixelExtent(fx)
    if (fe && xe) {
      left = fe[0] + xe[0]
      right = r.width - (fe[1])
    }
  } else if (xe) {
    left = xe[0]
    right = r.width - xe[1]
  }
  if (fy) {
    const fe = pixelExtent(fy)
    if (fe && ye) {
      top = fe[0] + ye[0]
      bottom = r.height - fe[1]
    }
  } else if (ye) {
    top = ye[0]
    bottom = r.height - ye[1]
  }
  return { left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height, marginLeft: fin(left, m.left), marginRight: fin(right, m.right), marginTop: fin(top, m.top), marginBottom: fin(bottom, m.bottom) }
}

/** Crop a re-rendered raster layer (or paint a large mark) to the axis box at export resolution. */
function rasterFor(spec: PlotSpec, pixelRatio: number) {
  return async (markIndex: number): Promise<string | null> => {
    const mark = spec.marks[markIndex]
    const svg = spec.body?.querySelector('svg')
    if (!svg) return null
    const xe = pixelExtent(spec.scales.x)
    const ye = pixelExtent(spec.scales.y)
    if (!xe || !ye) return null
    const [x0, x1] = xe
    const [y0, y1] = ye
    const out = document.createElement('canvas')
    out.width = Math.round((x1 - x0) * pixelRatio)
    out.height = Math.round((y1 - y0) * pixelRatio)
    const ctx = out.getContext('2d')!
    const fo = mark.kind === 'FastLines' ? svg.querySelector<HTMLCanvasElement>('foreignObject[data-raster-layer] canvas') : null
    if (fo) {
      const k = fo.width / Number(fo.parentElement?.getAttribute('width') ?? fo.width)
      ctx.drawImage(fo, x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k, 0, 0, out.width, out.height)
      return out.toDataURL('image/png')
    }
    // generic painter for very large Line / Dot layers (drawn from the data at export resolution)
    const p = mark.props()
    const fx = spec.scales.x.fn as any
    const fy = spec.scales.y.fn as any
    const data: any[] = p.data ?? []
    const get = (k: string) => (typeof p[k] === 'function' ? p[k] : (d: any) => d[p[k]])
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, -x0 * pixelRatio, -y0 * pixelRatio)
    ctx.strokeStyle = typeof p.stroke === 'string' && p.stroke.startsWith('#') ? p.stroke : '#888'
    ctx.fillStyle = ctx.strokeStyle
    ctx.globalAlpha = typeof p.strokeOpacity === 'number' ? p.strokeOpacity : typeof p.opacity === 'number' ? p.opacity : 1
    ctx.lineWidth = typeof p.strokeWidth === 'number' ? p.strokeWidth : 1
    if (mark.kind === 'Line') {
      const z = p.z ? get('z') : () => '_'
      const groups = new Map<string, any[]>()
      for (const d of data) (groups.get(String(z(d))) ?? groups.set(String(z(d)), []).get(String(z(d)))!).push(d)
      ctx.beginPath()
      for (const g of groups.values()) g.forEach((d, i) => (i ? ctx.lineTo(fx(get('x')(d)), fy(get('y')(d))) : ctx.moveTo(fx(get('x')(d)), fy(get('y')(d)))))
      ctx.stroke()
    } else {
      const r = typeof p.r === 'number' ? p.r : 3
      for (const d of data) {
        ctx.beginPath()
        ctx.arc(fx(get('x')(d)), fy(get('y')(d)), r, 0, 2 * Math.PI)
        ctx.fill()
      }
    }
    return out.toDataURL('image/png')
  }
}

function emitPlots(t: ExportTarget, r: Rendered, s: ExportSettings): EmitPlot[] {
  // only the plots of this figure: a comparison section is rendered inside the whole comparison view
  const plots: EmitPlot[] = r.collector.plots.filter((p) => p.body?.isConnected && r.figure.contains(p.body) && (p.body.querySelector('svg')?.getBoundingClientRect().width ?? 0) > 0).map((spec) => ({ spec, geom: geometry(spec, r.figure), rasterPng: rasterFor(spec, s.dpi / 142.24) }))
  if (!plots.length) throw new Error(`${t.title} has no plot to export as TikZ; use CSV for its table (or PDF/SVG).`)
  return plots
}

export async function emitTarget(t: ExportTarget, r: Rendered, s: ExportSettings): Promise<EmitResult> {
  const name = t.id.replace(/[^A-Za-z0-9]+/g, '-')
  const plots = emitPlots(t, r, s)
  setVarScope(r.host.querySelector('[data-export-root]'))
  try {
    return await emitFigure(plots, { name, fontPt: s.fontPt, downsample: s.tikzDownsample })
  } finally {
    setVarScope(null)
  }
}

export function texHeader(t: ExportTarget, prov: Provenance, e: EmitResult): string {
  return [
    `% ${prov.atlas ? 'chronosptm atlas' : 'PhosKinTime-Vis'} PGFPlots export: ${t.title}`,
    ...(prov.atlas ? atlasProvenanceLines(prov.atlas).map((l) => `% ${l}`) : []),
    `% panel_id: ${prov.panelId}`,
    `% bundle_id: ${prov.bundleIds.join(' vs ')}`,
    `% phoskintime_commit: ${prov.commits.join(' vs ')}`,
    `% viewer_version: ${prov.viewerVersion}`,
    `% export_date: ${prov.exportDate}`,
    `% definition: ${t.caption.replace(/\n/g, ' ')}`,
    ...(prov.unverified ? [`% ${UNVERIFIED_NOTE}`] : []),
    `% compile: lualatex ${prov.panelId.replace(/[^A-Za-z0-9]+/g, '-')}-standalone.tex  (recommended)`,
    `% points: ${e.points}; pdflatex: ${e.pdflatexOk ? 'yes' : 'no (too many points for its fixed memory; use lualatex)'}`,
    ...e.notes.map((n) => `% NOTE: ${n}`),
    '',
  ].join('\n')
}

export function preamble(e: EmitResult): string {
  const libs = [...new Set(['groupplots', 'fillbetween', 'statistics', 'colormaps'].filter((l) => e.libraries.has(l)))]
  const tlibs = [...e.tikzLibraries]
  return [
    '\\usepackage{pgfplots}',
    `\\pgfplotsset{compat=${PGFPLOTS_COMPAT}}`,
    libs.length ? `\\usepgfplotslibrary{${libs.join(',')}}` : '',
    tlibs.length ? `\\usetikzlibrary{${tlibs.join(',')}}` : '',
    ...[...e.colors.entries()].map(([hex, n]) => `\\definecolor{${n}}{HTML}{${hex.slice(1)}}`),
  ].filter(Boolean).join('\n')
}

export function standalone(stemName: string, e: EmitResult, fontPt: number, header: string): string {
  return `${header}\\documentclass[${fontPt}pt]{standalone}
\\usepackage{iftex}
\\ifluatex
  \\usepackage{fontspec}
  \\setsansfont{PKVSans-Regular.ttf}[Path=./fonts/, BoldFont=PKVSans-Bold.ttf]
  \\renewcommand{\\familydefault}{\\sfdefault}
\\else
  \\usepackage[T1]{fontenc}
  \\usepackage[utf8]{inputenc}
  \\usepackage{helvet}
  \\renewcommand{\\familydefault}{\\sfdefault}
\\fi
${preamble(e)}
\\begin{document}
\\input{${stemName}.tex}
\\end{document}
`
}

export function readme(t: ExportTarget, e: EmitResult): string {
  return `PhosKinTime-Vis PGFPlots export: ${t.title}

Files
  ${t.id}.tex              tikzpicture to \\input in your document
  ${t.id}-standalone.tex   compiles on its own (lualatex recommended)
  ${t.id}-caption.tex      caption text for your \\caption, with the notes on what was abbreviated or left out
  ${t.id}-rows.csv         the plotted rows, as the panel's CSV export
  data/*.dat               tab-separated data, full float64 precision (toPrecision(17)); "nan" = null (a gap)
  fonts/                   PKV Sans (SIL Open Font License 1.1, see fonts/OFL.txt) used by LuaLaTeX
${e.images.map((i) => `  ${i.name}   data layer rendered at 600 dpi (above the TeX size limit)`).join('\n')}

Required packages: pgfplots (compat=${PGFPLOTS_COMPAT}), tikz, iftex, fontspec (LuaLaTeX) or helvet (pdfLaTeX).
PGFPlots libraries: ${[...e.libraries].join(', ') || 'none'}. TikZ libraries: ${[...e.tikzLibraries].join(', ') || 'none'}.
Colours are defined with \\definecolor in the preamble of the standalone file; copy them into your own preamble.

Compile:   lualatex ${t.id}-standalone.tex
In your document: copy the preamble lines between \\documentclass and \\begin{document}, then \\input{${t.id}.tex}.
${e.notes.length ? '\nNotes:\n' + e.notes.map((n) => '  - ' + n).join('\n') : ''}
`
}

const OFL_NOTE = `PKV Sans is a subset of Noto Sans (Regular, Bold) with glyphs from Noto Sans Math.
Noto Sans and Noto Sans Math: Copyright 2022 The Noto Project Authors (https://github.com/notofonts).
Licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org
The full licence text is in THIRD_PARTY.md of phoskintime-vis.
`

/** The figure model of a rendered target; also used by the dialog's preview. */
export function paperModel(t: ExportTarget, r: Rendered, s: ExportSettings): BuiltModel {
  // explanatory legend sentences under the plots belong in the paper's caption
  const captionNotes = [...r.figure.querySelectorAll('p.legend')].map((p) => `legend: ${p.textContent!.trim().replace(/\s+/g, ' ')}`)
  setVarScope(r.host.querySelector('[data-export-root]'))
  try {
    return buildModel(emitPlots(t, r, s), { title: t.title, symbols: new Set(t.symbols ?? []), captionNotes })
  } finally {
    setVarScope(null)
  }
}

export async function paperTarget(t: ExportTarget, r: Rendered, s: ExportSettings): Promise<{ model: BuiltModel; layout: Layout; result: PaperResult }> {
  const name = t.id.replace(/[^A-Za-z0-9]+/g, '-')
  const settings = resolveSettings(s.paper, t.tikz)
  const model = paperModel(t, r, s)
  const layout = layoutFigure(model, settings, { title: s.title })
  setVarScope(r.host.querySelector('[data-export-root]'))
  try {
    return { model, layout, result: await emitPaper(model, layout, settings, name, canvasPainter(model, settings)) }
  } finally {
    setVarScope(null)
  }
}

/** Tables up to this many rows are written into the .tex; larger ones stay in data/. */
const INLINE_ROWS = 40

export function inlineData(picture: string, files: Record<string, string>): string {
  return picture.replace(/\{\\pkvdir (data\/[^}]+\.dat)\}/g, (all, file: string) => {
    const body = files[file]?.trimEnd()
    return body && body.split('\n').length - 1 <= INLINE_ROWS ? `{\n${body}\n}` : all
  })
}

function paperStandalone(stemName: string, e: PaperResult, layout: Layout, fontPt: number, header: string): string {
  return standalone(stemName, e, fontPt, header).replace('\\usepackage{pgfplots}', ['\\usepackage{siunitx}', '\\usepackage{pgfplots}', ...mathSizes(layout)].join('\n'))
}

async function paperZip(t: ExportTarget, r: Rendered, s: ExportSettings, prov: Provenance): Promise<Uint8Array> {
  const { layout, result: e } = await paperTarget(t, r, s)
  const stemName = t.id.replace(/[^A-Za-z0-9]+/g, '-')
  const settings = resolveSettings(s.paper, t.tikz)
  const header = texHeader(t, prov, e) + settingsComment(s.paper) + '\n' + `% size: ${layout.pageWidth.toFixed(1)} mm x ${layout.pageHeight.toFixed(1)} mm (${settings.target}, ${layout.orientation}); fonts title/label/tick/legend ${Object.values(layout.fonts).join('/')} pt\n`
  const caption = `% caption: ${tex(t.caption)}\n${e.notes.map((n) => `% caption note: ${tex(n)}`).join('\n')}\n`
  const inputNotes = `% In your preamble: \\usepackage{pgfplots,siunitx} and the lines of ${stemName}-standalone.tex between \\documentclass and \\begin{document}.\n`
  const files = commonFiles(prov)
  files[`${stemName}.tex`] = strToU8(header + inputNotes + caption + inlineData(e.picture, e.files))
  files[`${stemName}-standalone.tex`] = strToU8(paperStandalone(stemName, e, layout, settings.baseFont >= 10 ? settings.baseFont : 10, header))
  files['README.txt'] = strToU8(readme({ ...t, id: stemName }, e).replace('Required packages: pgfplots', 'Required packages: siunitx, pgfplots'))
  companions(files, stemName, t, r, prov, e.notes)
  files['layout.json'] = strToU8(JSON.stringify({ target: settings.target, pageWidth: layout.pageWidth, pageHeight: layout.pageHeight, fonts: layout.fonts, boxes: layout.boxes, axes: e.axes, points: e.points }))
  addData(files, e)
  return zipSync(files, { level: 6 })
}

/** The caption as LaTeX text, and the panel's plotted rows, beside the figure. */
function companions(files: Record<string, Uint8Array>, stemName: string, t: ExportTarget, r: Rendered, prov: Provenance, notes: string[]) {
  files[`${stemName}-caption.tex`] = strToU8([tex(t.caption.replace(/\n/g, ' ')), ...notes.map(tex), ...(prov.unverified ? [tex(UNVERIFIED_NOTE)] : [])].join(' ') + '\n')
  const rows = t.report?.rows.length ? t.report.rows : r.report.rows
  if (rows.length) files[`${stemName}-rows.csv`] = strToU8(`${prov.unverified ? `# ${UNVERIFIED_NOTE}\n` : ''}# ${provenanceText(prov)}\n${toCsv(rows, Object.keys(rows[0]))}`)
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))

function commonFiles(prov: Provenance): Record<string, Uint8Array> {
  return {
    'fonts/PKVSans-Regular.ttf': bytes(fontBase64.regular),
    'fonts/PKVSans-Bold.ttf': bytes(fontBase64.bold),
    'fonts/OFL.txt': strToU8(OFL_NOTE),
    'PROVENANCE.txt': strToU8(provenanceText(prov) + '\n'),
  }
}

function addData(files: Record<string, Uint8Array>, e: EmitResult) {
  for (const [k, v] of Object.entries(e.files)) files[k] = strToU8(v)
  for (const img of e.images) files[img.name] = bytes(img.dataUrl.slice(img.dataUrl.indexOf(',') + 1))
}

export async function tikzZip(t: ExportTarget, r: Rendered, s: ExportSettings, prov: Provenance): Promise<Uint8Array> {
  if (s.tikzLayout === 'paper') return paperZip(t, r, s, prov)
  const e = await emitTarget(t, r, s)
  const stemName = t.id.replace(/[^A-Za-z0-9]+/g, '-')
  const header = texHeader(t, prov, e)
  const caption = s.caption ? `% caption: ${tex(t.caption)}\n` : ''
  const files: Record<string, Uint8Array> = {
    [`${stemName}.tex`]: strToU8(header + caption + e.picture),
    [`${stemName}-standalone.tex`]: strToU8(standalone(stemName, e, Math.round(s.fontPt), header)),
    'README.txt': strToU8(readme({ ...t, id: stemName }, e)),
    ...commonFiles(prov),
  }
  companions(files, stemName, t, r, prov, e.notes)
  addData(files, e)
  return zipSync(files, { level: 6 })
}
