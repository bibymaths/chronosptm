<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/Starts.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { Plot, Dot, Line } from '../../plot'
  import type { PanelProps } from '../types'
  import { startRows, type StartRow } from '../../derive/starts'
  import { fmt } from '../common'
  import Loading from '../Loading.svelte'

  let { bundle, report }: PanelProps = $props()
  let rows = $state.raw<StartRow[] | null>(null)
  $effect(() => {
    bundle.table('multistart').then((t) => (rows = startRows(t)))
  })
  const ranked = $derived((rows ?? []).filter((r) => Number.isFinite(r.objective)))
  const statuses = $derived([...new Set((rows ?? []).map((r) => r.status))])
  const kkt = $derived((rows ?? []).filter((r) => r.kkt !== null && r.kkt > 0))
  const counts = $derived(statuses.map((s) => `${s}: ${rows!.filter((r) => r.status === s).length}`).join(' · '))
  const failed = $derived((rows ?? []).length - ranked.length)
  const best = $derived(ranked[0]?.objective ?? NaN)
  const near = $derived(ranked.filter((r) => Math.abs(r.objective - best) <= 1e-4 * Math.abs(best)).length)
  $effect(() => {
    report.rows = (rows ?? []) as unknown as Record<string, unknown>[]
    report.notes = [
      'Objective of every start against its rank, coloured by the convergence status the bundle records; the selected start is ringed. Right: log10 of each start’s KKT residual, when the bundle has it.',
      ...(failed ? [`${failed} ${failed === 1 ? 'start has' : 'starts have'} no objective (failed): listed in the table, not drawn.`] : []),
    ]
  })
</script>

{#if !rows}<Loading />{:else}
  <p data-testid="starts-summary"><b>{near} of {rows.length} starts reach the best objective</b> (within a relative 1e-4). {counts}</p>
  <div class="two">
    <Plot zoom="rank" height={250} marginLeft={62} grid inset={8} x={{ label: 'rank' }} y={{ label: 'objective', tickFormat: (d: number) => d.toPrecision(4) }} color={{ legend: true, domain: statuses }}>
      <Line data={ranked} x="rank" y="objective" stroke="#bbb" />
      <Dot data={ranked} x="rank" y="objective" r={4} fill="status" />
      <Dot data={ranked.filter((r) => r.selected)} x="rank" y="objective" r={8} stroke="var(--pkv-ink)" strokeWidth={1.5} />
    </Plot>
    {#if kkt.length}
      <Plot zoom="kkt" height={250} marginLeft={48} grid inset={8} x={{ label: 'rank' }} y={{ label: 'log10 KKT residual' }}>
        <Dot data={kkt.map((r) => ({ ...r, log10: Math.log10(r.kkt!) }))} x="rank" y="log10" r={4} fill={(d: any) => (d.kktPassed === false ? '#d62728' : '#3182bd')} />
      </Plot>
    {:else}<p>The bundle records no KKT residual per start.</p>{/if}
  </div>
  {#if rows.length <= 50}
    <table aria-label="Starts">
      <thead><tr><th scope="col">Rank</th><th scope="col">Start</th><th scope="col">Objective</th><th scope="col">Status</th><th scope="col">Accepted</th><th scope="col">KKT residual</th></tr></thead>
      <tbody>
        {#each rows as r (r.start)}
          <tr><th scope="row">{r.rank}{r.selected ? ' (selected)' : ''}</th><td>{r.start}</td><td>{fmt(r.objective, 6)}</td><td>{r.status}</td><td>{r.accepted === null ? 'not recorded' : r.accepted ? 'yes' : 'no'}</td><td>{r.kkt === null ? 'n/a' : r.kkt.toExponential(1)}{r.kktPassed === false ? ' (not passed)' : ''}</td></tr>
        {/each}
      </tbody>
    </table>
  {/if}
{/if}
<style>
  p { margin: 0 0 6px; font-size: var(--pkv-text-sm); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  table { border-collapse: collapse; font-size: var(--pkv-text-sm); }
  th, td { padding: 3px 12px 3px 0; border-bottom: 1px solid var(--pkv-border); text-align: left; }
</style>
