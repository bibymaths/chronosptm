// Zen mode's Flow (H3): σ, the entropy production rate (sigma.ts, COMPUTED BY THE ATLAS), handed to the viewer as it
// draws it (vendor/livegraph CHANGES.md, setSigma). On σ's own grid: each network node's term (the node whose species
// the pair is on; none for a node with no pair), the total, their largest values (the dots' and the heartbeat's
// scale), and the words of each time and of a node's term. Missing is null, never 0. Pure.
import type { SigmaView } from '../../vendor/livegraph/livegraph'
import { SIGMA_LABEL, SIGMA_LEFT_OUT, sigmaNodeWords, sigmaOver, sigmaWords, zenNode, type Sigma } from './sigma'

/** the legend's line for the dots */
export const DOTS_WORDS = "dots: each node's σ term, on the largest of the run"

/** what σ was computed from, in words (the legend's) */
export const FLOW_FROM = {
  simulated: 'σ of your change, simulated here (as fitted when nothing is changed)',
  stored: 'σ as fitted, from engine/sigma.json: the model does not run here',
} as const

const finite = (v: number) => (Number.isFinite(v) ? v : null)

/** the largest finite value of the arrays; 0 where there is none */
function largest(arrays: Iterable<ArrayLike<number>>): number {
  let m = 0
  for (const a of arrays) for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && a[i] > m) m = a[i]
  return m
}

/** A node's dots, 0..1 of its swarm: its term on the largest term; null (no dots) where the term is missing. */
export function dotShare(term: number | null, max: number): number | null {
  if (term === null || !Number.isFinite(term) || !(max > 0)) return null
  return Math.min(1, Math.max(0, term / max))
}

/** The heartbeat's tempo (beats a minute, livegraph's 14 at rest to 74): total σ on its largest; at rest where σ is
 *  missing (its readout says so). */
export function tempo(total: number | null, maxTotal: number): number {
  const share = dotShare(total, maxTotal)
  return 14 + 60 * (share ?? 0)
}

/** σ as the viewer draws it, for the network's nodes (key and SBML species). */
export function sigmaView(s: Sigma, nodes: readonly { key: string; sbml_id: string | null }[], from: keyof typeof FLOW_FROM): SigmaView {
  const byKey: Record<string, (number | null)[]> = {}
  const ofKey = new Map<string, string>()
  for (const n of nodes) {
    if (n.sbml_id === null) continue
    const id = s.perNode.has(n.sbml_id) ? n.sbml_id : zenNode(n.sbml_id)
    const v = s.perNode.get(id)
    if (!v) continue
    byKey[n.key] = Array.from(v, finite)
    ofKey.set(n.key, id)
  }
  return {
    t: Array.from(s.t),
    total: Array.from(s.total, finite),
    nodes: byKey,
    max: largest(Object.values(byKey).map((a) => a.map((v) => v ?? NaN))),
    maxTotal: largest([s.total]),
    readout: (i) => sigmaWords(s, i),
    over: (i) => sigmaOver(s, i),
    card: (key, i) => {
      const id = ofKey.get(key)
      return id === undefined ? null : sigmaNodeWords(s, id, i)
    },
    dots: DOTS_WORDS,
    legend: [SIGMA_LABEL, SIGMA_LEFT_OUT, FLOW_FROM[from]],
  }
}
