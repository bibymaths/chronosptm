// Similar: top k in the Explorer (src/lib/explore/topk.ts) over the demo snapshot's similarity index (INVENTED data).
// A stored query is answered from the precomputed rows (topk.i32, topk.f32); a live query, resampled by the index's
// rules and searched with atlas-core's kernels, gives the same answer for a stored curve, bit for bit, on every module
// and instruction set; k is clamped to 1–20 and the pool picks the query (model and measured are never ranked together).
import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Snapshot } from '../../src/lib/data/snapshot'
import { Atlas } from '../../src/lib/data/atlas'
import { SimilarityData } from '../../src/lib/similarity/data'
import { InlineDistancer, rowValue, sharedGrid } from '../../src/lib/similarity/search'
import { AtlasCore, ISA_CODE, type Isa } from '../../src/lib/wasm/atlas-core'
import { brightNodes, cardQuery, clampK, hoverWords, simLines, simWords, topK, type LiveCurve, type Match, type QueryCurve, type Searcher } from '../../src/lib/explore/topk'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const manifestPath = 'public/wasm/manifest.json'
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { modules: {} }
const mod = (isa: Isa) => manifest.modules[`atlas/atlas-core-${isa}.wasm`]
const have = (['scalar', 'simd128', 'relaxed'] as Isa[]).every((i) => mod(i) && !mod(i).missing)

async function core(isa: Isa) {
  const m = mod(isa)
  const b = new Uint8Array(readFileSync(`public/${m.path}`))
  expect(createHash('sha256').update(b).digest('hex')).toBe(m.sha256)
  return AtlasCore.create(b, isa)
}
const bits = (a: number[]) => Array.from(new Uint32Array(Float32Array.from(a).buffer))

interface InputCurve { id: string; kind: string; value_type: string | null; study_key: string | null; entity_id: string; noise: number | null; times_min: number[]; values: number[] }

let loaded: Promise<{ atlas: Atlas; data: SimilarityData; input: InputCurve[] }> | null = null
function snapshot() {
  loaded ??= (async () => {
    const atlas = new Atlas(await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }))
    const data = await SimilarityData.load(atlas)
    const input = (await atlas.snap.json<{ curves: InputCurve[] }>('similarity/input.json')).curves
    return { atlas, data, input }
  })()
  return loaded
}
const searcher = (data: SimilarityData, c: AtlasCore): Searcher => ({ data, engine: async () => ({ core: c, distancer: new InlineDistancer(c) }) })
const rowsOf = (data: SimilarityData, kind: string) => Array.from({ length: data.n }, (_, i) => i).filter((i) => data.curve(i).kind === kind)
const rowOf = (data: SimilarityData, id: string) => {
  const r = data.rowOf(id)
  if (r === undefined) throw new Error(`${id} is not in the demo index`)
  return r
}
const NONE = { none: 'not asked' }
const RUN = 'run-open-1'
const STUDY = 'Synthetic2026_atlas_open'
const S5 = 'P10001-S-5-phospho'

