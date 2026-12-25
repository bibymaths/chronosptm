// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/preview.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** SVG preview drawn from the computed layout (not a TeX rendering). Units are mm. */
import { PT_MM } from '../metrics'
import { sample, stopsFor } from './colormaps'
import { fraction, type Layout, type Settings } from './layout'
import type { FigureModel } from './model'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const f = (v: number) => v.toFixed(2)

export function previewSvg(model: FigureModel, l: Layout, s: Settings): string {
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(l.pageWidth)} ${f(l.pageHeight)}" width="${f(l.pageWidth)}mm" font-family="sans-serif" role="img" aria-label="Layout preview"><rect width="100%" height="100%" fill="#fff"/>`]
  l.cells.forEach((c, i) => {
    const m = model.cells[i]
    out.push(`<svg x="${f(c.left)}" y="${f(c.top)}" width="${f(c.width)}" height="${f(c.height)}" viewBox="0 0 ${f(c.width)} ${f(c.height)}">`)
    const px = (v: number) => fraction(m.x, v) * c.width
    const py = (v: number) => (m.y.kind === 'band' ? fraction(m.y, v) : 1 - fraction(m.y, v)) * c.height
    const stops = m.color ? stopsFor(s.colormap, m.color) : null
    for (const shape of m.shapes) {
      const pts = shape.pts.map(([x, y]) => `${f(px(x))},${f(py(y))}`)
      if (shape.kind === 'line' || shape.kind === 'area') out.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${shape.color}" stroke-width="0.25"/>`)
      else if (shape.kind === 'dot') out.push(shape.pts.map(([x, y]) => `<circle cx="${f(px(x))}" cy="${f(py(y))}" r="0.45" fill="${shape.color}"/>`).join(''))
      else {
        const w = c.width / Math.max(1, m.x.categories?.length ?? Math.abs(m.x.domain[1] - m.x.domain[0]))
        const h = c.height / Math.max(1, m.y.categories?.length ?? Math.abs(m.y.domain[1] - m.y.domain[0]))
        out.push(shape.pts.map(([x, y]) => `<rect x="${f(px(x) - w / 2)}" y="${f(py(y) - h / 2)}" width="${f(w)}" height="${f(h)}" fill="${stops && m.color ? sample(stops, 0.5) : shape.color}" fill-opacity="0.7"/>`).join(''))
      }
    }
    out.push('</svg>', `<rect x="${f(c.left)}" y="${f(c.top)}" width="${f(c.width)}" height="${f(c.height)}" fill="none" stroke="#666" stroke-width="0.2"/>`)
  })
  for (const e of l.legend?.entries ?? []) out.push(`<line x1="${f(e.x)}" y1="${f(e.y)}" x2="${f(e.x + 5)}" y2="${f(e.y)}" stroke="${e.entry.color}" stroke-width="0.7"/>`)
  if (l.colorbar) {
    const stops = stopsFor(s.colormap, l.colorbar.color)
    const c = l.colorbar
    for (let i = 0; i < 32; i++) {
      const fill = sample(stops, (i + 0.5) / 32)
      out.push(c.horizontal ? `<rect x="${f(c.left + (c.width * i) / 32)}" y="${f(c.top)}" width="${f(c.width / 32 + 0.1)}" height="${f(c.height)}" fill="${fill}"/>` : `<rect x="${f(c.left)}" y="${f(c.top + c.height * (1 - (i + 1) / 32))}" width="${f(c.width)}" height="${f(c.height / 32 + 0.1)}" fill="${fill}"/>`)
    }
  }
  for (const b of l.boxes) {
    const size = b.pt * PT_MM
    const turn = b.angle ? ` transform="rotate(${-b.angle} ${f(b.cx)} ${f(b.cy)})"` : ''
    out.push(`<text x="${f(b.cx)}" y="${f(b.cy + size * 0.35)}" font-size="${f(size)}" text-anchor="middle" textLength="${f(b.w)}" lengthAdjust="spacingAndGlyphs"${turn}>${esc(b.text.replace(/^10\^/, '10^'))}</text>`)
  }
  out.push('</svg>')
  return out.join('')
}
