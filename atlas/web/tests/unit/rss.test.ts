// The distance to the measured data in the browser's code path (src/lib/wasm/rss.ts, atlas-core's rss_batch): equal
// to the compute/residuals.ts rules on INVENTED rows, the same bits in every module and instruction set, and equal to
// what atlas-build precomputed natively for the demo snapshot (runs/distances.json; the gather's pairing in Python
// mirrors residuals.ts, and this test keeps the two from drifting apart).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { AtlasCore, type Isa } from '../../src/lib/wasm/atlas-core'
import { rssBatch, rssWith } from '../../src/lib/wasm/rss'
import { baselinesOf, fittedTrajectories, LAYER_KIND, residuals, summarize, type LeftOut } from '../../src/lib/compute/residuals'
import { Snapshot } from '../../src/lib/data/snapshot'
import { Atlas } from '../../src/lib/data/atlas'
import type { Measurement, Trajectory } from '../../src/lib/data/types'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const manifestPath = 'public/wasm/manifest.json'
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { modules: {} }
const mod = (isa: Isa) => manifest.modules[`atlas/atlas-core-${isa}.wasm`]
const ISAS: Isa[] = ['scalar', 'simd128', 'relaxed']
const have = ISAS.every((i) => mod(i) && !mod(i).missing)

async function core(isa: Isa) {
  const m = mod(isa)
  const b = new Uint8Array(readFileSync(`public/${m.path}`))
  expect(createHash('sha256').update(b).digest('hex')).toBe(m.sha256)
  return AtlasCore.create(b, isa)
}

const M = (o: Partial<Measurement>): Measurement => ({ entity_id: 'X-S-1-phospho', entity_kind: 'ptm_site', study_key: 'S', condition: null, replicate: 'r1', time: 0, time_unit: 'minutes', value: 0, value_type: 'log2_fc', baseline_time: 0, baseline_method: null, sigma: null, sigma_reason: null, error: null, error_type: null, n: null, uniprot_id: null, gene: null, ...o })
const T = (o: Partial<Trajectory>): Trajectory => ({ run_id: 'A', study_key: 'S', entity_id: 'X-S-1-phospho', protein: 'X', psite: 'S_1', layer: 'phospho', condition: null, time_min: 0, value_pred: 1, unit: 'fold change', scenario: 'fit', role: 'observed', ...o })

/** |got − want| within 1e-12 of |want| (exactly 0 when want is 0) */
const close = (got: number, want: number) => Math.abs(got - want) <= 1e-12 * Math.abs(want)

/** series of one length each, padded with NaN to the longest, one after another */
function padded(series: number[][]): { values: Float64Array; nPoints: number } {
  const nPoints = Math.max(0, ...series.map((s) => s.length))
  const values = new Float64Array(series.length * nPoints).fill(NaN)
  series.forEach((s, i) => values.set(s, i * nPoints))
  return { values, nPoints }
}

/** seeded INVENTED series with NaN on either side (mulberry32) */
function seeded(seed: number, nSeries: number, nPoints: number) {
  const r = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const m = Float64Array.from({ length: nSeries * nPoints }, () => (r() < 0.1 ? NaN : r() * 6 - 3))
  const s = Float64Array.from(m, (v) => (r() < 0.1 ? NaN : v + (r() - 0.5) * (r() < 0.05 ? 1e6 : 0.4)))
  return { m, s }
}

const bitsOf = (a: Float64Array) => Array.from(new BigUint64Array(a.slice().buffer))

