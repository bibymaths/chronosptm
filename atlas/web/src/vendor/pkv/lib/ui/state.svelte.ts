// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/ui/state.svelte.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
// chronosptm atlas: the bundle reader and the contract validators load with the first bundle opened (open), not with
// the page: this module is in the site's main chunk, and they are not
import type { LoadedBundle } from '../model/bundle'
import type { DataSource } from '../sources/types'
import type { Format } from '../export/formats'
import type { FitIssue } from '../export/compose'
import type { ExportTarget } from '../export/render'

export interface LoadError {
  label: string
  message: string
  kind: string
  details: string[]
  /** Set when the bundle was refused for integrity problems: opens it anyway, unverified. */
  openUnverified?: () => Promise<void>
}

/** Navigation by scientific question. */
export const SECTIONS = [
  { id: 'overview', label: 'Overview', hint: 'Run summary, verification, fit headline, warnings' },
  { id: 'fit', label: 'Fit quality', hint: 'GOF, residuals, KL, errors' },
  { id: 'dynamics', label: 'Dynamics', hint: 'Trajectories, time series, knockouts, kinase activity' },
  { id: 'parameters', label: 'Parameters', hint: 'Distributions, correlations, profiles, regularization' },
  { id: 'uncertainty', label: 'Uncertainty', hint: 'Posterior, intervals, predictive bands, multistart, profiles, Pareto' },
  { id: 'sensitivity', label: 'Sensitivity', hint: 'μ*/σ, perturbation clouds, phase space' },
  { id: 'network', label: 'Steady state & network', hint: 'Steady state, Insights, matrices' },
  { id: 'compare', label: 'Compare', hint: 'Run A vs run B' },
] as const
export type SectionId = (typeof SECTIONS)[number]['id']

export interface Route {
  section: SectionId
  panel: string | null
  params: Record<string, string>
}

function parseHash(h: string): Route {
  const m = /^#\/([a-z]+)(?:\/([A-Za-z0-9-]+))?(?:\?(.*))?$/.exec(h)
  const ids = SECTIONS.map((s) => s.id) as string[]
  if (!m || !ids.includes(m[1])) return { section: 'overview', panel: null, params: {} }
  return { section: m[1] as SectionId, panel: m[2] ?? null, params: Object.fromEntries(new URLSearchParams(m[3] ?? '')) }
}

/** Global context keys, in the URL hash. condition: the experimental condition panels show (schema 1.2). */
export const CTX_KEYS = ['protein', 'psite', 'layer', 'condition'] as const
export type CtxKey = (typeof CTX_KEYS)[number]

export function hashFor(section: SectionId, panel: string | null, ctx: Partial<Record<CtxKey, string | null>>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(ctx)) if (v) q.set(k, v)
  const qs = q.toString()
  return `#/${section}${panel ? '/' + panel : ''}${qs ? '?' + qs : ''}`
}

class AppState {
  bundles = $state<LoadedBundle[]>([])
  errors = $state<LoadError[]>([])
  activeId = $state<string | null>(null)
  compareA = $state<string | null>(null)
  compareB = $state<string | null>(null)
  /** Draw many-line panels on canvas instead of SVG. */
  rawLines = $state(false)
  /** Files checked so far, while a bundle is being opened. */
  checking = $state<string | null>(null)
  engineFlag = $state(typeof location !== 'undefined' && new URLSearchParams(location.search).get('engine') === 'mock')

  route = $state<Route>({ section: 'overview', panel: null, params: {} })
  /** Global context: drives every dependent panel. */
  ctx = $state<Record<CtxKey, string | null>>({ protein: null, psite: null, layer: null, condition: null })
  /** Workflow filter (tags), empty = all. */
  workflowFilter = $state<string[]>([])
  theme = $state<'light' | 'dark'>('light')
  density = $state<'comfortable' | 'compact'>('comfortable')
  /** closed to start with on narrow windows, where it would squeeze the plots */
  inspectorOpen = $state(typeof window === 'undefined' || window.innerWidth >= 1200)
  paletteOpen = $state(false)
  /** Panel whose definition the inspector shows. */
  focusPanel = $state<string | null>(null)
  /** Per-bundle, per-panel local controls (shared by screen and offscreen export renders). */
  private ui = new Map<string, Record<string, unknown>>()
  /** Export dialog: registry panels by id, all panels, or custom targets (comparison sections). */
  export = $state<{ open: boolean; targetIds: string[]; all: boolean; formats?: Format[]; fit?: FitIssue[]; view?: 'full' | 'current'; custom?: { title: string; make: () => Promise<ExportTarget[]> } }>({ open: false, targetIds: [], all: false })
  toast = $state<string | null>(null)

