// The Explore page's engine (src/lib/engine/engine.ts) in Node: sbmlsim-core's pool on worker threads, with the
// engine, math library and worker scripts the site serves (public/wasm/sbmlsim/, each checked against
// wasm/manifest.json), on the demo snapshot's run-open-1 (INVENTED data): its compiled model, and the stored
// trajectories that model reproduces.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { IntegrityError, Snapshot } from '../../src/lib/data/snapshot'
import { Atlas } from '../../src/lib/data/atlas'
import { closeEngine, ENGINE_LABEL, enginePool, GRID_POINTS, LOG_POINTS, openModel, simulate, simulateWith, useHost } from '../../src/lib/engine/engine'
import type { ModelHandle, Parity, SimFailure, SimResult, Unavailable } from '../../src/lib/engine/types'
import type { RunEntry } from '../../src/lib/data/types'
import type { Scenario } from '../../src/lib/explore/scenario'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'
import { detectAgain } from '../../src/lib/platform/caps'

const RUN = 'run-open-1'
const ENGINE = `runs/${RUN}/engine`
const FIT: Scenario = { experiments: [], params: {} }
const KNOCKOUT: Scenario = { experiments: [{ kind: 'knockout', kinase: 'K10001' }], params: {} }
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** fetch() of file: URLs (the engine's wasm/manifest.json and modules under public/) */
async function fileFetcher(url: string): Promise<Response> {
  const path = fileURLToPath(url)
  return existsSync(path) ? new Response(new Uint8Array(readFileSync(path)) as BodyInit) : new Response('not found', { status: 404 })
}

const load = (fetcher = folderFetcher(SNAPSHOT)) => Snapshot.load({ base: './data/', fetcher, cache: null }).then((s) => new Atlas(s))

/**
 * The demo snapshot with some files changed: `json` rewrites a JSON file (atlas.json then lists the new sha256, as a
 * snapshot sealed that way would), `unlist` takes files out of atlas.json.
 */
async function stub({ json = {}, unlist = [] }: { json?: Record<string, (v: any) => unknown>; unlist?: string[] }): Promise<Atlas> {
  const atlas = JSON.parse(readFileSync(join(SNAPSHOT, 'atlas.json'), 'utf8'))
  const changed = new Map<string, Uint8Array>()
  for (const [path, change] of Object.entries(json)) {
    const b = new TextEncoder().encode(JSON.stringify(change(JSON.parse(readFileSync(join(SNAPSHOT, path), 'utf8')))))
    changed.set(path, b)
    Object.assign(atlas.files.find((f: { path: string }) => f.path === path), { sha256: sha(b), bytes: b.byteLength })
  }
  atlas.files = atlas.files.filter((f: { path: string }) => !unlist.includes(f.path))
  const disk = folderFetcher(SNAPSHOT)
  return load(async (url) => {
    const path = url.replace(/^\.\/data\//, '')
    if (path === 'atlas.json') return new Response(JSON.stringify(atlas))
    const b = changed.get(path)
    return b ? new Response(b as BodyInit) : disk(url)
  })
}

const isResult = (r: SimResult | SimFailure): r is SimResult => 'times' in r
const isHandle = (h: ModelHandle | Unavailable): h is ModelHandle => 'knobs' in h

describe.skipIf(!haveSnapshot)('the engine: a run’s fitted model simulated in sbmlsim-core workers', () => {
  let atlas: Atlas
  let h: ModelHandle

  beforeAll(async () => {
    useHost({ base: pathToFileURL(resolve('public')).href + '/', fetcher: fileFetcher, createWorker: (url) => new Worker(url), workers: 2 })
    atlas = await load()
    const opened = await openModel(RUN, atlas)
    if (!isHandle(opened)) throw new Error(`${RUN} did not open: ${opened.detail}`)
    h = opened
  })
  afterAll(() => closeEngine())

  it('fitted scenario reproduces the stored trajectories', async () => {
    const pinned = JSON.parse(readFileSync('node_modules/sbmlsim-core/package.json', 'utf8')).version
    expect(ENGINE_LABEL).toBe(`simulated by the atlas (sbmlsim-core ${pinned})`)
    const r = await simulate(h, FIT)
    if (!isResult(r)) throw new Error(r.message)
    expect(r.label).toBe('simulated by the atlas (sbmlsim-core 0.106.0)')
    // the output grid: 0 … t_end, GRID_POINTS of it and every measured time
    const times = Array.from(r.times)
    expect(times[0]).toBe(0)
    expect(times.at(-1)).toBe(h.knobs.t_end)
    expect(times.length).toBeGreaterThanOrEqual(GRID_POINTS)
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1])
    for (const t of h.knobs.measured_times) expect(times).toContain(t)
    // and log time's points: early times for log x, before the first measured time (t₁)
    const first = h.knobs.measured_times.find((t) => t > 0)!
    expect(times.filter((t) => t > 0 && t < first).length).toBeGreaterThanOrEqual(Math.floor(LOG_POINTS * Math.log(2) / Math.log1p(h.knobs.t_end! / first)))
    expect(times.length).toBeLessThanOrEqual(GRID_POINTS + LOG_POINTS + h.knobs.measured_times.length)
    expect([...r.series.keys()]).toEqual(h.knobs.species.map((s) => s.sbml_id))
    for (const x of r.series.values()) expect(x.length).toBe(times.length)

    // the parity rule, on the stored rows parity.json compared: |sim - stored| <= factor * (atol + rtol * |stored|)
    const p = h.parity
    const stored = (await atlas.trajectoriesOfRun(RUN)).filter((t) => t.scenario === 'fit' && t.sample_id === 'best' && t.condition === null)
    let compared = 0
    for (const s of p.series) {
      const x = r.series.get(s.sbml_id)!
      const at = (t: number) => x[times.indexOf(t)]
      const fold = /^fold change over t = (.+)$/.exec(s.scale)
      const base = fold ? at(Number(fold[1])) : 1
      for (const row of stored.filter((t) => t.layer === s.layer && t.protein === s.protein && t.psite === s.psite && t.role === s.role)) {
        const want = row.value_pred!
        expect(Math.abs(at(row.time_min) / base - want), `${s.sbml_id} at t = ${row.time_min}`).toBeLessThanOrEqual(p.factor * (p.atol + p.rtol * Math.abs(want)))
        compared++
      }
    }
    expect(compared).toBe(p.n_compared)
    expect(compared).toBeGreaterThan(0)
  })

  it('SimResult.fluxes holds every rx_* column of model.json, on the simulated grid', async () => {
    const r = await simulate(h, FIT)
    if (!isResult(r)) throw new Error(r.message)
    const description = JSON.parse(readFileSync(join(SNAPSHOT, ENGINE, 'model.json'), 'utf8')) as { selections: { id: string }[] }
    const rx = description.selections.map((s) => s.id).filter((id) => id.startsWith('rx_'))
    const fluxes = JSON.parse(readFileSync(join(SNAPSHOT, ENGINE, 'fluxes.json'), 'utf8'))
    // the model's 21 reactions, the columns of the parity simulation's fluxes
    expect(rx).toHaveLength(21)
    expect(rx).toEqual(fluxes.columns.slice(1))
    expect([...r.fluxes!.keys()]).toEqual(rx)
    for (const [id, v] of r.fluxes!) {
      expect(v.length, id).toBe(r.times.length)
      expect(v.every(Number.isFinite), id).toBe(true)
    }
    // every reaction σ pairs, and every one it leaves out, is there
    for (const p of h.knobs.reaction_pairs) expect(r.fluxes!.has(p.forward) && r.fluxes!.has(p.reverse), p.node!).toBe(true)
    for (const id of h.knobs.unpaired) expect(r.fluxes!.has(id), id).toBe(true)
    // the species are as before: the reaction rates are added to them, not put in their place
    expect([...r.series.keys()]).toEqual(h.knobs.species.map((s) => s.sbml_id))
    // they are the reaction rates: at the times of the parity simulation, the fluxes gather stored from it
    // (fitted-fluxes.f64) within the parity rule
    const buf = readFileSync(join(SNAPSHOT, ENGINE, fluxes.file))
    const stored = new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
    const width = fluxes.columns.length
    const times = Array.from(r.times)
    let compared = 0
    for (let row = 0; row < fluxes.rows; row++) {
      const i = times.indexOf(stored[row * width])
      expect(i, `t = ${stored[row * width]}`).toBeGreaterThanOrEqual(0)
      for (let c = 1; c < width; c++) {
        const want = stored[row * width + c]
        const got = r.fluxes!.get(fluxes.columns[c])![i]
        expect(Math.abs(got - want), `${fluxes.columns[c]} at t = ${times[i]}`).toBeLessThanOrEqual(h.parity.factor * (h.parity.atol + h.parity.rtol * Math.abs(want)))
        compared++
      }
    }
    expect(compared).toBe(fluxes.rows * rx.length)
  })

  it('knockout of K10001 zeroes its sites', async () => {
    const fitted = await simulate(h, FIT)
    const ko = await simulate(h, KNOCKOUT)
    if (!isResult(fitted) || !isResult(ko)) throw new Error('a simulation failed')
    const sites = h.knobs.edges.filter((e) => e.kind === 'kinase-site' && e.from === 'K10001').map((e) => `X_${e.to}`)
    expect(sites).toHaveLength(3)
    const end = ko.times.length - 1
    for (const id of sites) {
      const x = ko.series.get(id)!
      const f = fitted.series.get(id)!
      // X(0) is the fitted one (0.15 here): only the inflow is gone, so "0 at every t > 0" would be wrong
      expect(x[0]).toBe(f[0])
      expect(x[0]).toBeGreaterThan(0)
      // no inflow: the site only decays (it never grows by more than the solver's absolute tolerance), to ≈ 0 at
      // t_end; as fitted it does not
      const atol = h.parity.atol
      for (let i = 1; i <= end; i++) expect(x[i], `${id} at t = ${ko.times[i]}`).toBeLessThanOrEqual(x[i - 1] + atol)
      expect(Math.abs(x[end])).toBeLessThanOrEqual(atol)
      expect(f[end]).toBeGreaterThan(0.1)
    }
  })

  it('a second identical scenario is served from cache', async () => {
    const pool = await enginePool()
    const run = vi.spyOn(pool, 'simulatePrepared')
    const prepare = vi.spyOn(pool, 'prepare')
    const inhibit = (): Scenario => ({ experiments: [{ kind: 'inhibit', kinase: 'K10001', fraction: 0.8 }], params: {} })
    const a = await simulate(h, inhibit())
    const b = await simulate(h, inhibit())
    expect(isResult(a)).toBe(true)
    expect(b).toBe(a)
    expect(run).toHaveBeenCalledTimes(1)
    // one prepare per run: opening it again gives the same handle and prepares nothing
    expect(await openModel(RUN, atlas)).toBe(h)
    expect(prepare).not.toHaveBeenCalled()
    run.mockRestore()
    prepare.mockRestore()
  })

  it('a solver failure yields SimFailure and keeps the cache', async () => {
    const fitted = await simulate(h, FIT)
    expect(isResult(fitted)).toBe(true)
    const pool = await enginePool()
    const run = vi.spyOn(pool, 'simulatePrepared')
    const failed = await simulateWith(h, KNOCKOUT, { maximum_num_steps: 5 })
    if (isResult(failed)) throw new Error('5 steps were enough')
    expect(failed.stoppedAt).toBeGreaterThan(0)
    expect(failed.stoppedAt).toBeLessThan(h.knobs.t_end!)
    expect(failed.message).toMatch(/^The solver stopped at t = [0-9.]+ min: .+/)
    // the cache survived: the fitted result is the one already made
    expect(await simulate(h, FIT)).toBe(fitted)
    expect(run).toHaveBeenCalledTimes(1)
    // a failure is not cached: the same request runs again
    expect(isResult(await simulateWith(h, KNOCKOUT, { maximum_num_steps: 5 }))).toBe(false)
    expect(run).toHaveBeenCalledTimes(2)
    run.mockRestore()
  })

  it('a newer simulation aborts the older one, and so does the caller’s signal', async () => {
    const p = h.knobs.parameters.find((x) => x.sbml_id === 'A_P10001')!
    const at = (v: number): Scenario => ({ experiments: [], params: { [p.sbml_id!]: v } })
    const older = simulate(h, at(0.11))
    const newer = simulate(h, at(0.12))
    await expect(older).rejects.toMatchObject({ name: 'AbortError' })
    expect(isResult(await newer)).toBe(true)
    const caller = new AbortController()
    const mine = simulate(h, at(0.13), caller.signal)
    caller.abort()
    await expect(mine).rejects.toMatchObject({ name: 'AbortError' })
    expect(isResult(await simulate(h, at(0.13)))).toBe(true)
  })

  it("a parity failure yields Unavailable{reason:'parity'}", async () => {
    const reason = '3 of 69 points differ from the stored trajectories by more than 100 * (atol + rtol * |stored|); the largest difference is 0.012 (phospho P10001 S_5 at t = 30)'
    // a perturbed parity.json, with model.wasm and model.json still listed: an unverified model is never run
    const perturbed = await stub({ json: { [`${ENGINE}/parity.json`]: (p: Parity) => ({ ...p, reproduces: false, n_failed: 3, reason }) } })
    const u = await openModel(RUN, perturbed)
    expect(u).toEqual({ reason: 'parity', detail: expect.stringContaining(reason) })
    expect((u as Unavailable).detail).toMatch(/^[A-Z].*\.$/)
  })

  it('a run that cannot run is Unavailable, with the reason in words', async () => {
    const parity = (reason: string, reproduces = false) => ({ [`${ENGINE}/parity.json`]: (p: Parity) => ({ ...p, reproduces, reason }) })
    const cases: [string, Promise<Atlas>, Unavailable['reason'], string][] = [
      ['no engine in runs.json', stub({ json: { 'runs/runs.json': (r: { runs: RunEntry[] }) => ({ ...r, runs: r.runs.map((x) => (x.run_id === RUN ? { ...x, engine: null } : x)) }) } }), 'no-model', RUN],
      ['knobs.json not listed', stub({ unlist: [`${ENGINE}/knobs.json`] }), 'no-model', 'knobs.json'],
      ['parity failure without model files', stub({ json: parity('no stored trajectory point of the fitted scenario could be compared'), unlist: [`${ENGINE}/model.wasm`, `${ENGINE}/model.json`] }), 'parity', 'no stored trajectory point'],
      ['no stored trajectories', stub({ json: parity("the bundle has no tables/trajectories.parquet, so nothing could be compared") }), 'parity', 'trajectories.parquet'],
      ['sbmlsim-core failed', stub({ json: parity('sbmlsim-core could not compile or simulate the lifted model: sbmlsim-core 0.106.0 cannot compile lifted.xml: x') }), 'compile', 'could not compile'],
      ['no Node.js', stub({ json: parity('Node.js was not found, and the gather compiles each run\'s model with sbmlsim-core in Node (docs/atlas/building.md)') }), 'compile', 'Node.js was not found'],
      ['not lifted', stub({ json: parity("the atlas could not lift the run's SBML: no listOfParameters") }), 'compile', 'could not lift'],
      ['reproduces, but model.wasm not listed', stub({ unlist: [`${ENGINE}/model.wasm`] }), 'no-model', 'model.wasm'],
    ]
    for (const [what, snapshot, reason, says] of cases) {
      const u = await openModel(RUN, await snapshot)
      expect(u, what).toEqual({ reason, detail: expect.stringContaining(says) })
      expect((u as Unavailable).detail, what).toMatch(/^[A-Z].*\.$/)
    }

    const validate = vi.spyOn(WebAssembly, 'validate').mockReturnValue(false)
    detectAgain() // the site's one SIMD detection (platform/caps.ts), made again for a browser without SIMD
    try {
      expect(await openModel(RUN, atlas)).toEqual({ reason: 'no-simd', detail: expect.stringMatching(/^This browser .*SIMD.*\.$/) })
    } finally {
      validate.mockRestore()
      detectAgain()
    }

    // a refused file is not a reason the model is unavailable: the snapshot's refusal is the answer
    const tampered = await load(folderFetcher(SNAPSHOT, { [`${ENGINE}/parity.json`]: (b) => b.map((x, i) => (i === 3 ? x ^ 1 : x)) }))
    await expect(openModel(RUN, tampered)).rejects.toBeInstanceOf(IntegrityError)
  })

  // last: it closes the handle the tests above share
  it('at most 8 runs stay prepared: the least recently used is closed, and opens again', async () => {
    const others: ModelHandle[] = []
    for (const a of await Promise.all(Array.from({ length: 8 }, () => load()))) others.push((await openModel(RUN, a)) as ModelHandle)
    await expect(simulate(h, FIT)).rejects.toThrow(/was closed/)
    const again = await openModel(RUN, atlas)
    expect(again).not.toBe(h)
    expect(isResult(await simulate(again as ModelHandle, FIT))).toBe(true)
    // opening it again closed the least recently used of the others
    await expect(simulate(others[0], FIT)).rejects.toThrow(/was closed/)
    expect(isResult(await simulate(others[7], FIT))).toBe(true)
  })

  // F5's deferred minor: a run closed while it simulates was rejected as an AbortError, which the Model page takes for
  // its own abort and drops, so "Your change is being simulated…" stayed. It is the closed model's error now, which the
  // page's simulateHeld answers by opening the model again.
  it('a run closed while it simulates rejects as closed, not as an abort', async () => {
    const mine = (await openModel(RUN, await load())) as ModelHandle
    const pool = await enginePool()
    // a simulation that runs until it is aborted
    const run = vi.spyOn(pool, 'simulatePrepared').mockImplementation((_plan, _values, opts) => new Promise((_, reject) => opts?.signal?.addEventListener('abort', () => reject(opts.signal!.reason), { once: true })))
    try {
      const p = mine.knobs.parameters.find((x) => x.sbml_id === 'A_P10001')!
      const pending = simulate(mine, { experiments: [], params: { [p.sbml_id!]: 0.17 } }).then(() => null, (e: unknown) => e)
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
      for (const a of await Promise.all(Array.from({ length: 8 }, () => load()))) await openModel(RUN, a)
      const e = (await pending) as Error
      expect(e).toBeInstanceOf(Error)
      expect(e.name).not.toBe('AbortError')
      expect(e.message).toMatch(/^The model of run run-open-1 was closed \(8 other runs were opened since\): open it again\.$/)
    } finally {
      run.mockRestore()
    }
  })
})
