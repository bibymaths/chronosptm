// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/contracts/adapters/v1.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
import type { BundleMeta, FileEntry } from '../../model/types'
import type { VersionAdapter } from './types'

const s = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const obj = (v: unknown): Record<string, any> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null)

/** 1.7 latent_tfs: per TF its targets and knots (a count, or the list of knot times) */
function latentTfs(v: unknown): BundleMeta['latentTfs'] {
  const l = obj(v)
  if (!l) return null
  const tfs = obj(l.tfs) ?? {}
  return {
    label: s(l.label) ?? 'unobserved (latent)',
    sharedAcrossConditions: typeof l.shared_across_conditions === 'boolean' ? l.shared_across_conditions : null,
    tfs: Object.entries(tfs).map(([tf, e]) => {
      const r = obj(e) ?? {}
      const knots = Array.isArray(r.knots) ? r.knots.length : n(r.knots)
      return { tf, targets: Array.isArray(r.targets) ? r.targets.map(String) : [], knots }
    }),
  }
}

/** PhosKinTime's published contracts, by minor. */
const PUBLISHED = ['1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7']

/**
 * bundle_schema 1.x. 1.1 adds table columns and provenance files; the manifest maps the same way. 1.2 adds
 * optional manifest fields (provenance, portable_paths, input_strictness, initial_state, conditions; a null
 * producer.git_commit) and the trajectory columns condition and role, and the trajectories_dense table.
 * protwise never had a published contract (PhosKinTime removed it in 0.7.0, whose contracts allow
 * networkmodel only), so the frozen phoskintime-vis draft is kept for 1.0 protwise bundles alone.
 * 1.3–1.7 add optional manifest fields (fitted, observations, value_provenance, model_inputs, forms, state_patterns,
 * study, removed_parameters, latent_tfs) and table columns (state_pattern; condition in kinase_activity and
 * steady_state). Every one is optional here: an absent field means its feature is not used.
 */