  constructor() {
    if (typeof window === 'undefined') return
    try {
      const t = localStorage.getItem('pkv.theme')
      if (t === 'dark' || t === 'light') this.theme = t
      else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) this.theme = 'dark'
      const d = localStorage.getItem('pkv.density')
      if (d === 'compact' || d === 'comfortable') this.density = d
    } catch {
      /* storage unavailable */
    }
    // chronosptm atlas: the atlas owns the URL hash (#/run/<id> and so on); this copy never reads or writes it
  }

  /** chronosptm atlas: the deep link of a panel, set by the page that shows the panels. */
  panelLink: ((panelId: string) => string) | null = null
  // chronosptm atlas: where the overview's section links point (the Run page's tabs), or null for the viewer's #/<section>
  sectionLink: ((section: string, panel?: string) => string) | null = null
  /** chronosptm atlas: the snapshot provenance of a bundle the atlas opened (exports of its panels carry it) */
  atlasFor: ((b: LoadedBundle) => import('../export/settings').AtlasProvenance | undefined) | null = null

  readHash() {
    const r = parseHash(location.hash)
    this.route = r
    for (const k of CTX_KEYS) if (r.params[k] !== undefined) this.ctx[k] = r.params[k] || null
  }

  go(section: SectionId, panel: string | null = null) {
    // chronosptm atlas: in memory only; the URL hash is the atlas's route
    this.route = { section, panel, params: {} }
  }

  setCtx(k: CtxKey, v: string | null) {
    this.ctx[k] = v
    if (k === 'protein') this.ctx.psite = null
    // chronosptm atlas: the context is not written into the URL hash (the atlas's route)
  }

  setTheme(t: 'light' | 'dark') {
    this.theme = t
    try {
      localStorage.setItem('pkv.theme', t)
    } catch {
      /* ignore */
    }
  }

  setDensity(d: 'comfortable' | 'compact') {
    this.density = d
    try {
      localStorage.setItem('pkv.density', d)
    } catch {
      /* ignore */
    }
  }

  panelUi<T extends Record<string, unknown>>(bundleId: string, panelId: string, defaults: T): T {
    const key = `${bundleId}|${panelId}`
    let s = this.ui.get(key) as T | undefined
    if (!s) {
      s = proxyState(defaults)
      this.ui.set(key, s)
    }
    return s
  }

  get active(): LoadedBundle | undefined {
    return this.bundles.find((b) => b.meta.bundleId === this.activeId) ?? this.bundles[0]
  }

  byId(id: string | null): LoadedBundle | undefined {
    return this.bundles.find((b) => b.meta.bundleId === id)
  }

  /** Check and open a bundle; integrity problems refuse it, with an "Open unverified" action. */
  async open(source: DataSource, opts: { unverified?: boolean } = {}): Promise<LoadedBundle | null> {
    const [{ BundleRefused, LoadedBundle }, { ContractError }] = await Promise.all([import('../model/bundle'), import('../contracts/index')])
    try {
      const b = await LoadedBundle.open(source, { unverified: opts.unverified, onProgress: (d, n) => (this.checking = `Checking ${source.label}: ${d}/${n} files`) })
      if (this.bundles.some((x) => x.meta.bundleId === b.meta.bundleId && x.verifyState === b.verifyState)) {
        this.activeId = b.meta.bundleId
        return this.byId(b.meta.bundleId) ?? null
      }
      this.bundles = [...this.bundles.filter((x) => x.meta.bundleId !== b.meta.bundleId), b]
      this.activeId = b.meta.bundleId
      if (!this.compareA) this.compareA = b.meta.bundleId
      else if (!this.compareB && this.compareA !== b.meta.bundleId) this.compareB = b.meta.bundleId
      b.prefetch('trajectories')
      return b
    } catch (e) {
      const ce = e instanceof ContractError ? e : null
      const refused = e instanceof BundleRefused ? e : null
      const err: LoadError = {
        label: source.label,
        message: (e as Error).message,
        kind: refused ? 'refused' : (ce?.kind ?? 'error'),
        details: refused ? refused.problems.map((p) => p.message) : (ce?.details ?? []),
      }
      if (refused)
        err.openUnverified = async () => {
          this.errors = this.errors.filter((x) => x.label !== err.label || x.kind !== 'refused')
          await this.open(source, { unverified: true })
        }
      this.errors = [...this.errors, err]
      return null
    } finally {
      this.checking = null
    }
  }

  remove(id: string) {
    this.bundles = this.bundles.filter((b) => b.meta.bundleId !== id)
    if (this.compareA === id) this.compareA = null
    if (this.compareB === id) this.compareB = null
  }
}

function proxyState<T extends Record<string, unknown>>(v: T): T {
  const s = $state(v)
  return s
}

export const app = new AppState()

/** Pick the global value when the list has it, else the first entry. */
export function pick(value: string | null | undefined, list: string[]): string {
  return value && list.includes(value) ? value : (list[0] ?? '')
}