describe.skipIf(!have)('the distance to the measured data in the browser (atlas-core rss_batch)', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', folderFetcher('public'))
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('rssBatch equals the residuals.ts rules within 1e-12 relative', async () => {
    // three entities, measured at 0..120 min in two replicates; the model at the same times, a few points left out
    const times = [0, 5, 15, 30, 60, 120]
    const ids = ['X-S-1-phospho', 'Y-T-2-phospho', 'Z-S-3-phospho']
    const meas: Measurement[] = []
    const traj: Trajectory[] = []
    ids.forEach((id, k) =>
      times.forEach((t, j) => {
        const fc = 1 + 0.3 * Math.sin(j + k) + 0.01 * k
        traj.push(T({ entity_id: id, time_min: t, value_pred: k === 2 && j === 4 ? null : fc }))
        for (const rep of ['r1', 'r2']) meas.push(M({ entity_id: id, replicate: rep, time: t, value: k === 1 && j === 2 && rep === 'r2' ? null : Math.log2(fc) + (rep === 'r1' ? 0.05 : -0.07) * (j + 1) }))
      }),
    )
    const r = residuals('A', 'S', meas, traj)
    expect(r.leftOut.reduce((a, l) => a + l.count, 0)).toBe(3)
    const per = ids.map((id) => r.points.filter((p) => p.entity_id === id))
    const m = padded(per.map((ps) => ps.map((p) => p.measured)))
    const s = padded(per.map((ps) => ps.map((p) => p.model_on_measured_scale)))
    const got = await rssBatch(m.values, s.values, ids.length, m.nPoints)
    per.forEach((ps, i) => {
      const want = summarize(ps.map((p) => p.residual))
      expect(got.n[i]).toBe(want.n)
      expect(close(got.rss[i], want.rss!), `${ids[i]}: ${got.rss[i]} vs ${want.rss}`).toBe(true)
    })
    expect([...got.n]).toEqual([12, 11, 10])
    // the whole run as one series
    const all = await rssBatch(Float64Array.from(r.points, (p) => p.measured), Float64Array.from(r.points, (p) => p.model_on_measured_scale), 1, r.points.length)
    expect(all.n[0]).toBe(33)
    expect(close(all.rss[0], summarize(r.points.map((p) => p.residual)).rss!)).toBe(true)
  })

  it('NaN is left out and not counted; no series and series of no points', async () => {
    const nan = NaN
    const got = await rssBatch(Float64Array.from([1, nan, 3, 4, 5, nan, 2.5]), Float64Array.from([0, 2, nan, 4, 1, nan, 2]), 1, 7)
    expect([got.rss[0], got.n[0]]).toEqual([17.25, 4])
    const none = await rssBatch(new Float64Array(0), new Float64Array(0), 0, 9)
    expect([none.rss.length, none.n.length]).toEqual([0, 0])
    const empty = await rssBatch(new Float64Array(0), new Float64Array(0), 3, 0)
    expect([...empty.rss, ...empty.n]).toEqual([0, 0, 0, 0, 0, 0])
    await expect(rssBatch(new Float64Array(5), new Float64Array(6), 2, 3)).rejects.toThrow(/not 2 series of 3/)
  })

  it('wasm variants agree bit for bit', async () => {
    const results: [string, unknown][] = []
    for (const nPoints of [0, 1, 3, 4, 5, 7, 8, 37, 64, 255, 1000]) {
      const nSeries = 1 + (nPoints % 4)
      const { m, s } = seeded(nPoints + 11, nSeries, nPoints)
      const runs: [string, { rss: bigint[]; n: number[] }][] = []
      for (const isa of ISAS) {
        const c = await core(isa)
        for (const code of isa === 'relaxed' ? [4, 3, 0] : isa === 'simd128' ? [3, 0] : [0]) {
          c.setIsa(code)
          const r = rssWith(c, m, s, nSeries, nPoints)
          runs.push([`${isa}/${code}`, { rss: bitsOf(r.rss), n: [...r.n] }])
        }
      }
      for (const [name, r] of runs.slice(1)) expect(r, `${name}, ${nPoints} points`).toEqual(runs[0][1])
      results.push([`${nPoints}`, runs[0][1]])
    }
    // the comparison says something: points left out and points counted
    const counted = results.reduce((a, [, r]) => a + (r as { n: number[] }).n.reduce((x, y) => x + y, 0), 0)
    expect(counted).toBeGreaterThan(1000)
  })

  it('rssBatch runs on the page’s one atlas-core instance, checked against the scalar kernels', async () => {
    const { atlasCore, selfCheck } = await import('../../src/lib/wasm/atlas-core')
    const loaded = await atlasCore()
    expect(selfCheck(loaded.core, loaded.isaCode)).toBe(true)
  })
})

