<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/Contributions.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { usePanelState } from '../../ui/panelState'
  import { untrack } from 'svelte'
  import { app, pick } from '../../ui/state.svelte'
  import { Plot, AreaY, Line } from '../../plot'
  import type { PanelProps } from '../types'
  import { edgesOf, type Edge } from '../../derive/network'
  import { contributions, stack, type Activity } from '../../derive/contributions'
  import { num, str } from '../../transforms/table'
  import { conditionNote, symlogTicks } from '../common'
  import type { Table } from '../../model/types'
  import Loading from '../Loading.svelte'

  const MATRIX = 'matrix_W_site_kinase'
  let { bundle, report }: PanelProps = $props()
  const ps = usePanelState(untrack(() => bundle))
  let edges = $state.raw<Edge[] | null>(null)
  let activity = $state.raw<Activity[] | null>(null)
  let representation = $state('')
  let ka = $state.raw<Table | null>(null)
  let chosen = $state(ps.get('site', ''))
  $effect(() => ps.set('site', chosen))
  $effect(() => {
    Promise.all([bundle.array(MATRIX), bundle.table('matrix_labels'), bundle.table('kinase_activity')]).then(([w, l, t]) => {
      ka = t
      const K = str(t, 'kinase'), T = num(t, 'time'), V = num(t, 'value'), R = str(t, 'representation')
      representation = R.includes('rhs_pchip') ? 'rhs_pchip' : (R[0] ?? '')
      activity = Array.from({ length: t.rows }, (_, i) => i).filter((i) => R[i] === 'rhs_pchip').map((i) => ({ kinase: K[i]!, time: T[i], value: V[i] }))
      edges = edgesOf(w, l, MATRIX)
    })
  })
  const all = $derived([...new Set((edges ?? []).map((e) => e.site))])
  const sites = $derived.by(() => {
    const p = app.ctx.protein
    const mine = p ? all.filter((s) => s.startsWith(`${p}_`)) : []
    return mine.length ? mine : all
  })
  const site = $derived(pick(app.ctx.psite ? sites.find((s) => s.endsWith(`_${app.ctx.psite}`)) : chosen, sites))
  const c = $derived(edges && activity ? contributions(edges, activity, site) : null)
  const bands = $derived(c ? c.kinases.flatMap((k) => c.rows.filter((r) => r.kinase === k)) : [])
  const stacked = $derived(stack(bands))
  const tmax = $derived(Math.max(1, ...(activity ?? []).map((a) => a.time)))
  $effect(() => {
    report.rows = c ? [...stacked.map((r) => ({ site, kinase: r.kinase, time: r.time, weight: r.weight, contribution: r.value })), ...c.total.map((r) => ({ site, kinase: 'total', time: r.time, weight: null, contribution: r.value }))] : []
    report.notes = [
      'W(site, kinase) × the kinase drive the right-hand side integrates (rhs_pchip), stacked per kinase; the black line is their sum, the site’s drive S in the run’s SBML model (checked against libroadrunner on all four model families). It is the drive into the site, not the phosphorylation level, and not what a knockout would give.',
      ...conditionNote(bundle, ka),
      ...(c?.missing ? [`${c.missing} time points lack a value for some kinase: no total there.`] : []),
    ]
  })
</script>

{#if !c}<Loading />{:else if !activity?.length}
  <p>This bundle’s kinase activity is “{representation}”, not the drive the model integrates (rhs_pchip), so contributions are not computed.</p>
{:else}
  <label>Site <select value={site} onchange={(e) => { chosen = e.currentTarget.value; app.ctx.psite = null }} data-testid="contrib-site">{#each sites as s}<option value={s}>{s}</option>{/each}</select></label>
  <Plot height={260} marginLeft={52} grid x={{ type: 'symlog', constant: 1, ticks: symlogTicks(tmax), label: 'Time (min), symlog' }} y={{ label: 'contribution to the site drive S' }} color={{ legend: true, domain: c.kinases }}>
    <AreaY data={stacked} x="time" y1="y1" y2="y2" z="kinase" fill="kinase" fillOpacity={0.75} />
    <Line data={c.total} x="time" y="value" stroke="var(--pkv-ink)" strokeWidth={1.5} />
  </Plot>
{/if}
<style>p { font-size: var(--pkv-text-sm); }</style>
