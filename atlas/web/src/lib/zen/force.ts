// Zen mode's force layout: atlas-core's force_layout (crates/atlas-core/src/force.rs, WASM_ABI.md), the iterations
// of the livegraph viewer's relayout, on the same instance of the module as the other kernels (atlas-core.ts). The
// viewer seeds the positions, hands them here through opts.layoutKernel (vendor/livegraph/CHANGES.md) and draws what
// comes back. The same bits on every instruction set, so the same seed gives the same layout on every engine.
import { atlasCore, type AtlasCore, type ForceInput, type Positions } from '../wasm/atlas-core'

export type { ForceInput, Positions }

/** forceLayout on a given instance of atlas-core. */
export function forceLayoutWith(core: AtlasCore, input: ForceInput): Positions {
  return core.forceLayout(input)
}

/** The layout of input.iters iterations from the seeded positions, on the page's atlas-core; the viewer's
 *  opts.layoutKernel. Rejects when the module cannot load or the input does not agree (the viewer then lays out by
 *  itself). */
export async function forceLayout(input: ForceInput): Promise<Positions> {
  return forceLayoutWith((await atlasCore()).core, input)
}
