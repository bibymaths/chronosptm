// A run's engine files, runs/<run_id>/engine/ (atlas/FORMAT.md; written by atlas/build/engine.py), field for field.
// A field the run's bundle lacks is null: never default one.

export type Layer = 'kinase' | 'mrna' | 'protein' | 'phospho'

export interface KnobParameter {
  id: string
  sbml_id: string | null
  layer: Layer | null
  used: boolean
  label: string | null
  group: string | null
  unit: string | null
  value: number | null
  lower: number | null
  upper: number | null
  status: string | null
  identifiability_label: string | null
  profile_lower: number | null
  profile_upper: number | null
}

/** A kinase and the parameter ids its experiments set; null where the model has none. */
export interface KnobKinase {
  id: string
  label: string | null
  ck: string | null
  inh: string | null
  ton: string | null
  toff: string | null
  pulse_toff: string | null
  pulse_tau: string | null
}

export interface KnobGene {
  id: string
  label: string | null
  A: string | null
}

export interface KnobSite {
  id: string
  gene: string
  label: string | null
}

export interface KnobEdge {
  kind: 'kinase-site' | 'tf-gene'
  from: string
  to: string
  param: string
  value: number
}

export interface KnobSpecies {
  sbml_id: string
  kind: Layer | 'site' | 'tf'
  entity_id: string | null
}

/** two reactions of knobs.json that are each other's reverse (opposite net stoichiometry): the species the forward
 *  one produces (null if it produces none), and the two SBML reaction ids */
export interface ReactionPair {
  node: string | null
  forward: string
  reverse: string
}

/** knobs.json: what the page may set and draw. */
export interface Knobs {
  parameters: KnobParameter[]
  kinases: KnobKinase[]
  genes: KnobGene[]
  sites: KnobSite[]
  edges: KnobEdge[]
  species: KnobSpecies[]
  omitted: { what: string; why: string }[]
  /** the opposite reactions paired, for σ (atlas/FORMAT.md); the reactions that pair with none in unpaired */
  reaction_pairs: ReactionPair[]
  unpaired: string[]
  t_end: number | null
  measured_times: number[]
  time_unit: string | null
  solver: {
    atol: number | null
    rtol: number | null
    max_steps: number | null
    from: { atol?: string | null; rtol?: string | null; max_steps?: string | null }
  }
}

interface ParityKey {
  layer: string
  protein: string
  psite: string | null
  role: string | null
}

/** parity.json: how the compiled model reproduces the run's stored trajectories. */
export interface Parity {
  reproduces: boolean
  max_abs_diff: number | null
  n_compared: number
  n_failed: number
  n_missing: number
  n_unmatched: number
  atol: number
  rtol: number
  factor: number
  rule: string
  reason: string | null
  worst: (ParityKey & { time: number; sim: number | null; stored: number; diff: number | null; bound: number }) | null
  series: (ParityKey & { sbml_id: string; scale: string; n: number; n_failed: number; max_abs_diff: number | null })[]
  unmatched: (ParityKey & { n: number; why: string })[]
  /** absent when the model was not simulated */
  compiler?: string | null
  engine: string
  tolerances: string
  /** sbmlsim-core's simulation settings, as it names them */
  settings: Record<string, unknown>
  compared: string
}

/** A run's compiled model, opened by engine.ts (openModel): parity.json says it reproduces the stored trajectories. */
export interface ModelHandle {
  runId: string
  knobs: Knobs
  parity: Parity
}

/** Why a run's model cannot run in this browser; `detail` is one sentence in words. */
export interface Unavailable {
  /** engine: the browser could not start sbmlsim-core's pool (its worker, or a model in it); the Model page's own */
  reason: 'no-simd' | 'no-model' | 'parity' | 'compile' | 'engine'
  detail: string
}

/** One simulation: the value of each species of knobs.json (by its sbml_id) at `times`. Shared: never change it. */
export interface SimResult {
  times: Float64Array
  series: Map<string, Float64Array>
  /** the rate of each reaction (every rx_* selection of model.json, by its id) at `times`, for σ (zen/sigma.ts). The
   *  engine's simulations carry it; a result built from elsewhere (the stored trajectories) has none. */
  fluxes?: Map<string, Float64Array>
  /** "simulated by the atlas (sbmlsim-core 0.106.0)" */
  label: string
}

/** A simulation the solver did not finish: the last time it reached (null when sbmlsim-core names none), and why. */
export interface SimFailure {
  stoppedAt: number | null
  message: string
}
