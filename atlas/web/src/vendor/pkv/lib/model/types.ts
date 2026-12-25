// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/model/types.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * The app's internal data model. Panels see only these types, never the raw manifest of a
 * specific bundle_schema version: version adapters (src/lib/contracts/adapters) map each
 * supported schema version onto this model.
 */

export type ColumnValues = Float64Array | (string | null)[] | (boolean | null)[]

/** A decoded table, column-oriented. Numeric nulls are NaN in `values` and false in `valid`. */
export interface Column {
  name: string
  dtype: 'float64' | 'float32' | 'int64' | 'int32' | 'string' | 'bool'
  unit: string | null
  values: ColumnValues
  /** For numeric columns: valid[i] === 0 means the value is null (a gap, never zero). */
  valid?: Uint8Array
}

export interface Table {
  name: string
  path: string
  rows: number
  columns: Record<string, Column>
}

export interface NpyArray {
  dtype: string
  shape: number[]
  fortranOrder: boolean
  data: Float64Array | Float32Array | Int32Array | BigInt64Array | Uint8Array
}

export interface FileEntry {
  path: string
  sha256: string
  bytes: number
  kind: 'provenance' | 'table' | 'array' | 'resim' | 'petab'
  table?: string
  rows?: number
  columns?: { name: string; dtype: Column['dtype']; unit: string | null; nullable: boolean }[]
  array?: { name: string; dtype?: string; shape?: number[]; axes?: string[]; unit?: string | null }
  passthrough?: { sourcePath: string; sheet: string | null }
}

export interface ParameterMeta {
  name: string
  label: string | null
  group: string | null
  unit: string | null
  description: string | null
}

export interface LayerMeta {
  id: string
  label: string | null
  unit: string | null
  foldChangeBaseline: { time: number; method: string | null; note: string | null } | null
}

export interface KnownIssue {
  id: string
  severity: string | null
  status: string | null
  title: string | null
  text: string | null
}

export interface Reasoned {
  artifact: string
  reason: string
  workflow: string | null
}

export interface BundleMeta {
  schemaVersion: string
  adapter: string
  bundleId: string
  createdUtc: string
  phoskintimeVersion: string
  /** null since 1.2 when the code did not run from a PhosKinTime checkout (see codeFingerprint) */
  gitCommit: string | null
  codeFingerprint: string | null
  gitBranch: string | null
  repository: string | null
  /** PhosKinTime's DOI as the producer recorded it. */
  doi: string | null
  workflows: string[]
  modelId: string
  modelVariant: string | null
  configSha256: string
  parameterOrderSha256: string
  stateOrderSha256: string
  /** `path`: the copy in the bundle, when the producer copied the input */
  inputs: { name: string; sha256: string; bytes: number | null; path: string | null; copied: boolean | null }[]
  files: FileEntry[]
  layers: LayerMeta[]
  parameters: ParameterMeta[]
  parameterGroups: { id: string; label: string | null; unit: string | null }[]
  missing: Reasoned[]
  skipped: Reasoned[]
  warnings: { code: string | null; message: string; issue: string | null }[]
  /** null when the manifest has no known_issues_open field (different from "none open"). */
  knownIssuesOpen: KnownIssue[] | null
  knownIssuesSource: { path: string | null; commit: string | null } | null
  /** Since 1.2: the run config's [provenance] table, as written (never interpreted, never fetched). */
  provenance: Record<string, unknown> | null
  /** Since 1.2: paths in the provenance copies were rewritten relative to the project folder. */
  portablePaths: boolean
  /** Since 1.2: "strict" | "lenient"; null = legacy (no strictness recorded). */
  inputStrictness: string | null
  /** Since 1.2: the initial state policy and the starting phosphorylated fraction. */
  initialState: { policy: string | null; maxPhoFrac: number | null } | null
  /** Since 1.2: the experimental conditions in table order; empty = one implicit condition. */
  conditions: ConditionMeta[]
  /** 1.3: false for a model built without data (values given, not fitted); null when the bundle does not say */
  fitted: boolean | null
  /** 1.3: trajectories rows with an observed value */
  observations: number | null
  /** 1.3: parameters per provenance label (fitted, from_tool, ..., placeholder) */
  valueProvenance: Record<string, number> | null
  /** 1.3: prescribed forcing series of the mechanism (never observations) */
  modelInputs: ModelInputMeta[]
  /** 1.3: the model's conservation laws (species id → coefficient) */
  conservationLaws: Record<string, number>[] | null
  /** 1.3: how the steady states are solved, as written */
  steadyStateMethod: string | null
  /** 1.4: the model's generated form set; null for a shipped set */
  forms: { sets: string | null; count: number | null; idScheme: string | null } | null
  /** 1.4: number of distinct State series */
  statePatterns: number | null
  /** 1.7: the study folder the run read */
  study: StudyMeta | null
  /** 1.7: parameter groups with no structural effect, not estimated (V73) */
  removedParameters: RemovedParameter[]
  /** 1.7: TFs without data whose activity is a fitted curve (V71) */
  latentTfs: LatentTfsMeta | null
}

export interface ModelInputMeta {
  id: string
  per: string | null
  kind: string | null
  role: string | null
  source: string | null
  value: string | null
  doc: string | null
}

export interface StudyMeta {
  name: string | null
  label: string | null
  mechanism: string | null
  data: string | null
  network: string | null
  /** "reference": the network's tables are not in the bundle */
  networkStorage: string | null
  filesSha256: Record<string, string>
}

export interface RemovedParameter {
  group: string
  reason: string | null
  value: unknown
}

export interface LatentTfsMeta {
  /** the label PhosKinTime gives such a TF ("unobserved (latent)") */
  label: string
  tfs: { tf: string; targets: string[]; knots: number | null }[]
  sharedAcrossConditions: boolean | null
}

export interface ConditionMeta {
  id: string
  stimulus: string | null
  perturbation: string | null
  dose: number | null
  description: string | null
}

export type VerifyState = 'verified' | 'unverified'

/** Why a bundle fails its integrity or contract check. */
export interface Problem {
  kind: 'absent' | 'sha256' | 'size' | 'columns' | 'dtype' | 'nullability' | 'undeclared' | 'order'
  path: string
  message: string
}

export interface FileCheck {
  path: string
  expected: string
  actual: string | null
  ok: boolean
  error?: string
}
