// What the pages ask of a snapshot: typed lookups over its verified files, and the provenance of what they draw.
// Nothing here computes a value: rows are returned as stored (null stays null), joined only on the ids the snapshot
// gives (FORMAT.md).
import { readRows, type ReadStats } from './parquet'
import type { Snapshot } from './snapshot'
import type { AtlasProvenance } from '../../vendor/pkv/lib/export/settings'
import type {
  Contribution, TfoptContribution, TfoptWeight, CurveRow, DerivedSource, Edge, Entity, ForgeRelease, LicenceRecord, Measurement, NetNode, NetworkSource, Row, RunEntry, SearchEntry,
  SimilarityIndex, Study, Trajectory,
} from './types'

export const P = {
  studies: 'export/studies.parquet',
  conditions: 'export/conditions.parquet',
  entities: 'export/entities.parquet',
  measurements: 'export/measurements.parquet',
  exportManifest: 'export/manifest.json',
  derivedSources: 'derived/sources.json',
  curves: 'derived/curves.parquet',
  observations: 'derived/observations.parquet',
  networkSources: 'network/sources.json',
  nodes: 'network/nodes.parquet',
  edges: 'network/edges.parquet',
  runs: 'runs/runs.json',
  trajectories: 'runs/trajectories.parquet',
  contributions: 'runs/kinopt_contributions.parquet',
  tfoptWeights: 'runs/tfopt_weights.parquet',
  tfoptContributions: 'runs/tfopt_contributions.parquet',
  forge: 'forge/releases.json',
  search: 'search.json',
  simIndex: 'similarity/index.json',
  simTopkI: 'similarity/topk.i32',
  simTopkF: 'similarity/topk.f32',
} as const

export class Atlas {
  private memo = new Map<string, Promise<unknown>>()
  readonly readStats: ReadStats = { groups: 0, read: 0 }

  constructor(readonly snap: Snapshot) {}

  get json() {
    return this.snap.atlas
  }

  private once<T>(key: string, f: () => Promise<T>): Promise<T> {
    let p = this.memo.get(key) as Promise<T> | undefined
    if (!p) {
      p = f()
      this.memo.set(key, p)
      p.catch(() => this.memo.delete(key))
    }
    return p
  }

  rows<T = Row>(path: string, where: Record<string, any> = {}): Promise<T[]> {
    return readRows<T>(this.snap, path, where, this.readStats)
  }

  // ------------------------------------------------------------------ export (measured)
  studies = () => this.once('studies', () => this.rows<Study>(P.studies))
  async study(key: string): Promise<Study | undefined> {
    return (await this.studies()).find((s) => s.study_key === key)
  }
  conditions = () => this.once('conditions', () => this.rows<Row>(P.conditions))
  entities = () => this.once('entities', () => this.rows<Entity>(P.entities))
  async entity(id: string): Promise<Entity[]> {
    return (await this.entities()).filter((e) => e.entity_id === id)
  }
  measurements = (entityId: string) => this.once(`m:${entityId}`, () => this.rows<Measurement>(P.measurements, { entity_id: entityId }))
  measurementsOfStudy = (key: string) => this.once(`ms:${key}`, () => this.rows<Measurement>(P.measurements, { study_key: key }))

  // ------------------------------------------------------------------ derived (ptmcurve)
  derivedSources = () => this.once('dsrc', async () => (await this.snap.json<{ sources: DerivedSource[]; note: string | null }>(P.derivedSources)))
  curves = (entityId: string) => this.once(`c:${entityId}`, () => this.rows<CurveRow>(P.curves, { entity_id: entityId }))
  curvesOfSource = (key: string) => this.once(`cs:${key}`, () => this.rows<CurveRow>(P.curves, { source_key: key }))
  observations = (entityId: string) => this.once(`o:${entityId}`, () => this.rows<Row>(P.observations, { entity_id: entityId }))
  observationsOfSource = (key: string) => this.once(`os:${key}`, () => this.rows<Row>(P.observations, { source_key: key }))

  // ------------------------------------------------------------------ network (ptmweave)
  networkSources = () => this.once('nsrc', () => this.snap.json<{ networks: NetworkSource[]; note: string | null }>(P.networkSources))
  edges = () => this.once('edges', () => this.rows<Edge>(P.edges))
  nodes = () => this.once('nodes', () => this.rows<NetNode>(P.nodes))
  edgesTo = (id: string) => this.once(`et:${id}`, () => this.rows<Edge>(P.edges, { target_id: id }))

