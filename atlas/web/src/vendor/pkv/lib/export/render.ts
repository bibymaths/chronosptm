// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/export/render.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import { mount, unmount, type Component } from 'svelte'
import ExportHost from './ExportHost.svelte'
import { FigureCollector } from '../plot'
import { drawsPending, drawsSettled } from '../plot/fast/frames'
import { renderQueueIdle } from '../ui/renderQueue'
import type { ExportSettings } from './settings'
import type { PanelReport } from '../panels/types'
import type { TikzPreset } from '../tikz/paper/settings'

export interface ExportTarget {
  id: string
  title: string
  caption: string
  component: Component<any>
  props: Record<string, unknown>
  /** CSS selector of the figure inside the rendered component (default: whole component) */
  selector?: string
  bundleIds: string[]
  /** registry id whose persisted controls the render should use (default: id) */
  panelId?: string
  /** zoom keys whose current view this target shows (default: every zoomed plot of the panel) */
  zoomKeys?: string[]
  commits: string[]
  /** chronosptm atlas: the snapshot files, studies and licences the plotted values come from */
  atlas?: import('./settings').AtlasProvenance
  /** any source bundle was opened unverified: every export says so */
  unverified?: boolean
  /** CSV rows (the plotted data) and column units */
  report?: PanelReport
  units?: Record<string, string>
  /** TikZ paper layout: the panel's preset and the parameter families typeset as math */
  tikz?: TikzPreset
  symbols?: string[]
}

export interface Rendered {
  host: HTMLElement
  figure: HTMLElement
  collector: FigureCollector
  report: PanelReport
  destroy(): void
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))

/** The panel finished rendering without any plot (it says why in words): nothing to export. */
export class NothingToDraw extends Error {}
const EMPTY_AFTER_MS = 3000

/** Mount the target offscreen in export mode and wait until it has finished drawing. */
export async function renderOffscreen(t: ExportTarget, settings: ExportSettings, timeoutMs = 90_000): Promise<Rendered> {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;left:-30000px;top:0;pointer-events:none;'
  document.body.appendChild(host)
  const collector = new FigureCollector()
  const report: PanelReport = { rows: [], notes: [], unavailable: null }
  const app = mount(ExportHost, { target: host, props: { component: t.component, props: { ...t.props, report }, settings, collector, panelId: t.panelId ?? t.id } })
  const destroy = () => {
    unmount(app)
    host.remove()
  }
  try {
    const t0 = performance.now()
    let lastSig = ''
    let emptySince = 0
    for (;;) {
      await frame()
      // the panel read its data and said it has nothing to draw
      if (report.unavailable) throw new NothingToDraw(`${t.title} has nothing to draw: ${report.unavailable}`)
      const fig = (t.selector ? host.querySelector<HTMLElement>(t.selector) : host.querySelector<HTMLElement>('[data-export-root]')) ?? null
      const loading = host.querySelector('.loading, [data-loading]')
      const marks = fig?.querySelectorAll('svg path, svg circle, svg rect, svg image, canvas').length ?? 0
      const sig = `${marks}:${fig?.getBoundingClientRect().height ?? 0}`
      if (fig && !loading && marks > 0) {
        // finished: nothing queued to mount, no canvas draw pending, and the same marks and size
        // in two consecutive frames (this used to be a fixed 250 ms without change, polled)
        const settled = renderQueueIdle() && !drawsPending()
        if (sig !== lastSig || !settled) {
          lastSig = sig
        } else {
          await drawsSettled()
          await frame()
          return { host, figure: fig, collector, report, destroy }
        }
      }
      if (fig && !loading && marks === 0 && renderQueueIdle() && !drawsPending()) {
        emptySince ||= performance.now()
        if (performance.now() - emptySince > EMPTY_AFTER_MS) {
          const why = fig.querySelector('p')?.textContent?.trim()
          throw new NothingToDraw(`${t.title} has nothing to draw${why ? `: ${why}` : '.'}`)
        }
      } else emptySince = 0
      if (performance.now() - t0 > timeoutMs) throw new Error(`export render of ${t.id} timed out`)
    }
  } catch (e) {
    destroy()
    throw e
  }
}
