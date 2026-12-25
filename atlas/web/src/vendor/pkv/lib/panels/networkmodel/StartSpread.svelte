<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/StartSpread.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { Plot, Dot, RuleX } from '../../plot'
  import type { PanelProps } from '../types'
  import { parameterSpread, type Spread } from '../../derive/starts'
  import { paramLabel } from '../common'
  import Loading from '../Loading.svelte'

  const PAGE = 40
  let { bundle, report }: PanelProps = $props()
  let all = $state.raw<Spread[] | null>(null)
  let page = $state(0)
  $effect(() => {
    bundle.table('parameters').then((t) => (all = parameterSpread(t)))
  })
  const pages = $derived(Math.max(1, Math.ceil((all?.length ?? 0) / PAGE)))
  const shown = $derived((all ?? []).slice(page * PAGE, (page + 1) * PAGE))
  const dots = $derived(shown.flatMap((p) => p.ratios.filter((r) => r.ratio > 0).map((r) => ({ y: paramLabel(bundle, p.name), x: r.ratio, sample: r.sample }))))
  // a log axis only when the ratios span decades; near 1 its tick labels would all read alike
  const wide = $derived(dots.some((d) => d.x > 3 || d.x < 1 / 3))
  $effect(() => {
    report.rows = (all ?? []).flatMap((p) => p.ratios.map((r) => ({ name: p.name, sample_id: r.sample, value: r.value, best: p.best, ratio_to_best: r.ratio, fold_across_starts: p.fold })))
    report.notes = ['Each dot is one start’s value of a parameter over its value in the selected fit (the line at 1 is the fit). Parameters are ordered by the largest over the smallest value across starts: a wide row means the starts disagree, whatever their objectives. Not-converged starts are included.']
  })
</script>

{#if !all}<Loading />{:else if !all.length}
  <p>This bundle has no per-start parameter values (no multistart rows in the parameters table).</p>
{:else}
  {#if pages > 1}
    <div class="controls"><button disabled={page === 0} onclick={() => page--}>Previous</button><span>page {page + 1} of {pages}</span><button disabled={page >= pages - 1} onclick={() => page++}>Next</button></div>
  {/if}
  <Plot zoom="main" height={18 * shown.length + 70} marginLeft={150} grid inset={6} marginRight={20} x={{ type: wide ? 'log' : 'linear', label: `value / best-fit value${wide ? ' (log scale)' : ''}` }} y={{ type: 'band', domain: shown.map((p) => paramLabel(bundle, p.name)).reverse(), label: '' }}>
    <RuleX x={1} stroke="var(--pkv-ink)" strokeDasharray="4 3" />
    <Dot data={dots} x="x" y="y" r={3.5} fill="#3182bd" opacity={0.6} />
  </Plot>
{/if}
<style>.controls { display: flex; gap: 8px; align-items: center; font-size: var(--pkv-text-sm); } p { font-size: var(--pkv-text-sm); }</style>
