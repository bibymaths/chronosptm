// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/settings.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Paper-target TikZ settings: targets, font hierarchy, per-panel presets (declared in the panel
 * registry) and the comment block that stores them in the .tex file so an export can be reproduced.
 */
export type Target = 'single' | 'double' | 'a4-portrait' | 'a4-landscape' | 'slide' | 'custom'
export type Orientation = 'auto' | 'portrait' | 'landscape'
export type LegendPos = 'auto' | 'top' | 'bottom' | 'right' | 'inside' | 'none'
export type Colormap = 'auto' | 'viridis' | 'cividis' | 'greys' | 'diverging' | 'screen'
export type ColorbarPos = 'auto' | 'right' | 'bottom'
export type CellLabels = 'auto' | 'never'
export type BaseFont = 8 | 9 | 10 | 11
export const MIN_PT = 6

export const TARGETS: Record<Target, { label: string; widthMm: number; maxHeightMm: number }> = {
  single: { label: 'Single column (8.5 cm)', widthMm: 85, maxHeightMm: 230 },
  double: { label: 'Double column (17.8 cm)', widthMm: 178, maxHeightMm: 230 },
  'a4-portrait': { label: 'A4 portrait', widthMm: 160, maxHeightMm: 247 },
  'a4-landscape': { label: 'A4 landscape', widthMm: 247, maxHeightMm: 160 },
  slide: { label: 'Slide (16:9)', widthMm: 160, maxHeightMm: 90 },
  custom: { label: 'Custom', widthMm: 120, maxHeightMm: 200 },
}

/** What a panel declares in the registry. */
export interface TikzPreset {
  orientation?: 'portrait' | 'landscape'
  /** axis height / width */
  aspect?: number
  /** preferred number of grid columns for facets and multi-plot panels */
  columns?: number
  legend?: LegendPos
  colormap?: Colormap
  rotate?: 0 | 45 | 90
}

export interface PaperSettings {
  target: Target
  widthMm: number | null
  heightMm: number | null
  baseFont: BaseFont
  orientation: Orientation
  titlePt: number | null
  labelPt: number | null
  tickPt: number | null
  legendPt: number | null
  legend: LegendPos
  legendColumns: number | null
  xTicks: number | null
  yTicks: number | null
  rotate: 0 | 45 | 90 | null
  columns: number | null
  colormap: Colormap
  colorbar: ColorbarPos
  /** values written into heat map cells: when they all fit, or never */
  cellLabels: CellLabels
}

export const PAPER_DEFAULTS: PaperSettings = {
  target: 'single', widthMm: null, heightMm: null, baseFont: 8, orientation: 'auto',
  titlePt: null, labelPt: null, tickPt: null, legendPt: null,
  legend: 'auto', legendColumns: null, xTicks: null, yTicks: null, rotate: null, columns: null, colormap: 'auto', colorbar: 'auto', cellLabels: 'auto',
}

export interface Fonts {
  title: number
  label: number
  tick: number
  legend: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Title = base + 1, labels = base, ticks/legend = base − 1; never below 6 pt; title ≥ label ≥ ticks. */
export function fontsFor(s: PaperSettings): Fonts {
  const b = s.baseFont
  const tick = clamp(s.tickPt ?? b - 1, MIN_PT, 20)
  const legend = clamp(s.legendPt ?? b - 1, MIN_PT, 20)
  const label = Math.max(tick, legend, clamp(s.labelPt ?? b, MIN_PT, 22))
  const title = Math.max(label, clamp(s.titlePt ?? b + 1, MIN_PT, 24))
  return { title, label, tick, legend }
}

export function targetSize(s: PaperSettings): { widthMm: number; maxHeightMm: number } {
  const t = TARGETS[s.target]
  return { widthMm: clamp(s.widthMm ?? t.widthMm, 40, 600), maxHeightMm: clamp(s.heightMm ?? t.maxHeightMm, 30, 600) }
}

export function normalisePaper(p: Partial<PaperSettings> | undefined): PaperSettings {
  const s = { ...PAPER_DEFAULTS, ...(p ?? {}) }
  if (!(s.target in TARGETS)) s.target = 'single'
  if (![8, 9, 10, 11].includes(s.baseFont)) s.baseFont = 8
  for (const k of ['widthMm', 'heightMm', 'titlePt', 'labelPt', 'tickPt', 'legendPt', 'legendColumns', 'xTicks', 'yTicks', 'columns'] as const) {
    const v = s[k]
    s[k] = v == null || !(Number(v) > 0) ? null : Number(v)
  }
  if (s.rotate != null && ![0, 45, 90].includes(s.rotate)) s.rotate = null
  if (!['auto', 'right', 'bottom'].includes(s.colorbar)) s.colorbar = 'auto'
  if (!['auto', 'never'].includes(s.cellLabels)) s.cellLabels = 'auto'
  return s
}

/** Panel preset under the user's overrides ('auto'/null means "not overridden"). */
export function resolveSettings(p: Partial<PaperSettings> | undefined, preset: TikzPreset = {}): PaperSettings & { aspect: number | null } {
  const s = normalisePaper(p)
  return {
    ...s,
    orientation: s.orientation !== 'auto' ? s.orientation : (preset.orientation ?? 'auto'),
    legend: s.legend !== 'auto' ? s.legend : (preset.legend ?? 'auto'),
    colormap: s.colormap !== 'auto' ? s.colormap : (preset.colormap ?? 'auto'),
    rotate: s.rotate ?? preset.rotate ?? null,
    columns: s.columns ?? preset.columns ?? null,
    aspect: s.orientation === 'auto' ? (preset.aspect ?? null) : null,
  }
}

const MARKER = '% pkv-tikz-settings: '
export const settingsComment = (s: PaperSettings): string => MARKER + JSON.stringify(normalisePaper(s))

/** Read the settings back from an exported .tex file. */
export function parseSettingsComment(tex: string): PaperSettings | null {
  // a .tex file, or its settings line pasted with or without the marker
  const line = tex.split('\n').find((l) => l.startsWith(MARKER))?.slice(MARKER.length) ?? (tex.trim().startsWith('{') ? tex.trim() : null)
  if (!line) return null
  try {
    const raw = JSON.parse(line) as Record<string, unknown>
    // only known keys: the file is user input
    const known = Object.fromEntries(Object.keys(PAPER_DEFAULTS).filter((k) => k in raw).map((k) => [k, raw[k]]))
    return normalisePaper(known as Partial<PaperSettings>)
  } catch {
    return null
  }
}