interface Distances {
  format: string
  isa: string
  runs: { run_id: string; study_key: string; total: Distance; entities: (Distance & { entity_id: string; entity_kind: string })[] }[]
}
interface Distance {
  rss: number | null
  n: number
  left_out: LeftOut[]
}

const reasons = (l: LeftOut[]) => Object.fromEntries(l.map((x) => [x.reason, x.count]))

describe.skipIf(!have || !haveSnapshot)('distances.json of the demo snapshot', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', folderFetcher('public'))
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('distances.json of the demo snapshot equals residuals() through rssBatch', async () => {
    const a = new Atlas(await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }))
    expect(a.snap.has('runs/distances.json'), 'run the rebuild of the demo snapshot (atlas-build precompute)').toBe(true)
    const d = await a.snap.json<Distances>('runs/distances.json')
    expect(d.format).toBe('chronosptm-atlas-distances/1')
    const runs = (await a.runs()).runs
    expect(d.runs.map((r) => r.run_id)).toEqual(runs.map((r) => r.run_id))
    let pairs = 0
    for (const run of runs) {
      const got = d.runs.find((r) => r.run_id === run.run_id)!
      expect(got.study_key).toBe(run.study_key)
      const traj = await a.trajectoriesOfRun(run.run_id)
      const meas = await a.measurementsOfStudy(run.study_key)
      const baselines = baselinesOf(run, (await a.study(run.study_key))?.baseline_time ?? null)
      const check = async (have: Distance, rows: Measurement[], what: string) => {
        const r = residuals(run.run_id, run.study_key, rows, traj, baselines)
        const k = await rssBatch(Float64Array.from(r.points, (p) => p.measured), Float64Array.from(r.points, (p) => p.model_on_measured_scale), 1, r.points.length)
        expect(have.n, what).toBe(r.points.length)
        expect(k.n[0], what).toBe(r.points.length)
        if (r.points.length === 0) expect(have.rss, what).toBeNull()
        else expect(close(have.rss!, k.rss[0]), `${what}: ${have.rss} vs ${k.rss[0]}`).toBe(true)
        expect(reasons(have.left_out), what).toEqual(reasons(r.leftOut))
        expect(have.left_out.map((l) => l.reason), what).toEqual(have.left_out.map((l) => l.reason).sort())
        return r.points.length
      }
      pairs += await check(got.total, meas, `${run.run_id} total`)
      // the entities listed: those of the study's measured values that the run's fitted, observed trajectories hold
      const key = (id: string, kind: string) => `${id}\u0000${kind}`
      const held = new Set(
        fittedTrajectories(traj)
          .filter((t) => (!t.role || t.role === 'observed') && t.entity_id && t.layer && LAYER_KIND[t.layer])
          .map((t) => key(t.entity_id!, LAYER_KIND[t.layer!])),
      )
      const listed = [...new Set(meas.map((m) => key(m.entity_id, m.entity_kind)))].filter((k) => held.has(k)).sort()
      expect(got.entities.map((e) => key(e.entity_id, e.entity_kind))).toEqual(listed)
      expect(listed.length).toBeGreaterThan(3)
      let sum = 0
      for (const e of got.entities) sum += await check(e, meas.filter((m) => m.entity_id === e.entity_id && m.entity_kind === e.entity_kind), `${run.run_id} ${e.entity_id}`)
      expect(sum).toBe(got.total.n)
    }
    expect(pairs).toBeGreaterThan(20)
  })
})
