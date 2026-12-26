// What the page says it does without WebAssembly SIMD (src/lib/platform/caps.ts): every kernel of atlas-core that drops
// to its scalar build, and that no model runs, in the engine's own words (engine.ts openModel).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { capabilities, detectAgain } from '../../src/lib/platform/caps'
import { openModel } from '../../src/lib/engine/engine'
import type { Unavailable } from '../../src/lib/engine/types'

afterEach(() => {
  vi.restoreAllMocks()
  detectAgain()
})

describe('a browser without WebAssembly SIMD', () => {
  it('is told every kernel that drops to its scalar build, and that no model runs, as the engine says', async () => {
    vi.spyOn(WebAssembly, 'validate').mockReturnValue(false)
    detectAgain()
    const c = await capabilities()
    expect(c.simd).toBe(false)
    const line = c.missing.find((m) => m.what === 'WebAssembly SIMD')!
    expect(line.slower).toBe(
      'The atlas-core kernels run their scalar build (the same numbers, slower): the similarity search, the change points, the distance to the measured data, Zen mode’s layout and σ. ' +
        'No model runs here: its engine, sbmlsim-core, needs WebAssembly fixed-width SIMD (Chrome 91, Firefox 89, Safari 16.4 or newer), so the Explorer draws each run’s stored trajectories as fitted, with no knobs to change.',
    )
    // the engine's reason, word for word where the two say the same
    const u = (await openModel('invented-run', null)) as Unavailable
    expect(u.reason).toBe('no-simd')
    const needs = /needs WebAssembly fixed-width SIMD \([^)]*\)/.exec(u.detail)![0]
    expect(line.slower).toContain(needs)
  })

  it('with SIMD, nothing is said of it', async () => {
    const c = await capabilities()
    expect(c.simd).toBe(true)
    expect(c.missing.some((m) => m.what === 'WebAssembly SIMD')).toBe(false)
  })
})
