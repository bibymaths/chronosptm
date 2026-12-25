<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/shared/Coverage.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { usePanelState } from '../../ui/panelState'
  import { untrack } from 'svelte'
  import { Plot, Cell, Dot, RuleY } from '../../plot'
  import type { PanelProps } from '../types'
  import type { Table } from '../../model/types'
  import { coverage } from '../../derive/sites'
  import { layerLabel } from '../common'
  import Loading from '../Loading.svelte'

  const PAGE = 40
  let { bundle, report }: PanelProps = $props()
  const ps = usePanelState(untrack(() => bundle))
  let t = $state.raw<Table | null>(null)
  let layer = $state(ps.get('layer', ''))
  $effect(() => ps.set('layer', layer))
  let page = $state(0)
  $effect(() => {
    bundle.table('trajectories').then((x) => (t = x))
  })
  const c = $derived(t ? coverage(t) : null)
  const layers = $derived([...new Set(c?.states.map((s) => s.layer) ?? [])])
  const states = $derived((c?.states ?? []).filter((s) => !layer || s.layer === layer))
  const pages = $derived(Math.max(1, Math.ceil(states.length / PAGE)))
  const shown = $derived(states.slice(Math.min(page, pages - 1) * PAGE, (Math.min(page, pages - 1) + 1) * PAGE))
  const names = $derived(shown.map((s) => s.state).reverse())
  const cells = $derived.by(() => {
    const keep = new Set(names)
    return (c?.cells ?? []).filter((x) => keep.has(x.state)).map((x) => ({ state: x.state, time: String(x.time), observed: x.observed ? 'observed' : 'missing' }))
  })
  const times = $derived([...new Set(c?.cells.map((x) => x.time) ?? [])].sort((a, b) => a - b))
  const ranged = $derived(shown.filter((s) => s.min !== null))
  const missing = $derived(states.reduce((a, s) => a + s.missing, 0))
  const total = $derived(states.reduce((a, s) => a + s.times, 0))
  $effect(() => {
    report.rows = c?.states ?? []
    report.notes = ['Which (state, time) rows of the best fit have an observation, and the range of the observed fold changes per state (bar: minimum to maximum, dot: mean). A missing value is shown as missing, never as zero.']
  })
</script>

{#if !c}<Loading />{:else}
  <p data-testid="coverage-summary"><b>{total - missing} of {total} points observed</b> in {states.length} states; {missing} missing.</p>
  <label>Layer <select value={layer} onchange={(e) => { layer = e.currentTarget.value; page = 0 }}><option value="">all</option>{#each layers as l}<option value={l}>{layerLabel(bundle, l)}</option>{/each}</select></label>
  {#if pages > 1}<span class="controls"><button disabled={page === 0} onclick={() => page--}>Previous</button> page {Math.min(page, pages - 1) + 1} of {pages} <button disabled={page >= pages - 1} onclick={() => page++}>Next</button></span>{/if}
  <div class="two">
    <Plot height={14 * shown.length + 80} marginLeft={120} x={{ type: 'band', domain: times.map(String), label: 'Time (min)', tickRotate: -45 }} y={{ type: 'band', domain: names, label: '' }} color={{ type: 'ordinal', domain: ['observed', 'missing'], range: ['#3182bd', '#f4a582'], legend: true }}>
      <Cell data={cells} x="time" y="state" fill="observed" />
    </Plot>
    <Plot zoom="range" height={14 * shown.length + 80} marginLeft={120} grid x={{ label: 'observed fold change' }} y={{ type: 'band', domain: names, label: '' }}>
      <RuleY data={ranged} y="state" x1="min" x2="max" stroke="#888" />
      <Dot data={ranged} x="mean" y="state" r={3.5} fill="#08519c" />
    </Plot>
  </div>
{/if}
<style>p { margin: 0 0 6px; font-size: var(--pkv-text-sm); } label, .controls { margin-right: 12px; font-size: var(--pkv-text-sm); } .two { display: grid; grid-template-columns: 1.4fr 1fr; gap: 8px; }</style>
