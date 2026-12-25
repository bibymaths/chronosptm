// The ptmcurve posterior the Source page runs (public/wasm/ptmcurve/ptmcurve-{scalar,simd128}.wasm, built by
// scripts/build-ptmcurve-wasm.sh from ptmcurve v0.6.0) against the module ptmcurve committed at that tag
// (src/plot/posterior.wasm, extracted to wasm-ref/): |a − b| ≤ 1e-12·max(1, |b|) on the demo snapshot's series and on
// seeded random INVENTED series. At the fitted ℓ it also reproduces the stored curves (derived/curves.parquet).
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Ptmcurve, kernelIndex } from '../../src/lib/posterior/ptmcurve'
import { Snapshot } from '../../src/lib/data/snapshot'
import { Atlas } from '../../src/lib/data/atlas'
import type { PosteriorSeries } from '../../src/lib/data/types'
import { SNAPSHOT, folderFetcher, haveSnapshot } from './helpers'

const manifest = existsSync('public/wasm/manifest.json') ? JSON.parse(readFileSync('public/wasm/manifest.json', 'utf8')) : { modules: {} }
const COMMITTED = 'wasm-ref/ptmcurve-committed.wasm'
const COMMITTED_SHA = 'ef74d408adf82f339162e7e0289b701de50831e9b0660f2ae0674a84741faf61'
const have = existsSync(COMMITTED) && ['scalar', 'simd128'].every((v) => manifest.modules[`ptmcurve/ptmcurve-${v}.wasm`]?.path)
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b))

/** mulberry32: a seeded generator for the invented series */
function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe.skipIf(!have)('ptmcurve posterior: scalar and simd128 = committed module', () => {
  const load = async (p: string, sha?: string) => {
    const b = new Uint8Array(readFileSync(p))
    if (sha) expect(createHash('sha256').update(b).digest('hex')).toBe(sha)
    return Ptmcurve.create(b)
  }
  const mods = async () => ({
    ref: await load(COMMITTED, COMMITTED_SHA),
    scalar: await load('public/' + manifest.modules['ptmcurve/ptmcurve-scalar.wasm'].path, manifest.modules['ptmcurve/ptmcurve-scalar.wasm'].sha256),
    simd: await load('public/' + manifest.modules['ptmcurve/ptmcurve-simd128.wasm'].path, manifest.modules['ptmcurve/ptmcurve-simd128.wasm'].sha256),
  })
  const compare = (ref: Ptmcurve, others: Ptmcurve[], s: PosteriorSeries, h: number[], k: number, mc: boolean, w: number, t: number[]) => {
    const want = ref.posterior(s, h, k, mc, w, t)
    expect(want).not.toBeNull()
    for (const o of others) {
      const got = o.posterior(s, h, k, mc, w, t)!
      for (let i = 0; i < t.length; i++) {
        expect(close(got[i].mean, want![i].mean), `mean ${i}`).toBe(true)
        expect(close(got[i].sd, want![i].sd), `sd ${i}`).toBe(true)
      }
    }
    return want!
  }

  it.skipIf(!haveSnapshot)('demo series, at the fitted ℓ and across the profile; fitted ℓ reproduces curves.parquet', async () => {
    const { ref, scalar, simd } = await mods()
    const atlas = new Atlas(await Snapshot.load({ base: './data/', fetcher: folderFetcher(SNAPSHOT), cache: null }))
    const { sources } = await atlas.derivedSources()
    let n = 0
    for (const src of sources) {
      const P = src.posterior
      if (!P || !P.hyper) continue
      const k = kernelIndex(P.kernel)!
      expect(k).not.toBeNull()
      const stored = await atlas.curvesOfSource(src.key)
      for (const [key, s] of Object.entries(P.series)) {
        const t = P.curves[key]
        const ells = [P.hyper[0], P.hyper[0] / 5, P.hyper[0] * 7]
        for (const l of ells) {
          const out = compare(ref, [scalar, simd], s, [l, ...P.hyper.slice(1)], k, !!P.mean_constant, P.warp_offset ?? 0, t)
          n++
          if (l === P.hyper[0]) {
            // the stored curve of this series, at the same times
            const [entity, cond] = key.split('|')
            const rows = stored.filter((r) => r.entity_id === entity && (r.condition ?? '') === (cond === 'null' ? '' : cond))
            if (rows.length === t.length && src.origin === 'bundle') {
              for (let i = 0; i < t.length; i++) {
                if (rows[i].mean !== null) expect(Math.abs(out[i].mean - rows[i].mean!)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(rows[i].mean!)))
              }
            }
          }
        }
      }
    }
    expect(n).toBeGreaterThan(0)
  })

  it('seeded random invented series, every kernel, with and without warp and mean', async () => {
    const { ref, scalar, simd } = await mods()
    const r = rng(20261225)
    let compared = 0
    for (let c = 0; c < 200; c++) {
      const n = 3 + Math.floor(r() * 12)
      const times = Array.from({ length: n }, (_, i) => i * (1 + r() * 20)).sort((a, b) => a - b)
      const offset = r() < 0.5 ? 0 : 0.5 + r() * 10
      const u = times.map((t) => (offset > 0 ? Math.log(1 + t / offset) : t))
      const s: PosteriorSeries = { u, y: u.map(() => r() * 4 - 2), v: u.map(() => 0.01 + r() * 0.2), b: u.map(() => Math.floor(r() * 3)), e: u.map(() => r() * 0.05) }
      const h = [0.1 + r() * 5, 0.1 + r() * 3, 0.001 + r() * 0.3, r() * 0.2, r() * 0.1]
      const t = Array.from({ length: 25 }, (_, i) => (times[n - 1] * i) / 24)
      const k = c % 4
      const want = ref.posterior(s, h, k, c % 3 === 0, offset, t)
      if (!want) continue
      compare(ref, [scalar, simd], s, h, k, c % 3 === 0, offset, t)
      compared++
    }
    expect(compared).toBeGreaterThanOrEqual(150)
  })
})
