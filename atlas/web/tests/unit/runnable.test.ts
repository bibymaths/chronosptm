// Whether Study offers a model's primary "Explore the model" (it runs in the browser) or its stored curves, and why in
// words (lib/explore/runnable.ts): the engine files must be in the snapshot and parity must reproduce.
import { describe, expect, it } from 'vitest'
import { exploreChoice } from '../../src/lib/explore/runnable'
import type { Parity } from '../../src/lib/engine/types'

const E = 'runs/inv-run/engine'
const all = new Set(['model.wasm', 'model.json', 'knobs.json', 'parity.json'].map((f) => `${E}/${f}`))
const ok = { reproduces: true, reason: null } as Parity

describe('Study’s button of a model', () => {
  it('is the primary Explore only where the engine files exist and parity reproduces', () => {
    expect(exploreChoice({ engine: E }, (p) => all.has(p), ok)).toEqual({ runs: true })
  })
  it('is the stored curves, with the reason, otherwise', () => {
    expect(exploreChoice({ engine: null }, () => true, null)).toEqual({ runs: false, why: 'the atlas cannot run this model (runs.json gives it no engine)' })
    expect(exploreChoice({ engine: E }, (p) => all.has(p) && !p.endsWith('model.wasm'), ok)).toEqual({ runs: false, why: 'the snapshot does not hold its engine’s model.wasm' })
    expect(exploreChoice({ engine: E }, () => false, null)).toEqual({ runs: false, why: 'the snapshot does not hold its engine’s model.wasm, model.json, knobs.json and parity.json' })
    expect(exploreChoice({ engine: E }, (p) => all.has(p), { reproduces: false, reason: '3 of 69 stored points differ beyond the tolerance (invented).' } as Parity))
      .toEqual({ runs: false, why: 'the atlas’s compiled model did not reproduce the run’s stored trajectories (engine/parity.json): 3 of 69 stored points differ beyond the tolerance (invented)' })
    expect(exploreChoice({ engine: E }, (p) => all.has(p), { reproduces: false, reason: null } as Parity).runs).toBe(false)
    expect(exploreChoice({ engine: E }, (p) => all.has(p), new Error('sha256 differs'))).toEqual({ runs: false, why: 'its engine/parity.json could not be read: sha256 differs' })
  })
})
