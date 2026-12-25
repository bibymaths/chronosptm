<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/ParamDist.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { Plot, RectY } from '../../plot'
  import type { PanelProps } from '../types'
  import { parameterValues } from '../../derive/compare'
  import { groupLabel, histogram } from '../common'
  import Loading from '../Loading.svelte'

  let { bundle, report }: PanelProps = $props()
  let params = $state.raw<Awaited<ReturnType<typeof parameterValues>> | null>(null)
  $effect(() => {
    parameterValues(bundle).then((p) => (params = p))
  })
  // Insights._hist: bins = min(30, max(5, int(sqrt(n)))), one figure per parameter group
  const groups = $derived(params ? [...new Set(params.map((p) => p.group ?? null))] : [])
  const hists = $derived(
    groups.map((g) => {
      const v = params!.filter((p) => (p.group ?? null) === g).map((p) => p.value)
      const bins = Math.min(30, Math.max(5, Math.floor(Math.sqrt(v.length))))
      return { group: g, n: v.length, unit: bundle.meta.parameterGroups.find((x) => x.id === g)?.unit ?? null, h: histogram(v, bins) }
    }),
  )
  const estimates = $derived.by(() => {
    const recorded = params?.filter((p) => p.estimate !== null && p.estimate !== undefined) ?? []
    if (!recorded.length) return ''
    return `${recorded.filter((p) => p.estimate).length} of ${params!.length} best-fit values are estimates (two-sided data-only profile, not set by the prior); the histograms show all fitted values.`
  })
  $effect(() => {
    report.rows = hists.flatMap((h) => h.h.map((b) => ({ group: h.group, ...b })))
    report.notes = ['Best-fit values per parameter group, as Insights.run_parameter_diagnostics draws them (bins = min(30, max(5, ⌊√n⌋))). Group names, labels and units come from the manifest; missing labels show the raw group id.', ...(estimates ? [estimates] : [])]
  })
</script>

{#if !params}<Loading />{:else}
  <div class="grid">
    {#each hists as h}
      <Plot height={180} width={300} grid title={`${groupLabel(bundle, h.group)} (n=${h.n})`} x={{ label: `value${h.unit ? ` (${h.unit})` : ' (unit not given)'}` }} y={{ label: 'count' }}>
        <RectY data={h.h} x1="x1" x2="x2" y1={0} y2="count" fill="#6baed6" stroke="white" />
      </Plot>
    {/each}
  </div>
{/if}
<style>.grid { display: flex; flex-wrap: wrap; gap: 6px; }</style>
