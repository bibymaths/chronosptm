// Zen mode's force layout in the browser (src/lib/zen/force.ts, atlas-core's force_layout): the same bits in every
// module and instruction set, deterministic for the same seed; and the patched livegraph viewer (CHANGES.md) hands its
// seeded layout to opts.layoutKernel and starts its next layout where the kernel's positions put the nodes. Every graph
// is seeded and INVENTED.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { AtlasCore, KernelError, type Isa } from '../../src/lib/wasm/atlas-core'
import { forceLayout, forceLayoutWith, type ForceInput, type Positions } from '../../src/lib/zen/force'
import type { LayoutInput, Options } from '../../src/vendor/livegraph/livegraph'
import { domStub as stub, folderFetcher } from './helpers'

const manifestPath = 'public/wasm/manifest.json'
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { modules: {} }
const mod = (isa: Isa) => manifest.modules[`atlas/atlas-core-${isa}.wasm`]
const ISAS: Isa[] = ['scalar', 'simd128', 'relaxed']
const have = ISAS.every((i) => mod(i) && !mod(i).missing)

// H2 passes forceLayout to the viewer as it is: the types must agree
const asKernel: NonNullable<Options['layoutKernel']> = forceLayout
void asKernel

async function core(isa: Isa) {
  const m = mod(isa)
  const b = new Uint8Array(readFileSync(`public/${m.path}`))
  expect(createHash('sha256').update(b).digest('hex')).toBe(m.sha256)
  return AtlasCore.create(b, isa)
}

/** livegraph's random numbers (viewer.js: Park–Miller from a seed) */
function parkMiller(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

/** livegraph's anchors on a golden-angle sphere (viewer.js relayout), x, y, z per group */
function anchorsOf(groups: number, n: number): number[] {
  const R = groups === 1 ? 0 : 130 + groups * 18 + Math.sqrt(n) * 9
  return Array.from({ length: groups }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / groups
    const r = Math.sqrt(1 - y * y)
    const t = i * 2.39996 + 0.6
    return [Math.cos(t) * r * R, y * R * 0.82, Math.sin(t) * r * R]
  }).flat()
}

/** An INVENTED graph of n nodes in `groups` groups, seeded as the viewer seeds it (the group's anchor ± 90), with hubs,
 *  plain nodes and (with movers) movers, and about 1.5 links per node. */
function graph(seed: number, n: number, groups: number, movers: boolean, iters: number): LayoutInput {
  const rnd = parkMiller(seed)
  const below = (k: number) => Math.floor(rnd() * k)
  const anchors = anchorsOf(groups, n)
  const group = Uint32Array.from({ length: n }, (_, i) => (seed % 2 ? Math.floor((i * groups) / n) : below(groups)))
  const role = Uint32Array.from({ length: n }, () => {
    const w = below(10)
    return w === 0 ? 2 : movers && w <= 4 ? 1 : 0
  })
  const r = Float64Array.from(role, (ro) => (ro === 2 ? 7 : ro === 1 ? 2 : 4))
  const jitter = (k: number) => Float64Array.from(group, (g) => anchors[3 * g + k] + (rnd() - 0.5) * 180)
  const [x, y, z] = [jitter(0), jitter(1), jitter(2)]
  const links: number[] = []
  for (let l = 0; l < Math.floor((n * 3) / 2); l++) {
    const [a, b] = [below(n), below(n)]
    if (a !== b) links.push(a, b)
  }
  const spread = Math.min(2.4, Math.max(1, Math.sqrt(400 / Math.max(n, 1))))
  return { x, y, z, r, role, group, anchors: Float64Array.from(anchors), links: Uint32Array.from(links), spread, alpha: 1, iters }
}

const bitsOf = (p: Positions) => [p.x, p.y, p.z].map((a) => Array.from(new BigUint64Array(a.slice().buffer)))

