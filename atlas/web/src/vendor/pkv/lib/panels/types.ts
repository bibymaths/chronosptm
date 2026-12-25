// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/types.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import type { Component } from 'svelte'
import type { LoadedBundle } from '../model/bundle'
import type { TikzPreset } from '../tikz/paper/settings'

export type PatternId = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7' | 'P8' | 'P9' | 'P10' | 'P11' | 'P12'

export interface Requirement {
  table: string
  columns?: string[]
}

export interface ParityRef {
  file: string
  fn: string
  line: number
  commit: string
}

/** Coverage against PhosKinTime's plot: full, partial, substituted, or a viewer extra (no upstream plot). */
export type Coverage = 'full' | 'partial' | 'substituted' | 'viewer-extra'

export interface PanelReport {
  /** Rows of the plotted data (CSV export, raw-rows view). */
  rows: Record<string, unknown>[]
  /** Notes shown under the panel (e.g. "only the interpolated export is available"). */
  notes: string[]
  /**
   * Set by a panel once it has read its data and found nothing it can draw, with the reason. The
   * manifest check (availability.ts) sees tables and columns only, not values such as sample_id.
   */
  unavailable?: string | null
}

export interface PanelProps {
  bundle: LoadedBundle
  report: PanelReport
}

export interface PanelDef {
  id: string
  /** Navigation section (scientific question). */
  topic: 'fit' | 'dynamics' | 'parameters' | 'uncertainty' | 'sensitivity' | 'network'
  title: string
  workflow: 'protwise' | 'networkmodel' | 'any'
  section: string
  requires: Requirement[]
  arrays?: string[]
  /** Minimum bundle_schema (major.minor). */
  minSchema: string
  parity: ParityRef | null
  coverage: Coverage
  patterns: PatternId[]
  /** One sentence: what the panel shows and any difference from PhosKinTime. */
  description: string
  component: Component<PanelProps>
  /** layout preset of the TikZ paper export */
  tikz: TikzPreset
}

export interface Availability {
  ok: boolean
  reason: string | null
}