describe.skipIf(!haveSnapshot || !have)('Similar: top k', () => {
  it('index answers equal the precomputed rows', async () => {
    const { data } = await snapshot()
    const s = searcher(data, await core('scalar'))
    for (const [kind, pool] of [['model', 'model'], ['measured', 'measured']] as const) {
      const rows = rowsOf(data, kind)
      expect(rows.length).toBeGreaterThan(0)
      for (const i of rows) {
        const q: QueryCurve = kind === 'model' ? { model: { row: i }, measured: NONE } : { model: NONE, measured: { rows: [i] } }
        const got = await topK(q, 20, pool, s)
        const want = data.precomputed(i)
        expect(got.map((m) => m.row), data.curve(i).id).toEqual(want.map((n) => n.row))
        expect(bits(got.map((m) => m.distance)), data.curve(i).id).toEqual(bits(want.map((n) => n.dist)))
        const q0 = data.curve(i)
        for (const m of got) {
          const c = data.curve(m.row)
          expect(m).toMatchObject({ id: c.id, kind: c.kind, entity: c.entity_id, study: c.study_key, run_id: c.kind === 'model' ? c.source : null, valueType: c.value_type, scaled: data.poolOf(m.row).scaled, via: 'index' })
          const g = sharedGrid(q0, c, data.index.grid, data.index.min_overlap)!
          expect(m.range).toEqual([g[0], g[g.length - 1]])
        }
      }
    }
    // the card's replicates: their lists merged, each curve once at its smaller distance, nearest first (ties: lower row)
    const reps = [rowOf(data, `measured|${STUDY}|${S5}|ptm_site||r1`), rowOf(data, `measured|${STUDY}|${S5}|ptm_site||r2`)]
    const merged = await topK({ model: NONE, measured: { rows: reps } }, 20, 'measured', s)
    const best = new Map<number, number>()
    for (const r of reps) for (const n of data.precomputed(r)) best.set(n.row, Math.min(best.get(n.row) ?? Infinity, n.dist))
    const want = [...best].sort((a, b) => a[1] - b[1] || a[0] - b[0]).slice(0, 20)
    expect(merged.map((m) => m.row)).toEqual(want.map(([r]) => r))
    expect(bits(merged.map((m) => m.distance))).toEqual(bits(want.map(([, d]) => d)))
    expect(new Set(merged.map((m) => m.row)).size).toBe(merged.length)
  })

  it('a live query equals the index answer for a stored curve', async () => {
    const { data, input } = await snapshot()
    const byId = new Map(input.map((c) => [c.id, c]))
    for (const isa of ['scalar', 'simd128', 'relaxed'] as Isa[]) {
      const c = await core(isa)
      const codes = isa === 'relaxed' ? [4, 3, 0] : isa === 'simd128' ? [3, 0] : [0]
      expect(c.isaCode).toBe(ISA_CODE[isa])
      for (const code of codes) {
        c.setIsa(code)
        const s = searcher(data, c)
        // every curve of the index, as its knots (similarity/input.json) put through the live path
        for (let i = 0; i < data.n; i++) {
          const curve = data.curve(i)
          const knots = byId.get(curve.id)!
          const live: LiveCurve = { kind: knots.kind, valueType: knots.value_type, noise: knots.noise, study: knots.study_key, entity: knots.entity_id, times: Float32Array.from(knots.times_min), values: Float32Array.from(knots.values) }
          const got = await topK({ model: { live }, measured: NONE }, 20, 'model', s)
          const want = data.precomputed(i)
          expect(got.map((m) => m.row), `${curve.id} ${isa}/${code}`).toEqual(want.map((n) => n.row))
          expect(bits(got.map((m) => m.distance)), `${curve.id} ${isa}/${code}`).toEqual(bits(want.map((n) => n.dist)))
          expect(got.every((m) => m.via === 'live')).toBe(true)
        }
      }
    }
  })

  it('k is clamped and the pool filters', async () => {
    expect([clampK(0), clampK(-3), clampK(1), clampK(5), clampK(5.7), clampK(20), clampK(99), clampK(NaN)]).toEqual([1, 1, 1, 5, 5, 20, 20, 5])
    const { data } = await snapshot()
    const s = searcher(data, await core('scalar'))
    const model = rowOf(data, `model|${RUN}|${S5}|phospho||networkmodel|fit|best`)
    const reps = [rowOf(data, `measured|${STUDY}|${S5}|ptm_site||r1`), rowOf(data, `measured|${STUDY}|${S5}|ptm_site||r2`)]
    const q: QueryCurve = { model: { row: model }, measured: { rows: reps } }
    // k below 1 is 1, above 20 is 20
    expect(await topK(q, 0, 'model', s)).toHaveLength(1)
    expect(await topK(q, 99, 'measured', s)).toHaveLength(20)
    // the pool picks the query, and so the kind of the matches
    const m = await topK(q, 5, 'model', s)
    expect(m.map((x) => x.kind)).toEqual(['model', 'model', 'model', 'model'])
    const r = await topK(q, 5, 'measured', s)
    expect(r.map((x) => x.kind)).toEqual(['measured', 'measured', 'measured', 'measured', 'measured'])
    // both: k of each, never ranked against each other (the model ones, then the measured ones)
    const both = await topK(q, 5, 'both', s)
    expect(both).toEqual([...m, ...r])
    // derived (ptmcurve) curves are not a pool: no query reaches them
    for (const pool of ['model', 'measured', 'both'] as const) expect((await topK(q, 20, pool, s)).some((x) => x.kind === 'derived')).toBe(false)
    // a part of the query that is not there gives no match of its kind
    expect(await topK({ model: { none: 'no entity' }, measured: { rows: reps } }, 5, 'model', s)).toEqual([])
    expect(await topK({ model: { row: model }, measured: { none: 'no entity' } }, 5, 'both', s)).toEqual(m)
  })

  it('a card’s query: as fitted from the index, your change live, the replicates from the index; or why not', async () => {
    const { data } = await snapshot()
    const ctx = { data, runId: RUN, studyKey: STUDY, timeUnit: 'min' }
    const site = { entityId: S5, entityKind: 'ptm_site', changedStored: null }
    expect(cardQuery(site, ctx)).toEqual({
      model: { row: rowOf(data, `model|${RUN}|${S5}|phospho||networkmodel|fit|best`) },
      measured: { rows: [rowOf(data, `measured|${STUDY}|${S5}|ptm_site||r1`), rowOf(data, `measured|${STUDY}|${S5}|ptm_site||r2`)] },
    })
    // mRNA and protein of one gene share an entity id: the entity kind tells them apart
    const mrna = cardQuery({ entityId: 'P10001', entityKind: 'transcript', changedStored: null }, ctx)
    expect(mrna.model).toEqual({ row: rowOf(data, `model|${RUN}|P10001|rna||networkmodel|fit|best`) })
    expect(mrna.measured).toEqual({ rows: [rowOf(data, `measured|${STUDY}|P10001|transcript||r1`), rowOf(data, `measured|${STUDY}|P10001|transcript||r2`)] })
    // your change: live, in the value type of the run's own model curves; a value it does not have is left out
    const live = cardQuery({ ...site, changedStored: { unit: 'fold change', times: Float64Array.from([0, 30, 60, 120]), values: Float64Array.from([1, 1.4, NaN, 0.9]) } }, ctx)
    expect(live.model).toMatchObject({ live: { kind: 'model', valueType: 'fold change (phospho)', noise: null, study: STUDY, entity: S5, dropped: 1 } })
    expect(Array.from((live.model as { live: LiveCurve }).live.times)).toEqual([0, 30, 120])
    expect(live.measured).toEqual(cardQuery(site, ctx).measured)
    // why not, in words
    expect(cardQuery({ entityId: null, entityKind: null, changedStored: null }, ctx)).toEqual({
      model: { none: 'this node has no entity of the export (a kinase’s or a TF’s activity), and the similarity index holds only curves that join one' },
      measured: { none: 'this node has no entity of the export (a kinase’s or a TF’s activity), so it has no measured curve' },
    })
    expect(cardQuery(site, { ...ctx, timeUnit: 'h' }).model).toEqual({ none: 'the run’s time unit is h, not minutes, and the similarity index is in minutes' })
    expect(cardQuery({ ...site, changedStored: { why: 'your change has no fold change: its amount at the baseline time t = 0 is 0' } }, ctx).model).toEqual({ none: 'your change has no fold change: its amount at the baseline time t = 0 is 0' })
    expect(cardQuery({ ...site, changedStored: { unit: 'fold change', times: Float64Array.from([0, 30, 60]), values: Float64Array.from([2, 2, 2]) } }, ctx).model).toEqual({ none: 'your change is flat here (all its values equal), and flat curves are left out of the similarity index' })
    expect(cardQuery({ ...site, changedStored: { unit: 'invented unit', times: Float64Array.from([0, 30]), values: Float64Array.from([1, 2]) } }, ctx).model).toEqual({ none: 'no model curve of the similarity index is in your change’s value type (invented unit, of a ptm_site)' })
    expect(cardQuery({ entityId: 'Z9ZZG1', entityKind: 'ptm_site', changedStored: null }, ctx)).toEqual({
      model: { none: 'the run’s stored curve of this node is not in the similarity index (a flat curve, or one with one time, is left out)' },
      measured: { none: `no measured curve of Z9ZZG1 (ptm_site) in study ${STUDY} is in the similarity index (a flat curve, or one with one time, is left out)` },
    })
  })

  it('n of k: fewer comparable curves are drawn and said; where the query is from is said', async () => {
    const { data } = await snapshot()
    const s = searcher(data, await core('scalar'))
    const q = cardQuery({ entityId: S5, entityKind: 'ptm_site', changedStored: null }, { data, runId: RUN, studyKey: STUDY, timeUnit: 'min' })
    const m = await topK(q, 5, 'model', s)
    expect(simWords(q, m, 5, 'model')).toEqual(['similar model curves: to as fitted, from the index; 4 of 5: only 4 curves share this value type'])
    const r = await topK(q, 5, 'measured', s)
    expect(simWords(q, r, 5, 'measured')).toEqual(['similar measured curves: to the card’s measured values (2 replicates), from the index; your change does not change them'])
    expect(simWords(q, [...m, ...r], 5, 'both')).toEqual([...simWords(q, m, 5, 'model'), ...simWords(q, r, 5, 'measured')])
    const live: QueryCurve = { model: { live: { kind: 'model', valueType: 'fold change (phospho)', noise: null, study: STUDY, entity: S5, times: [], values: [] } }, measured: q.measured }
    expect(simWords(live, m.slice(0, 4), 4, 'model')).toEqual(['similar model curves: to your change, searched live with atlas-core’s kernels'])
    expect(simWords({ model: { none: 'no entity' }, measured: { none: 'none here' } }, [], 5, 'both')).toEqual(['no similar model curve: no entity', 'no similar measured curve: none here'])
    expect(simWords(q, [], 5, 'model')).toEqual(['similar model curves: to as fitted, from the index; 0 of 5: no curve shares this value type'])
  })

  it('a match is drawn over the range compared, at the grid points, on the card’s scale, and named in words', async () => {
    const { data } = await snapshot()
    const s = searcher(data, await core('scalar'))
    const q = cardQuery({ entityId: S5, entityKind: 'ptm_site', changedStored: null }, { data, runId: RUN, studyKey: STUDY, timeUnit: 'min' })
    const both = await topK(q, 2, 'both', s)
    const S = data.index.grid
    for (const view of ['fc', 'log2'] as const) {
      const lines = simLines(both, data, view)
      expect(lines.map((l) => l.kind)).toEqual(['model', 'model', 'measured', 'measured'])
      for (const [j, l] of lines.entries()) {
        const m = both[j], c = data.curve(m.row)
        expect(l.pts).toHaveLength(S)
        expect(l.pts[0].t).toBe(m.range[0])
        expect(l.pts[S - 1].t).toBe(m.range[1])
        for (const p of l.pts) {
          const v = rowValue(data.row(m.row), c.t0, c.t1, p.t)
          // a model match is a fold change: as it is on fold change, its log2 on log2; a measured one is a log2 fold change
          const want = m.kind === 'model' ? (view === 'fc' ? v : v > 0 ? Math.log2(v) : null) : view === 'fc' ? 2 ** v : v
          expect(p.y).toBe(want)
        }
      }
    }
    const names = (id: string | null) => (id === 'P10001-T-9-phospho' ? 'GENEP1 T9 phospho' : null)
    expect(hoverWords(both[0], names)).toEqual(['similar: GENEP1 T9 phospho · Synthetic2026_atlas_open · distance 0.07419 (unscaled) · compared 0–240 min', 'model curve of run-open-1, fold change (phospho); the distance is on that value type, whatever the card’s scale'])
    expect(hoverWords(both[2], () => null)[1]).toBe('measured curve, log2_fc; the distance is on that value type, whatever the card’s scale')
    // a match with no distance is never drawn (and never as 0)
    expect(simLines([{ ...both[0], distance: NaN }], data, 'fc')).toEqual([])
  })

  it('the band keeps the cards’ nodes and this model’s nodes of their matches bright', () => {
    const at = (o: Partial<Match>): Match => ({ row: 0, id: '', kind: 'model', entity: null, entityKind: null, study: STUDY, run_id: RUN, valueType: null, distance: 0.1, scaled: false, range: [0, 1], via: 'index', ...o })
    const nodes = [
      { key: 'site:S5', entityId: S5, entityKind: 'ptm_site' },
      { key: 'site:T9', entityId: 'P10001-T-9-phospho', entityKind: 'ptm_site' },
      { key: 'site:Y3', entityId: 'P10002-Y-3-phospho', entityKind: 'ptm_site' },
      { key: 'mrna:P2', entityId: 'P10002', entityKind: 'transcript' },
      { key: 'protein:P2', entityId: 'P10002', entityKind: 'protein' },
      { key: 'kinase:K1', entityId: null, entityKind: null },
    ]
    const matches = [
      // this run's model curve: bright
      at({ kind: 'model', entity: 'P10001-T-9-phospho', entityKind: 'ptm_site', run_id: RUN }),
      // another run's: not this model's
      at({ kind: 'model', entity: 'P10002-Y-3-phospho', entityKind: 'ptm_site', run_id: 'run-open-2' }),
      // a measured curve of this run's study: bright, only the node of its kind
      at({ kind: 'measured', entity: 'P10002', entityKind: 'protein', run_id: null, study: STUDY }),
      // of another study: not this model's
      at({ kind: 'measured', entity: 'P10002', entityKind: 'transcript', run_id: null, study: 'Synthetic2026_atlas_second' }),
    ]
    expect([...brightNodes(['site:S5'], matches, { runId: RUN, studyKey: STUDY }, nodes)].sort()).toEqual(['protein:P2', 'site:S5', 'site:T9'])
  })
})

// Never part of Zen mode (the spec's "Similar: top k"): only the curves panel imports it, so a view that does not mount
// the curves (Zen) loads none of it.
describe('Similar: top k stays in the curves panel', () => {
  it('only the curves panel imports topk.ts, SimilarTopK.svelte and SimilarLines.svelte', async () => {
    const { readdirSync } = await import('node:fs')
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.(ts|svelte)$/.test(f)).map((f) => `src/${f}`)
    const importers = files.filter((f) => /from '[^']*\/(topk|SimilarTopK\.svelte|SimilarLines\.svelte)'/.test(readFileSync(f, 'utf8'))).sort()
    expect(importers).toEqual(['src/lib/explore/CurveCard.svelte', 'src/lib/explore/Curves.svelte', 'src/lib/explore/SimilarLines.svelte', 'src/lib/explore/SimilarTopK.svelte'])
  })
})
