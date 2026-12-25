// chronosptm atlas: adapted from ptmcurve v0.6.0 (fbd3979c074ffd6564ba7d063a6e5496ba0c0e5e), src/plot/viewer.js
// (length-scale control); BSD-3-Clause, © 2025 Abhinav Mishra. See COPIED.md.
// Changed: a typed module over ptmcurve-wasm's C ABI (`posterior`, `alloc`, `dealloc` of f64) instead of the figure
// page's inline script; the module comes from public/wasm (checked against wasm/manifest.json), not from base64 in
// the page; kernel names map to their index in ptmcurve's KernelKind::ALL; the profile slice is the viewer's.
//
// The values it returns are ptmcurve's own posterior (derived (ptmcurve)), recomputed in the browser at the length
// scale the visitor chooses, the other hyperparameters held at their fitted values.
import type { PosteriorSeries } from '../data/types'

/** ptmcurve v0.6.0 KernelKind::ALL, in order (src/kernel.rs). */
export const KERNELS = ['matern52', 'matern32', 'matern72', 'se'] as const

export function kernelIndex(k: number | string | null | undefined): number | null {
  if (typeof k === 'number' && Number.isInteger(k) && k >= 0 && k < KERNELS.length) return k
  if (typeof k === 'string') {
    const i = (KERNELS as readonly string[]).indexOf(k)
    return i >= 0 ? i : null
  }
  return null
}

interface Exports {
  memory: WebAssembly.Memory
  alloc(n: number): number
  dealloc(p: number, n: number): void
  posterior(n: number, u: number, y: number, v: number, b: number, e: number, h: number, kernel: number, meanConstant: number, warpOffset: number, m: number, t: number, outMean: number, outSd: number): number
}

export interface PosteriorPoint {
  t: number
  mean: number
  sd: number
}

export class Ptmcurve {
  private constructor(private W: Exports) {}

  static async create(bytes: Uint8Array): Promise<Ptmcurve> {
    const mod = await WebAssembly.compile(bytes as BufferSource)
    // argmin links wasm-bindgen/web-time; the posterior never calls them (ptmcurve's viewer.js)
    const imports: Record<string, Record<string, () => never>> = {}
    for (const i of WebAssembly.Module.imports(mod))
      (imports[i.module] ??= {})[i.name] = () => {
        throw new Error('ptmcurve-wasm: unexpected call to ' + i.name)
      }
    const inst = await WebAssembly.instantiate(mod, imports)
    return new Ptmcurve(inst.exports as unknown as Exports)
  }

  private put(a: ArrayLike<number>): [number, number] {
    const p = this.W.alloc(a.length)
    new Float64Array(this.W.memory.buffer, p, a.length).set(a)
    return [p, a.length]
  }

  /**
   * ptmcurve's posterior mean and sd at times t (original units: the module applies the warp), for one series
   * (u: warped observation times, y, v, b, e as ptmcurve wrote them) and hyperparameters h = [ℓ, signal, noise,
   * bio, tech]. null when the module returns an error code.
   */
  posterior(s: PosteriorSeries, h: number[], kernel: number, meanConstant: boolean, warpOffset: number, t: number[]): PosteriorPoint[] | null {
    const W = this.W
    const bufs = [this.put(s.u), this.put(s.y), this.put(s.v), this.put(s.b), this.put(s.e), this.put(h), this.put(t), this.put(t), this.put(t)]
    const rc = W.posterior(s.u.length, bufs[0][0], bufs[1][0], bufs[2][0], bufs[3][0], bufs[4][0], bufs[5][0], kernel, meanConstant ? 1 : 0, warpOffset, t.length, bufs[6][0], bufs[7][0], bufs[8][0])
    const m = Array.from(new Float64Array(W.memory.buffer, bufs[7][0], t.length))
    const sd = Array.from(new Float64Array(W.memory.buffer, bufs[8][0], t.length))
    for (const b of bufs) W.dealloc(b[0], b[1])
    return rc === 0 ? t.map((tt, i) => ({ t: tt, mean: m[i], sd: sd[i] })) : null
  }
}

/** Δ log posterior at ℓ, linear in log ℓ between the profile's grid points (ptmcurve's viewer.js `slice`). */
export function profileAt(profile: [number[], number[]], l: number): number {
  const [L, dl] = profile
  const x = Math.log(l)
  for (let i = 1; i < L.length; i++)
    if (x <= Math.log(L[i])) {
      const w = (x - Math.log(L[i - 1])) / (Math.log(L[i]) - Math.log(L[i - 1]))
      return dl[i - 1] + w * (dl[i] - dl[i - 1])
    }
  return dl[dl.length - 1]
}

/**
 * The slider's range in log ℓ: the profile grid's ends (as ptmcurve's viewer does), or, for a source ptmcurve wrote
 * no profile for, the fitted ℓ ÷ 32 to × 32 (a display choice of the atlas, said beside the slider).
 */
export function ellRange(profile: [number[], number[]] | [] | null | undefined, fitted: number): { lo: number; hi: number; fromProfile: boolean } {
  if (profile && profile.length === 2 && profile[0].length >= 2) return { lo: Math.log(profile[0][0]), hi: Math.log(profile[0][profile[0].length - 1]), fromProfile: true }
  return { lo: Math.log(fitted / 32), hi: Math.log(fitted * 32), fromProfile: false }
}