  // ------------------------------------------------------------------ runs (model)
  runs = () => this.once('runs', () => this.snap.json<{ runs: RunEntry[]; note: string | null }>(P.runs))
  async run(id: string): Promise<RunEntry | undefined> {
    return (await this.runs()).runs.find((r) => r.run_id === id)
  }
  trajectories = (entityId: string) => this.once(`t:${entityId}`, () => this.rows<Trajectory>(P.trajectories, { entity_id: entityId }))
  trajectoriesOfRun = (runId: string) => this.once(`tr:${runId}`, () => this.rows<Trajectory>(P.trajectories, { run_id: runId }))
  contributions = (entityId: string) => this.once(`k:${entityId}`, () => this.rows<Contribution>(P.contributions, { entity_id: entityId }))
  contributionsOfKinase = (kinaseId: string) => this.once(`kk:${kinaseId}`, () => this.rows<Contribution>(P.contributions, { kinase_id: kinaseId }))
  contributionsOfRun = (runId: string) => this.once(`kr:${runId}`, () => this.rows<Contribution>(P.contributions, { run_id: runId }))
  private optional<T>(path: string, where: Record<string, any>): Promise<T[]> {
    return this.snap.has(path) ? this.rows<T>(path, where) : Promise.resolve([])
  }
  tfoptWeightsOfTf = (tf: string) => this.once(`tw:${tf}`, () => this.optional<TfoptWeight>(P.tfoptWeights, { tf_id: tf }))
  tfoptWeightsOfEntity = (id: string) => this.once(`twe:${id}`, () => this.optional<TfoptWeight>(P.tfoptWeights, { entity_id: id }))
  tfoptWeightsOfRun = (run: string) => this.once(`twr:${run}`, () => this.optional<TfoptWeight>(P.tfoptWeights, { run_id: run }))
  tfoptContributionsOfEntity = (id: string) => this.once(`tce:${id}`, () => this.optional<TfoptContribution>(P.tfoptContributions, { entity_id: id }))
  tfoptContributionsOfTf = (tf: string) => this.once(`tct:${tf}`, () => this.optional<TfoptContribution>(P.tfoptContributions, { tf_id: tf }))

  // ------------------------------------------------------------------ forge, search, similarity
  forge = () => this.once('forge', () => this.snap.json<{ releases: ForgeRelease[]; note: string | null }>(P.forge))
  search = () => this.once('search', async () => (await this.snap.json<{ entries: SearchEntry[] }>(P.search)).entries)
  hasSimilarity(): boolean {
    return !!this.json.similarity && this.snap.has(P.simIndex)
  }
  similarityIndex = () => this.once('simidx', () => this.snap.json<SimilarityIndex>(P.simIndex))

  // ------------------------------------------------------------------ licences and provenance
  licence(scope: string, key: string): LicenceRecord | undefined {
    return this.json.licences.find((l) => l.scope === scope && l.key === key)
  }

  /** "<scope> <key>: <licence>" for every licence record of a scope (networks, runs, gallery pages). */
  licenceLine(scope: string, key: string): string {
    const l = this.licence(scope, key)
    return `${scope} ${key}: licence ${l?.license ?? 'not stated'}${l?.attribution ? `; attribution: ${l.attribution}` : ''}${l?.doi ? `; DOI ${l.doi}` : ''}`
  }

  /** The provenance of a plot: the files its values come from (with their sha256 from atlas.json), studies, licences. */
  async provenance(kinds: string[], studyKeys: (string | null | undefined)[], files: string[], licences: string[] = []): Promise<AtlasProvenance> {
    const all = await this.studies().catch(() => [] as Study[])
    const keys = [...new Set(studyKeys.filter((k): k is string => !!k))].sort()
    return {
      snapshot: this.json.snapshot,
      kinds,
      studies: keys.map((k) => {
        const s = all.find((x) => x.study_key === k)
        const rec = this.licence('study', k)
        return { key: k, citation: s?.citation ?? null, doi: s?.doi ?? rec?.doi ?? null, source: s?.source ?? null, licence: s?.license ?? rec?.license ?? null }
      }),
      licences,
      files: [...new Set(files)].map((path) => ({ path, sha256: this.snap.entry(path)?.sha256 ?? 'NOT LISTED' })),
    }
  }

  /** The licence a file of the snapshot carries, from atlas.json licences[] (a join on the path; nothing invented). */
  fileLicence(path: string): string {
    const lic = this.json.licences
    const studies = lic.filter((l) => l.scope === 'study')
    const per = (ls: LicenceRecord[]) => (ls.length ? ls.map((l) => `${l.key}: ${l.license ?? 'not stated'}`).join('; ') : 'no licence record')
    const run = /^runs\/([^/]+)\//.exec(path)
    if (run && !['trajectories.parquet', 'kinopt_contributions.parquet', 'runs.json'].includes(run[1])) {
      const l = this.licence('run', run[1])
      if (l) return `run ${run[1]}: ${l.license ?? 'not stated'}`
    }
    if (path.startsWith('runs/')) return `per run: ${per(lic.filter((l) => l.scope === 'run'))}`
    if (path.startsWith('network/')) return `per network: ${per(lic.filter((l) => l.scope === 'network'))}`
    const fig = /^derived\/figures\/(.+)\.html$/.exec(path)
    if (fig) {
      const g = this.licence('ptmcurve gallery', fig[1])
      if (g) return `ptmcurve gallery ${fig[1]}: ${g.license ?? 'not stated'}`
      return `the study of source ${fig[1]} (see derived/sources.json); per study: ${per(studies)}`
    }
    if (path.startsWith('derived/')) return `per study: ${per(studies)}; gallery pages: ${per(lic.filter((l) => l.scope === 'ptmcurve gallery'))}`
    if (path.startsWith('forge/')) return `the linked study's licence; per study: ${per(studies)}`
    return `per study: ${per(studies)}`
  }
}

/** Human words for the three kinds of value (FORMAT.md): never only a colour. */
export const KIND = {
  measured: (study: string) => `measured, ${study}`,
  derived: 'derived (ptmcurve)',
  model: (run: string) => `model (${run})`,
  kinopt: 'model (KinOpt)',
} as const

/** A site's canonical id `ACC-RES-POS-ptm` in parts, or null for any other id. */
export function parseSiteId(id: string): { acc: string; residue: string; position: number; ptm: string } | null {
  const m = /^(.+)-([A-Z])-(\d+)-([a-z_]+)$/.exec(id)
  return m ? { acc: m[1], residue: m[2], position: Number(m[3]), ptm: m[4] } : null
}
