// The distance to the measured data in the browser: atlas-core's rss_batch (crates/atlas-core/src/rss.rs,
// WASM_ABI.md), on the same instance of the module as the similarity search and the change points (atlas-core.ts).
// COMPUTED BY THE ATLAS. Which points are paired, and why one is left out, are the compute/residuals.ts rules; this is
// only the sum: Σ (measured − simulated)² per series in a fixed order (four accumulators by point index mod 4, then
// (a0 + a1) + (a2 + a3), then the tail), the same bits on every instruction set.
import { atlasCore, type AtlasCore } from './atlas-core'

export interface Rss {
  /** per series, Σ (measured − simulated)² over the points where neither side is NaN (0 when there is none) */
  rss: Float64Array
  /** per series, how many points were summed */
  n: Uint32Array
}

/** rssBatch on a given instance of atlas-core. */
export function rssWith(core: AtlasCore, measured: Float64Array, simulated: Float64Array, nSeries: number, nPoints: number): Rss {
  return core.rssBatch(measured, simulated, nSeries, nPoints)
}

/**
 * The residual sum of squares of nSeries series of nPoints values each, measured against simulated (both row-major;
 * a shorter series padded with NaN), on the page's atlas-core. A NaN on either side is missing: left out and not
 * counted.
 */
export async function rssBatch(measured: Float64Array, simulated: Float64Array, nSeries: number, nPoints: number): Promise<Rss> {
  if (nSeries === 0 && measured.length === 0 && simulated.length === 0) return { rss: new Float64Array(0), n: new Uint32Array(0) }
  return rssWith((await atlasCore()).core, measured, simulated, nSeries, nPoints)
}
