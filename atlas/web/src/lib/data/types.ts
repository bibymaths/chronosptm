// The snapshot as atlas/FORMAT.md (chronosptm-atlas/1) defines it. Only what the site reads is typed; everything
// else is shown as written.

export interface FileEntry {
  path: string
  bytes: number
  sha256: string
  kind: string
}

export interface LicenceRecord {
  scope: string
  key: string
  license: string | null
  doi: string | null
  attribution: string | null
}

export interface SectionCounts {
  note: string | null
  [count: string]: number | string | null
}

export interface ViewerRef {
  version?: string
  commit?: string
  repository?: string
  demo?: string
}

export interface AtlasJson {
  format: string
  snapshot: string
  sources: Record<string, Record<string, unknown>>
  viewers?: Record<string, ViewerRef>
  sections: Record<string, SectionCounts>
  joins: { section: string; item: string; reason: string }[]
  left_out: { section: string; count: number; reason: string }[]
  similarity: SimilarityHeader | null
  bytes: number
  licences: LicenceRecord[]
  limits: { embed_bytes: number; warn_bytes: number; max_bytes: number }
  files: FileEntry[]
}

export interface SimilarityHeader {
  format: string
  resolution: number
  grid: number
  k: number
  min_overlap: number
  method: string
  versions?: Record<string, string>
  isa?: string
  row_bytes: number
  rows_per_file: number
  pools: { pool: number; kind: string; value_type: string; scaled: boolean; rows: number }[]
  left_out: Record<string, number>
  [k: string]: unknown
}

export interface SimilarityIndex extends SimilarityHeader {
  files: { path: string; rows: number; bytes: number; sha256: string }[]
  curves: {
    id: string[]
    kind: string[]
    value_type: (string | null)[]
    study_key: (string | null)[]
    entity_id: (string | null)[]
    condition: (string | null)[]
    source: string[]
    t0: number[]
    t1: number[]
    noise: (number | null)[]
    n_points: number[]
    pool: number[]
  }
}

export type Row = Record<string, unknown>

export interface Study {
  study_key: string
  name: string | null
  disease_doid: string | null
  condition: string | null
  doi: string | null
  /** the source article's reference as text, given by the curator; null when none was given */
  citation?: string | null
  license: string | null
  redistribute: boolean | null
  source: string | null
  units: string | null
  readout: string | null
  data_origin: string | null
  digitization_uncertainty_abs: number | null
  baseline_note: string | null
  time_unit: string | null
  baseline_time: number | null
  value_type: string | null
  input_value_type: string | null
  value_type_declared: boolean | null
  time_unit_declared: boolean | null
  replicates_kept: boolean | null
  impute: boolean | null
  stored_by_api: string | null
  layers: string[] | null
  n_entities: number | null
  n_measurements: number | null
  imputed_left_out: number | null
}

export interface Entity {
  entity_id: string
  canonical: boolean | null
  entity_kind: string
  protein: string | null
  gene: string | null
  residue: string | null
  position: number | null
  ptm: string | null
  uniprot_id: string | null
  modification_type: string | null
  id_status: string | null
  id_reason: string | null
  ptmweave_version: string | null
}

export interface Measurement {
  entity_id: string
  entity_kind: string
  study_key: string
  condition: string | null
  replicate: string | null
  time: number
  time_unit: string | null
  value: number | null
  value_type: string | null
  baseline_time: number | null
  baseline_method: string | null
  sigma: number | null
  sigma_reason: string | null
  error: number | null
  error_type: string | null
  n: number | null
  uniprot_id: string | null
  gene: string | null
}

export interface CurveRow {
  source_key: string
  study_key: string | null
  entity_id: string
  condition: string | null
  time_min: number
  mean: number | null
  sd: number | null
  interpolated: boolean | null
  extrapolated: boolean | null
}

export interface Edge {
  network_key: string
  source_id: string
  target_id: string
  edge_type: string | null
  sign: number | null
  score: number | null
  evidence_class: string | null
  source_db: string | null
  db_version: string | null
  reference: string | null
  licence: string | null
}

export interface NetNode {
  network_key: string
  id: string
  kind: string | null
  uniprot: string | null
  gene: string | null
  residue: string | null
  position: number | null
  ptm: string | null
  in_input: boolean | null
}

export interface Trajectory {
  run_id: string
  study_key: string
  entity_id: string | null
  protein: string | null
  psite: string | null
  layer: string | null
  condition: string | null
  time_min: number
  value_pred: number | null
  unit: string | null
  workflow?: string | null
  scenario: string | null
  sample_id?: string | null
  role: string | null
}

export interface Contribution {
  run_id: string
  study_key: string
  bundle: string
  bundle_id: string | null
  site_id: string | null
  /** null when the study does not hold the site */
  entity_id: string | null
  kinase_id: string
  kinase_gene: string | null
  time: number | null
  time_unit: string | null
  /** null when the bundle states no time unit */
  time_min: number | null
  contribution: number | null
}

export interface TfoptWeight {
  run_id: string
  study_key: string
  bundle: string
  bundle_id: string | null
  tf_id: string
  tf_gene: string | null
  target_id: string
  target_gene: string | null
  entity_id: string | null
  alpha: number | null
}

export interface TfoptContribution {
  run_id: string
  study_key: string
  bundle: string
  bundle_id: string | null
  tf_id: string
  tf_gene: string | null
  target_id: string
  entity_id: string | null
  time: number | null
  time_unit: string | null
  time_min: number | null
  contribution: number | null
}

export interface DerivedSource {
  key: string
  study_key: string | null
  origin: 'bundle' | 'gallery'
  ptmcurve_version?: string
  format_version?: number | null
  value_type?: string | null
  time_unit?: string
  kernel?: string
  kernel_label?: string
  mean_model?: string
  warp?: { kind?: string; offset?: number | null }
  hyper?: Record<string, number | string>
  licence?: Record<string, unknown>
  files?: { path: string; sha256: string }[]
  figure?: string | null
  posterior?: PosteriorBlock | null
}

export interface PosteriorSeries {
  u: number[]
  y: number[]
  v: number[]
  b: number[]
  e: number[]
}

export interface PosteriorBlock {
  kernel: number | string | null
  kernel_label?: string | null
  mean_constant: boolean | null
  warp_offset: number | null
  hyper: number[] | null
  profile?: [number[], number[]] | [] | null
  time_unit?: string | null
  ell_unit?: string | null
  series: Record<string, PosteriorSeries>
  curves: Record<string, number[]>
}

export interface RunEntry {
  run_id: string
  study_key: string
  kind?: string
  card: Record<string, any>
  bundle: { file: string; bytes: number; sha256: string; bundle_schema?: string; bundle_id?: string; embedded: boolean; path: string | null; url: string | null }
  mechanism: { file: string; sha256: string; path: string }
  sbml?: { inside_bundle: string }[]
  companions?: string[]
  licence?: Record<string, unknown>
  entities?: string[]
  layers?: unknown
  producer?: Record<string, unknown>
  rivals?: string[]
  data_ref?: Record<string, unknown>
}

export interface NetworkSource {
  key: string
  ptmweave_version?: string
  format?: string
  sources?: Record<string, Record<string, unknown>>
  licences?: Record<string, unknown>
  files?: { path: string; sha256: string }[]
  counts?: Record<string, number>
}

export interface ForgeRelease {
  key: string
  study_key: string
  study?: { id?: string; file?: string; accessions?: Record<string, string> }
  [k: string]: unknown
}

export type SearchEntry = [kind: string, id: string, label: string, terms: string]
