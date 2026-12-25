<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/Steady.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { app, pick } from '../../ui/state.svelte'
  import { Plot, Line, RectY, BarX } from '../../plot'
  import type { PanelProps } from '../types'
  import type { Table } from '../../model/types'
  import { num, str } from '../../transforms/table'
  import { conditionNote, histogram, symlogTicks } from '../common'
  import Loading from '../Loading.svelte'

  let { bundle, report }: PanelProps = $props()
  let t = $state.raw<Table | null>(null)
  const protein = $derived(pick(app.ctx.protein, t ? ([...new Set(str(t, 'protein'))].filter(Boolean) as string[]) : []))
  $effect(() => {
    bundle.table('steady_state').then((x) => {
      t = x
    })
  })
  const rows = $derived.by(() => {
    if (!t) return []
    const P = str(t, 'protein'), S = str(t, 'state'), T = num(t, 'time'), V = num(t, 'value'), D = t.columns.dydt_abs ? num(t, 'dydt_abs') : null
    return Array.from({ length: t.rows }, (_, i) => ({ protein: P[i]!, state: S[i]!, time: T[i], value: Number.isFinite(V[i]) ? V[i] : null, dydt: D && Number.isFinite(D[i]) ? D[i] : null }))
  })
  const sel = $derived(rows.filter((r) => r.protein === protein))
  const tmax = $derived(Math.max(...rows.map((r) => r.time)))
  const lastT = $derived(tmax)
  /** PhosKinTime 0.7.0 stores only the end of the long simulation: levels, not dynamics */
  const single = $derived(new Set(rows.map((r) => r.time)).size === 1)
  const dy = $derived(histogram(rows.filter((r) => r.time === lastT && r.dydt !== null).map((r) => Math.log10(Math.max(r.dydt!, 1e-300))), 100))
  $effect(() => {
    report.rows = rows
    report.notes = [...conditionNote(bundle, t), ...(single
      ? [`The bundle stores a single time point (t = ${lastT} min, the end of the long steady-state simulation), so these are levels per state, not dynamics. Values are model levels, not fold changes.`]
      : [`Per-protein dynamics until steady state (x is symlog with linthresh 10 when t > 100, as plot_steady_state_all).${dy.length ? ' Right: histogram (100 bins) of log10 |dy/dt| at the last time point. Before PhosKinTime 0.7.0, |dy/dt| came from the legacy numba RHS, which differs from the RHS used for fitting (KNOWN_ISSUES N10), so treat it as indicative.' : ''}`])]
  })
</script>

{#if !t}<Loading />{:else if single}
  <Plot height={Math.max(160, 22 * sel.length + 60)} marginLeft={110} grid x={{ label: 'Level at the last time point' }} y={{ type: 'band', label: '', domain: sel.map((r) => r.state) }}>
    <BarX data={sel.filter((r) => r.value !== null)} x="value" y="state" fill="#6baed6" />
  </Plot>
{:else}
  <div class="two">
    <Plot height={240} grid x={{ type: tmax > 100 ? 'symlog' : 'linear', constant: 10, ...(tmax > 100 ? { ticks: symlogTicks(tmax) } : {}), label: 'Time (min)' }} y={{ label: 'Conc (a.u.)' }} color={{ legend: true }}>
      <Line data={sel} x="time" y="value" z="state" stroke="state" />
    </Plot>
    {#if dy.length}
      <Plot height={240} grid x={{ label: `log10 |dy/dt| at t = ${lastT}` }} y={{ label: 'states' }}>
        <RectY data={dy} x1="x1" x2="x2" y1={0} y2="count" fill="#888" />
      </Plot>
    {/if}
  </div>
{/if}
<style>.two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }</style>