describe.skipIf(!have)('the force layout of Zen mode in the browser (atlas-core force_layout)', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', folderFetcher('public'))
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('wasm variants agree bit for bit', async () => {
    const cores = await Promise.all(ISAS.map(core))
    const cases: [number, number, number, boolean, number][] = [
      [1, 1, 1, false, 3],
      [2, 2, 1, true, 5],
      [3, 5, 2, true, 7],
      [4, 9, 3, false, 4],
      [5, 37, 4, true, 6],
      [6, 64, 5, false, 3],
      [7, 130, 5, true, 3],
      [8, 1500, 5, true, 1],
    ]
    for (const [seed, n, groups, movers, iters] of cases) {
      const input = graph(seed, n, groups, movers, iters)
      const runs: [string, bigint[][]][] = []
      ISAS.forEach((isa, k) => {
        const c = cores[k]
        for (const code of isa === 'relaxed' ? [4, 3, 0] : isa === 'simd128' ? [3, 0] : [0]) {
          c.setIsa(code)
          runs.push([`${isa}/${code}`, bitsOf(forceLayoutWith(c, input))])
        }
      })
      for (const [name, got] of runs.slice(1)) expect(got, `${name}, ${n} nodes`).toEqual(runs[0][1])
      // the layout moved the nodes
      expect(runs[0][1][0]).not.toEqual(bitsOf({ x: Float64Array.from(input.x), y: new Float64Array(n), z: new Float64Array(n) })[0])
    }
  })

  it('wasm variants agree bit for bit with nodes on cell boundaries and far out', async () => {
    const cores = await Promise.all(ISAS.map(core))
    const input = graph(9, 300, 5, true, 4)
    const step = (v: number, d: bigint) => new Float64Array(new BigUint64Array([new BigUint64Array(new Float64Array([v]).buffer)[0] + d]).buffer)[0]
    // every fifth coordinate on a multiple of 320 (the grid's cells), or a float step above or below one
    for (const a of [input.x, input.y, input.z] as Float64Array[]) {
      for (let i = 0; i < a.length; i += 5) {
        const v = Math.round(a[i] / 320) * 320 + 0
        a[i] = i % 3 === 0 ? v : i % 3 === 1 ? step(v, 1n) : v === 0 ? -5e-324 : step(v, -1n)
      }
    }
    // two clusters far out, each of two nodes 100 apart: at 1e9, and at 2^60 where floats are 256 apart; no spring
    // touches them
    const far: [number, number, number][] = [[1e9, 0, 1], [2 ** 60, 2, 3]]
    const links = [...input.links]
    input.links = Uint32Array.from(links.flatMap((_, l) => (l % 2 || links[l] < 4 || links[l + 1] < 4 ? [] : [links[l], links[l + 1]])))
    for (const [at, i, j] of far) {
      for (const a of [input.x, input.y, input.z] as Float64Array[]) {
        a[i] = at
        a[j] = at
      }
      ;(input.x as Float64Array)[j] = at + 100
    }
    const runs: [string, bigint[][]][] = []
    ISAS.forEach((isa, k) => {
      const c = cores[k]
      for (const code of isa === 'relaxed' ? [4, 3, 0] : isa === 'simd128' ? [3, 0] : [0]) {
        c.setIsa(code)
        runs.push([`${isa}/${code}`, bitsOf(forceLayoutWith(c, input))])
      }
    })
    for (const [name, got] of runs.slice(1)) expect(got, name).toEqual(runs[0][1])
    const out = forceLayoutWith(cores[0], input)
    expect([...out.x, ...out.y, ...out.z].every(Number.isFinite)).toBe(true)
    // the grid sees the pair at 1e9: with its partner beyond the cut-off instead, node 0 ends elsewhere, further on
    // the partner's side (at 2^60 a push is less than a float step)
    const alone = forceLayoutWith(cores[0], { ...input, x: Float64Array.from(input.x, (v, i) => (i === 1 ? v + 5000 : v)) })
    expect(out.x[0]).toBeLessThan(alone.x[0])
  })

  it('deterministic for the same seed', async () => {
    const page = await forceLayout(graph(11, 300, 5, true, 40))
    const again = await forceLayout(graph(11, 300, 5, true, 40))
    const scalar = await core('scalar')
    expect(bitsOf(again)).toEqual(bitsOf(page))
    expect(bitsOf(forceLayoutWith(scalar, graph(11, 300, 5, true, 40)))).toEqual(bitsOf(page))
    expect(bitsOf(await forceLayout(graph(13, 300, 5, true, 40)))).not.toEqual(bitsOf(page))
  })

  it('runs on the page’s one atlas-core instance, checked against the scalar kernels; groups end near their anchors', async () => {
    const { atlasCore, selfCheck } = await import('../../src/lib/wasm/atlas-core')
    const loaded = await atlasCore()
    expect(selfCheck(loaded.core, loaded.isaCode)).toBe(true)
    // nodes seeded around the anchor of the next group come home: the viewer's 220 iterations for 300 nodes
    const input = graph(5, 300, 6, true, 220)
    const g = input.group
    const anchor = (k: number, i: number) => input.anchors[3 * k + i]
    const moved = (a: ArrayLike<number>, c: number) => Float64Array.from(g, (k, i) => a[i] - anchor(k, c) + anchor((k + 1) % 6, c))
    const seeded = { ...input, x: moved(input.x, 0), y: moved(input.y, 1), z: moved(input.z, 2) }
    const p = await forceLayout(seeded)
    const dist = (i: number, k: number) => Math.hypot(p.x[i] - anchor(k, 0), p.y[i] - anchor(k, 1), p.z[i] - anchor(k, 2))
    let own = 0
    let others = 0
    for (let i = 0; i < g.length; i++)
      for (let k = 0; k < 6; k++) {
        if (k === g[i]) own += dist(i, k) / g.length
        else others += dist(i, k) / (5 * g.length)
      }
    expect(own).toBeLessThan(0.5 * others)
  })

  it('refuses inputs that do not agree, and an index out of range', async () => {
    const input = graph(3, 20, 3, true, 5)
    await expect(forceLayout({ ...input, y: input.y.subarray(1) })).rejects.toThrow(/20 nodes/)
    await expect(forceLayout({ ...input, anchors: input.anchors.subarray(1) })).rejects.toThrow(/anchors/)
    await expect(forceLayout({ ...input, links: input.links.subarray(1) })).rejects.toThrow(/links/)
    await expect(forceLayout({ ...input, group: Uint32Array.from(input.group, () => 3) })).rejects.toThrow(KernelError)
    await expect(forceLayout({ ...input, role: Uint32Array.from(input.role, () => 3) })).rejects.toThrow(/returned 13/)
    const empty: ForceInput = { ...input, x: [], y: [], z: [], r: [], role: [], group: [], links: [] }
    expect((await forceLayout(empty)).x.length).toBe(0)
  })
})

