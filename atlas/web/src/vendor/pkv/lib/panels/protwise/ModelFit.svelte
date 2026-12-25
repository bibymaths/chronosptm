<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/protwise/ModelFit.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { app, pick } from '../../ui/state.svelte'
  import { Plot, Line, Dot } from '../../plot'
  import type { PanelProps } from '../types'
  import type { Table } from '../../model/types'
  import { trajRows, proteins, type TrajRow } from '../common'
  import Loading from '../Loading.svelte'

  let { bundle, report }: PanelProps = $props()
  let t = $state.raw<Table | null>(null)
  const protein = $derived(pick(app.ctx.protein, t ? proteins(t) : []))
  $effect(() => {
    bundle.table('trajectories').then((x) => {
      t = x
    })
  })
  const rows = $derived(t ? trajRows(t, { protein, best: true }) : [])
  // plot_model_fit: cutoff_idx = 8 on the protein time grid (plotting.py:220). RNA observations are
  // split at their own index 3, which falls on the same 16/30 min boundary with the shipped grids.
  const cut = $derived.by(() => {
    const grid = [...new Set(rows.filter((r) => r.layer !== 'rna').map((r) => r.time))].sort((a, b) => a - b)
    return grid.length > 8 ? grid[8] : Infinity
  })
  const parts = $derived([
    { name: `t < ${cut} min (indices 0–7)`, rows: rows.filter((r) => r.time < cut) },
    { name: `t ≥ ${cut} min (index 8 on)`, rows: rows.filter((r) => r.time >= cut) },
  ])
  // sharey=True as in plot_model_fit (plotting.py:221)
  const ydom = $derived.by(() => {
    const v = rows.flatMap((r) => [r.obs, r.pred]).filter((x): x is number => x !== null)
    return v.length ? [Math.min(...v), Math.max(...v)] : [0, 1]
  })
  $effect(() => {
    report.rows = rows as unknown as Record<string, unknown>[]
  })
</script>

{#if !t}<Loading />{:else}
  <div class="two">
    {#each parts as part, i}
      <Plot zoom={`part:${part.name}`} height={300} grid x={{ label: `Time (min), ${part.name}` }} y={{ label: 'Fold change: model solid, data dashed', domain: ydom }} color={{ legend: i === 1 }}>
        <Line data={part.rows as TrajRow[]} x="time" y="pred" z="state" stroke="state" strokeWidth={1.4} />
        <Line data={part.rows as TrajRow[]} x="time" y="obs" z="state" stroke="state" strokeDasharray="4 3" strokeWidth={0.8} />
        <Dot data={part.rows.filter((r) => r.obs !== null) as TrajRow[]} x="time" y="obs" stroke="state" symbol="square" r={3} />
      </Plot>
    {/each}
  </div>
{/if}

<style>.two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }</style>
