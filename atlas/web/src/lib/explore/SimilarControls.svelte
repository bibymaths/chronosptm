<script lang="ts">
  // Similar: top k's controls in the curves' line (SimilarTopK.svelte does the search): `Similar: off | top k`,
  // `k ◀ 5 ▶` (1 to 20), `pool: model | measured | both`, kept in the link as sim=k[:pool] (url.ts). Only the curves
  // panel mounts it: Zen mode never does.
  import { clampK } from './topk'
  import { K_DEFAULT, K_MAX, K_MIN, DEFAULT_POOL, POOLS, type SimPool } from './url'

  let { sim, onsim }: {
    /** the link's sim: k and the pool; null: off */
    sim: { k: number; pool: SimPool } | null
    onsim: (next: { k: number; pool: SimPool } | null) => void
  } = $props()

  const on = $derived(sim !== null)
  const k = $derived(sim?.k ?? K_DEFAULT)
  const pool = $derived(sim?.pool ?? DEFAULT_POOL)
  const POOL_WORDS: Record<SimPool, string> = { model: 'model', measured: 'measured', both: 'both' }
  const set = (next: Partial<{ k: number; pool: SimPool }>) => onsim({ k: clampK(next.k ?? k), pool: next.pool ?? pool })
</script>

<span class="sim" role="group" aria-label="Similar curves" data-testid="sim">
  <span class="word">Similar:</span>
  <span class="seg" role="group" aria-label="Similar: off or top k">
    <button type="button" aria-pressed={!on} onclick={() => onsim(null)}>off</button>
    <button type="button" aria-pressed={on} onclick={() => !on && set({})}>top k</button>
  </span>
  <span class="kstep" class:dis={!on}>
    <span class="word">k</span>
    <button type="button" class="step" aria-label="Fewer similar curves (k − 1)" title="Fewer similar curves (k − 1)" disabled={!on || k <= K_MIN} onclick={() => set({ k: k - 1 })}>◀</button>
    <output data-testid="sim-k" aria-label="k, the number of similar curves per card">{k}</output>
    <button type="button" class="step" aria-label="More similar curves (k + 1)" title="More similar curves (k + 1)" disabled={!on || k >= K_MAX} onclick={() => set({ k: k + 1 })}>▶</button>
  </span>
  <span class="kstep" class:dis={!on}>
    <span class="word" id="sim-pool-label">pool:</span>
    <span class="seg" role="group" aria-labelledby="sim-pool-label">
      {#each POOLS as p (p)}
        <button type="button" aria-pressed={on && pool === p} disabled={!on} onclick={() => set({ pool: p })}>{POOL_WORDS[p]}</button>
      {/each}
    </span>
  </span>
</span>

<style>
  .sim, .kstep { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
  .sim { gap: 4px 8px; flex-wrap: wrap; }
  .word { color: var(--atlas-ink-2); }
  .kstep.dis .word, .kstep.dis output { color: var(--atlas-ink-3); }
  .seg > button { padding: 1px 8px; font-size: var(--pkv-text-xs); }
  .step { padding: 0 5px; font-size: 0.65rem; line-height: 1.4; }
  output { min-width: 1.6em; text-align: center; font-variant-numeric: tabular-nums; font-weight: 700; color: var(--atlas-ink); }
</style>