export const adapterV1: VersionAdapter = {
  id: 'v1',
  major: 1,
  maxKnownMinor: PUBLISHED.length - 1,
  contractFor(m, minor) {
    if (minor === 0 && Array.isArray(m.workflows) && m.workflows.includes('protwise'))
      return { contract: '1.0-draft', draft: true, notice: 'Legacy protwise bundle: checked against phoskintime-vis’s frozen 1.0 draft. PhosKinTime never published a schema for protwise.' }
    return { contract: PUBLISHED[Math.min(minor, PUBLISHED.length - 1)], draft: false, notice: null }
  },
  toMeta(m): BundleMeta {
    const files: FileEntry[] = (m.files ?? []).map((f: any) => ({
      path: f.path,
      sha256: f.sha256,
      bytes: f.bytes,
      kind: f.kind,
      table: f.table,
      rows: f.rows,
      columns: f.columns?.map((c: any) => ({ name: c.name, dtype: c.dtype, unit: s(c.unit), nullable: c.nullable ?? true })),
      array: f.array,
      passthrough: f.passthrough ? { sourcePath: f.passthrough.source_path, sheet: s(f.passthrough.sheet) } : undefined,
    }))
    return {
      schemaVersion: m.bundle_schema,
      adapter: this.id,
      bundleId: m.bundle_id,
      createdUtc: m.created_utc,
      phoskintimeVersion: m.producer.phoskintime_version,
      gitCommit: s(m.producer.git_commit),
      codeFingerprint: s(m.producer.code_fingerprint),
      gitBranch: s(m.producer.git_branch),
      repository: s(m.producer.repository),
      doi: s(m.producer.doi),
      workflows: m.workflows,
      modelId: String(m.model.model_id),
      modelVariant: s(m.model.variant),
      configSha256: m.config_sha256,
      parameterOrderSha256: m.parameter_order_sha256,
      stateOrderSha256: m.state_order_sha256,
      inputs: (m.inputs ?? []).map((i: any) => ({ name: i.name, sha256: i.sha256, bytes: i.bytes ?? null, path: s(i.path), copied: typeof i.copied === 'boolean' ? i.copied : null })),
      files,
      layers: (m.layers ?? []).map((l: any) => ({
        id: l.id,
        label: s(l.label),
        unit: s(l.unit),
        foldChangeBaseline: l.fold_change_baseline
          ? { time: l.fold_change_baseline.time, method: s(l.fold_change_baseline.method), note: s(l.fold_change_baseline.note) }
          : null,
      })),
      parameters: (m.parameters ?? []).map((p: any) => ({
        name: p.name,
        label: s(p.label),
        group: s(p.group),
        unit: s(p.unit),
        description: s(p.description),
      })),
      parameterGroups: (m.parameter_groups ?? []).map((g: any) => ({ id: g.id, label: s(g.label), unit: s(g.unit) })),
      missing: (m.missing ?? []).map((x: any) => ({ artifact: x.artifact, reason: x.reason, workflow: s(x.workflow) })),
      skipped: (m.skipped ?? []).map((x: any) => ({ artifact: x.artifact, reason: x.reason, workflow: s(x.workflow) })),
      warnings: (m.warnings ?? []).map((w: any) => ({ code: s(w.code), message: w.message, issue: s(w.issue) })),
      knownIssuesOpen: Array.isArray(m.known_issues_open)
        ? m.known_issues_open.map((k: any) =>
            typeof k === 'string'
              ? { id: k, severity: null, status: null, title: null, text: null }
              : { id: k.id, severity: s(k.severity), status: s(k.status), title: s(k.title), text: s(k.text) },
          )
        : null,
      knownIssuesSource: m.known_issues_source ? { path: s(m.known_issues_source.path), commit: s(m.known_issues_source.commit) } : null,
      provenance: m.provenance && typeof m.provenance === 'object' && !Array.isArray(m.provenance) ? m.provenance : null,
      portablePaths: m.portable_paths === true,
      inputStrictness: s(m.input_strictness),
      initialState: m.initial_state && typeof m.initial_state === 'object'
        ? { policy: s(m.initial_state.policy), maxPhoFrac: typeof m.initial_state.max_pho_frac === 'number' ? m.initial_state.max_pho_frac : null }
        : null,
      conditions: Array.isArray(m.conditions)
        ? m.conditions.filter((c: any) => c && typeof c.id === 'string').map((c: any) => ({
            id: c.id,
            stimulus: s(c.stimulus),
            perturbation: s(c.perturbation),
            dose: typeof c.dose === 'number' ? c.dose : null,
            description: s(c.description),
          }))
        : [],
      fitted: typeof m.fitted === 'boolean' ? m.fitted : null,
      observations: n(m.observations),
      valueProvenance: obj(m.value_provenance)
        ? Object.fromEntries(Object.entries(m.value_provenance).filter(([, v]) => typeof v === 'number')) as Record<string, number>
        : null,
      modelInputs: Array.isArray(m.model_inputs)
        ? m.model_inputs.filter((x: any) => obj(x)).map((x: any) => ({
            id: s(x.id) ?? 'input',
            per: s(x.per),
            kind: s(x.kind),
            role: s(x.role),
            source: s(x.source),
            value: typeof x.value === 'string' ? x.value : null,
            doc: s(x.doc),
          }))
        : [],
      conservationLaws: Array.isArray(m.model?.conservation_laws) ? m.model.conservation_laws.filter((x: any) => obj(x)) : null,
      steadyStateMethod: s(m.model?.steady_state_method),
      forms: obj(m.forms) ? { sets: s(m.forms.sets), count: n(m.forms.count), idScheme: s(m.forms.id_scheme) } : null,
      statePatterns: n(m.state_patterns),
      study: obj(m.study)
        ? {
            name: s(m.study.name),
            label: s(m.study.label),
            mechanism: s(m.study.mechanism),
            data: s(m.study.data),
            network: s(m.study.network),
            networkStorage: s(m.study.network_storage),
            filesSha256: Object.fromEntries(Object.entries(obj(m.study.files_sha256) ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
          }
        : null,
      removedParameters: Object.entries(obj(m.removed_parameters) ?? {}).map(([group, v]) => ({ group, reason: s(obj(v)?.reason), value: obj(v)?.value ?? null })),
      latentTfs: latentTfs(m.latent_tfs),
    }
  },
}
