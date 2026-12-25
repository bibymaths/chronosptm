// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/export/formats.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import { composeSvg, FitError, type Composed } from './compose'
import { renderOffscreen, type ExportTarget, type Rendered } from './render'
import { checkCanvasSize, physChunk, pngPixelSize, textChunk, withChunks } from './png'
import { targetSize } from '../tikz/paper/settings'
import { atlasProvenanceLines, exportFilename, provenanceText, LAYOUT_PX_PER_MM, type ExportSettings, type Provenance } from './settings'
import { fontBase64, FONT_FAMILY } from './fonts'
import { toCsv } from '../transforms/table'
import { span, spanAsync } from '../perf/spans'
import { panelViews, viewCaption } from '../plot/zoom/views'

export type Format = 'png' | 'pdf' | 'svg' | 'csv' | 'tikz'
export const FORMATS: Format[] = ['png', 'pdf', 'svg', 'csv', 'tikz']

export interface ExportFile {
  name: string
  data: Uint8Array
  mime: string
}

export function provenanceOf(t: ExportTarget): Provenance {
  return { atlas: t.atlas, bundleIds: t.bundleIds, commits: t.commits, panelId: t.id, unverified: t.unverified, viewerVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev', exportDate: new Date().toISOString() }
}

export const UNVERIFIED_NOTE = 'UNVERIFIED: a source bundle failed its integrity checks and was opened anyway.'
export const unverifiedNote = (t: ExportTarget) => (t.unverified ? [UNVERIFIED_NOTE] : [])

export function rasterNote(r: Rendered, dpi: number): string[] {
  const layers = [...r.host.querySelectorAll('[data-raster-layer]')]
  if (!layers.length) return []
  const n = layers.reduce((s, l) => s + Number(l.getAttribute('data-raster-elements') ?? 0), 0)
  return [`Data layer rasterised at ${dpi} dpi (${n.toLocaleString('en')} points exceed the vector limit); axes, text and legend are vector.`]
}

function compose(t: ExportTarget, r: Rendered, s: ExportSettings, embedFont = true): Composed {
  return span('export compose', t.id, () => composeSvg(r.figure, s, { title: t.title, caption: t.caption, provenance: provenanceOf(t), notes: [...unverifiedNote(t), ...rasterNote(r, s.dpi), ...viewNote(t, s)] }, embedFont))
}

/** "Export current view": the caption states the ranges shown (nothing when no plot is zoomed). */
export function viewNote(t: ExportTarget, s: ExportSettings): string[] {
  if (s.view !== 'current') return []
  const all = panelViews(t.panelId ?? t.id)
  const c = viewCaption(t.zoomKeys ? new Map([...all].filter(([k]) => t.zoomKeys!.includes(k))) : all)
  return c ? [c] : []
}

const enc = (s: string) => new TextEncoder().encode(s)

export async function svgToPng(c: Composed, s: ExportSettings, prov: Provenance): Promise<Uint8Array> {
  const { width, height } = pngPixelSize(c.widthMm, c.heightMm, s.dpi)
  const err = checkCanvasSize(width, height)
  if (err) throw new Error(err)
  const url = URL.createObjectURL(new Blob([c.svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    await new Promise<void>((res, rej) => {
      img.onload = () => res()
      img.onerror = () => rej(new Error('could not rasterise the export SVG'))
      img.src = url
    })
    await img.decode().catch(() => {})
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(`The browser could not allocate a ${width} × ${height} canvas.`)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    // vector SVG drawn straight at target pixels: no bitmap is upscaled
    ctx.drawImage(img, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
    if (!blob) throw new Error(`The browser could not encode a ${width} × ${height} PNG.`)
    const png = new Uint8Array(await blob.arrayBuffer())
    return withChunks(png, [
      physChunk(s.dpi),
      textChunk('Title', `${prov.panelId}`),
      textChunk('bundle_id', prov.bundleIds.join(' vs ')),
      textChunk('phoskintime_commit', prov.commits.join(' vs ')),
      textChunk('panel_id', prov.panelId),
      ...(prov.atlas ? [textChunk('atlas_snapshot', prov.atlas.snapshot), textChunk('atlas_provenance', atlasProvenanceLines(prov.atlas).join('\n'))] : []),
      textChunk('Software', prov.atlas ? `chronosptm atlas ${prov.viewerVersion} (export code of PhosKinTime-Vis 0.6.0)` : `PhosKinTime-Vis ${prov.viewerVersion}`),
      textChunk('Comment', provenanceText(prov)),
    ])
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function svgToPdf(c: Composed, t: ExportTarget, prov: Provenance): Promise<Uint8Array> {
  const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')])
  const doc = new jsPDF({ unit: 'mm', format: [c.widthMm, c.heightMm], orientation: c.widthMm > c.heightMm ? 'landscape' : 'portrait', compress: true })
  doc.addFileToVFS('PKVSans-Regular.ttf', fontBase64.regular)
  doc.addFont('PKVSans-Regular.ttf', FONT_FAMILY, 'normal')
  doc.addFileToVFS('PKVSans-Bold.ttf', fontBase64.bold)
  doc.addFont('PKVSans-Bold.ttf', FONT_FAMILY, 'bold')
  doc.setFont(FONT_FAMILY, 'normal')
  const el = new DOMParser().parseFromString(c.svg, 'image/svg+xml').documentElement as unknown as SVGSVGElement
  // svg2pdf resolves styles with the element in a document
  el.setAttribute('style', 'position:absolute;left:-30000px')
  document.body.appendChild(el)
  try {
    await (doc as any).svg(el, { x: 0, y: 0, width: c.widthMm, height: c.heightMm })
  } finally {
    el.remove()
  }
  doc.setProperties({
    title: `${prov.unverified ? 'UNVERIFIED ' : ''}${t.title} (${prov.panelId})`,
    subject: provenanceText(prov),
    keywords: `${prov.atlas ? `atlas_snapshot=${prov.atlas.snapshot}; ${prov.atlas.files.map((f) => `${f.path}=sha256:${f.sha256}`).join('; ')}; ` : ''}bundle_id=${prov.bundleIds.join(',')}; phoskintime_commit=${prov.commits.join(',')}; panel_id=${prov.panelId}; viewer=${prov.viewerVersion}${prov.unverified ? '; integrity=UNVERIFIED' : ''}`,
    creator: prov.atlas ? `chronosptm atlas ${prov.viewerVersion} (export code of PhosKinTime-Vis 0.6.0)` : `PhosKinTime-Vis ${prov.viewerVersion}`,
  })
  return new Uint8Array(doc.output('arraybuffer'))
}

export function csvWithHeader(t: ExportTarget, prov: Provenance, rows: Record<string, unknown>[]): string {
  const cols = rows.length ? Object.keys(rows[0]) : []
  const header = [
    `# ${prov.atlas ? 'chronosptm atlas' : 'PhosKinTime-Vis'} export: ${t.title}`,
    ...(prov.atlas ? atlasProvenanceLines(prov.atlas).map((l) => `# ${l}`) : []),
    ...(prov.unverified ? [`# ${UNVERIFIED_NOTE}`] : []),
    `# panel_id: ${prov.panelId}`,
    `# bundle_id: ${prov.bundleIds.join(' vs ')}`,
    `# phoskintime_commit: ${prov.commits.join(' vs ')}`,
    `# viewer_version: ${prov.viewerVersion}`,
    `# export_date: ${prov.exportDate}`,
    `# definition: ${t.caption.replace(/\n/g, ' ')}`,
    `# units: ${cols.map((c) => `${c}=${t.units?.[c] ?? ''}`).join('; ')}`,
    `# empty field = null (missing value, never zero)`,
  ]
  return header.join('\n') + '\n' + toCsv(rows, cols)
}

/** Export one target in one format. TikZ is delegated to the tikz module. */
export async function exportTarget(t: ExportTarget, fmt: Format, s: ExportSettings): Promise<ExportFile> {
  let reserve = 0
  for (let attempt = 0; ; attempt++) {
    try {
      return await renderAs(t, fmt, { ...s, fitReservePx: reserve })
    } catch (e) {
      // "next width preset": render again, drawing the plots narrower by what still sticks out
      if (!(e instanceof FitError) || !s.fitReflow || attempt >= 2) throw e
      reserve += e.issues[0].overPx + 2
      // more than 40 % of the page for labels would leave no readable plot: report it instead
      if (reserve > 0.4 * s.widthMm * LAYOUT_PX_PER_MM) throw e
    }
  }
}

async function renderAs(t: ExportTarget, fmt: Format, s: ExportSettings): Promise<ExportFile> {
  const prov = provenanceOf(t)
  const name = (ext: string) => exportFilename(t.id, t.bundleIds, ext)
  // the paper layout renders at the target width, so width-dependent content matches the target
  const rs = fmt === 'tikz' && s.tikzLayout === 'paper' ? { ...s, widthMm: targetSize(s.paper).widthMm, heightMm: null } : s
  const r = await spanAsync('export render', t.id, () => renderOffscreen(t, rs))
  try {
    if (fmt === 'csv') return { name: name('csv'), data: enc(csvWithHeader(t, prov, t.report?.rows.length ? t.report.rows : r.report.rows)), mime: 'text/csv' }
    if (fmt === 'svg') return { name: name('svg'), data: enc(compose(t, r, s, s.svgEmbedFont).svg), mime: 'image/svg+xml' }
    if (fmt === 'png') {
      const c = compose(t, r, s, true)
      return { name: name('png'), data: await spanAsync('export encode', 'png', () => svgToPng(c, s, prov)), mime: 'image/png' }
    }
    if (fmt === 'pdf') {
      const c = compose(t, r, s, false)
      return { name: name('pdf'), data: await spanAsync('export encode', 'pdf', () => svgToPdf(c, t, prov)), mime: 'application/pdf' }
    }
    // TikZ: PGFPlots lays out its own text at the chosen pt, so the SVG fit-to-width check does not apply
    const { tikzZip } = await import('../tikz/zip')
    return { name: name('zip').replace(/\.zip$/, '_tikz.zip'), data: await tikzZip(t, r, s, prov), mime: 'application/zip' }
  } finally {
    r.destroy()
  }
}

/** Composed SVG + rendered figure for tests and galleries. */
export async function composeTarget(t: ExportTarget, s: ExportSettings) {
  const r = await renderOffscreen(t, s)
  try {
    return compose(t, r, s, true)
  } finally {
    r.destroy()
  }
}