describe('the patched viewer lays out through opts.layoutKernel', () => {
  class Observer {
    observe() {}
    disconnect() {}
  }
  beforeAll(() => {
    vi.stubGlobal('window', globalThis)
    // the viewer listens on its global object (window) too
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('devicePixelRatio', 1)
    vi.stubGlobal('document', stub())
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('getComputedStyle', () => stub())
    vi.stubGlobal('ResizeObserver', Observer)
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  const nodes = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: `n${from + i}`, group: `g${(from + i) % 3}`, kind: (from + i) % 4 === 0 ? 'hub' : (from + i) % 4 === 1 ? 'mover' : 'plain' }))
  const graph0 = {
    groups: [{ id: 'g0' }, { id: 'g1' }, { id: 'g2' }],
    kinds: { hub: { role: 'hub' as const }, mover: { role: 'mover' as const }, plain: {} },
    nodes: nodes(0, 12),
    links: [{ source: 'n0', target: 'n1' }, { source: 'n0', target: 'n4' }, { source: 'n2', target: 'n5' }],
  }
  const flush = () => new Promise((r) => setTimeout(r, 0))
  /** a kernel that records what it is given and answers with the viewer's seeded positions moved by +1000 in x */
  function moving() {
    const seen: LayoutInput[] = []
    const kernel = async (input: LayoutInput) => {
      seen.push(input)
      return { x: Float64Array.from(input.x, (v, i) => 1000 + v + 10 * i), y: Float64Array.from(input.y), z: Float64Array.from(input.z) }
    }
    return { seen, kernel }
  }

  it('gives the kernel the seeded layout, and the next layout starts where the kernel put the nodes', async () => {
    const { loadLiveGraph } = await import('../../src/lib/zen/load.ts')
    const api = await loadLiveGraph()
    const { seen, kernel } = moving()
    const view = api.mount(stub(), graph0, { layoutKernel: kernel })
    await flush()
    expect(seen.length).toBe(1)
    const a = seen[0]
    expect(a.x.length).toBe(12)
    expect([...a.role]).toEqual(graph0.nodes.map((_, i) => (i % 4 === 0 ? 2 : i % 4 === 1 ? 1 : 0)))
    expect([...a.group]).toEqual(graph0.nodes.map((_, i) => i % 3))
    expect([...a.links]).toEqual([0, 1, 0, 4, 2, 5])
    expect(a.anchors.length).toBe(9)
    expect([a.alpha, a.iters, a.spread]).toEqual([1, 220, Math.min(2.4, Math.sqrt(400 / 12))])
    // seeded around each group's anchor, ± 90
    for (let i = 0; i < 12; i++) expect(Math.abs(a.x[i] - a.anchors[3 * a.group[i]])).toBeLessThanOrEqual(90)
    // a warm layout (the graph grows) starts the old nodes where the kernel put them, less the centring
    view.update({ add: { nodes: nodes(12, 2) } })
    await flush()
    expect(seen.length).toBe(2)
    const b = seen[1]
    expect([b.x.length, b.alpha, b.iters]).toEqual([14, 0.6, 70])
    for (let i = 1; i < 12; i++) expect(b.x[i] - b.x[0]).toBeCloseTo(a.x[i] + 10 * i - a.x[0], 9)
    view.destroy()
  })

  it('drops a result that comes after the graph changed again', async () => {
    const api = (globalThis as any).LiveGraph
    const seen: LayoutInput[] = []
    const answers: ((p: { x: Float64Array; y: Float64Array; z: Float64Array }) => void)[] = []
    const kernel = (input: LayoutInput) =>
      new Promise<{ x: Float64Array; y: Float64Array; z: Float64Array }>((resolve) => {
        seen.push(input)
        answers.push(resolve)
      })
    const view = api.mount(stub(), graph0, { layoutKernel: kernel })
    await flush()
    view.update({ add: { nodes: nodes(12, 1) } })
    await flush()
    expect(seen.length).toBe(2)
    // the first answer is late: it must not move anything
    answers[0]({ x: new Float64Array(12).fill(NaN), y: new Float64Array(12).fill(NaN), z: new Float64Array(12).fill(NaN) })
    answers[1]({ x: Float64Array.from(seen[1].x, (v) => v + 5), y: Float64Array.from(seen[1].y), z: Float64Array.from(seen[1].z) })
    await flush()
    view.update({ add: { nodes: nodes(13, 1) } })
    await flush()
    expect(seen.length).toBe(3)
    expect([...seen[2].x].every(Number.isFinite)).toBe(true)
    // a warm result moves where the nodes are going, not where they are: the old nodes start where they started
    expect([...seen[2].x.subarray(0, 12)]).toEqual([...seen[1].x.subarray(0, 12)])
    view.destroy()
  })

  it('without a kernel, or after it failed, lays out by itself', async () => {
    const api = (globalThis as any).LiveGraph
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let calls = 0
    const failing = async () => {
      calls++
      throw new Error('no kernel here')
    }
    const view = api.mount(stub(), graph0, { layoutKernel: failing })
    await flush()
    expect(calls).toBe(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('layout kernel failed'), expect.any(Error))
    view.update({ add: { nodes: nodes(12, 2) } })
    await flush()
    expect(calls).toBe(1)
    expect(view.state().nodes).toBe(14)
    view.destroy()
    const plain = api.mount(stub(), graph0, {})
    expect(plain.state().nodes).toBe(12)
    plain.destroy()
    warn.mockRestore()
  })

  it('takes a kernel’s answer with a position too few for a failure, and lays out by itself', async () => {
    const api = (globalThis as any).LiveGraph
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let calls = 0
    const short = async (input: LayoutInput) => {
      calls++
      return { x: Float64Array.from(input.x), y: Float64Array.from(input.y), z: Float64Array.from(input.z).subarray(1) }
    }
    const view = api.mount(stub(), graph0, { layoutKernel: short })
    await flush()
    expect(calls).toBe(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('layout kernel failed'), expect.objectContaining({ message: expect.stringMatching(/one for each node/) }))
    view.update({ add: { nodes: nodes(12, 1) } })
    await flush()
    expect(calls).toBe(1)
    view.destroy()
    warn.mockRestore()
  })
})
