<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/networkmodel/SiteNetwork.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import { app, pick } from '../../ui/state.svelte'
  import { Plot, Line, Dot, Text, BarX } from '../../plot'
  import type { PanelProps } from '../types'
  import { edgesOf, kinaseLoad, type Edge } from '../../derive/network'
  import Loading from '../Loading.svelte'
  import { CANVAS_MIN } from '../common'

  const MATRIX = 'matrix_W_site_kinase'
  let { bundle, report }: PanelProps = $props()
  let edges = $state.raw<Edge[] | null>(null)
  $effect(() => {
    Promise.all([bundle.array(MATRIX), bundle.table('matrix_labels')]).then(([w, l]) => (edges = edgesOf(w, l, MATRIX)))
  })
  // site labels are <protein>_<psite>: match the longest protein names first
  const proteins = $derived([...new Set(bundle.meta.parameters.map((p) => /\[([^\]_]+)/.exec(p.name)?.[1]).filter((x): x is string => !!x))])
  const siteProteins = $derived([...new Set((edges ?? []).map((e) => e.site.split('_')[0]))])
  const protein = $derived(pick(app.ctx.protein, siteProteins.length ? siteProteins : proteins))
  const mine = $derived((edges ?? []).filter((e) => e.site === protein || e.site.startsWith(`${protein}_`)))
  const kinases = $derived([...new Set(mine.map((e) => e.kinase))].sort())
  const sites = $derived([...new Set(mine.map((e) => e.site))].sort())
  const rows = $derived(Math.max(kinases.length, sites.length, 1))
  const at = (list: string[], v: string) => ((list.indexOf(v) + 0.5) / list.length) * rows
  const max = $derived(Math.max(1e-12, ...mine.map((e) => Math.abs(e.weight))))
  const nodes = $derived([...kinases.map((k) => ({ x: 0, y: at(kinases, k), name: k, kind: 'kinase' })), ...sites.map((s) => ({ x: 1, y: at(sites, s), name: s, kind: 'site' }))])
  const lines = $derived(mine.map((e) => ({ e, ends: [{ x: 0, y: at(kinases, e.kinase) }, { x: 1, y: at(sites, e.site) }] })))
  const load = $derived(kinaseLoad(edges ?? []))
  const topLoad = $derived(load.slice(0, 25))
  $effect(() => {
    report.rows = (edges ?? []) as unknown as Record<string, unknown>[]
    report.notes = ['Edges of the stored kinase → site weight matrix for the selected protein: line width ∝ |weight|, blue positive, red negative. Load = Σ|weight| over a kinase’s sites, breadth = number of sites: both describe the network’s weights, not what a knockout would do (that needs a simulation).']
  })
</script>

{#if !edges}<Loading />{:else}
  <p><b>{protein}</b>: {kinases.length} kinases, {sites.length} sites, {mine.length} edges (select a protein in the bar above).</p>
  <Plot zoom="network" height={Math.max(180, 26 * rows + 40)} marginLeft={20} marginRight={20} x={{ domain: [-0.45, 1.45], label: '', axis: false }} y={{ domain: [rows, 0], label: '', axis: false }}>
    {#each lines as l (l.e.kinase + l.e.site)}
      <Line data={l.ends} x="x" y="y" stroke={l.e.weight > 0 ? '#4393c3' : '#d6604d'} strokeWidth={0.5 + (3.5 * Math.abs(l.e.weight)) / max} />
    {/each}
    <Dot data={nodes} x="x" y="y" r={5} fill={(d: any) => (d.kind === 'kinase' ? '#1f4e8c' : '#e6550d')} />
    <Text data={nodes.filter((n) => n.kind === 'kinase')} x="x" y="y" text="name" dx={-10} textAnchor="end" fontSize={11} />
    <Text data={nodes.filter((n) => n.kind === 'site')} x="x" y="y" text="name" dx={10} textAnchor="start" fontSize={11} />
  </Plot>
  <div class="two">
    <Plot height={16 * topLoad.length + 60} marginLeft={90} grid x={{ label: `kinase load Σ|W| (top ${topLoad.length} of ${load.length})` }} y={{ type: 'band', domain: topLoad.map((k) => k.kinase).reverse(), label: '' }}>
      <BarX data={topLoad} x="load" y="kinase" fill="#6baed6" />
    </Plot>
    <Plot zoom="breadth" height={260} grid inset={8} x={{ label: 'breadth (sites)' }} y={{ label: 'load Σ|W|' }}>
      <Dot canvas={load.length > CANVAS_MIN} data={load} x="breadth" y="load" r={4} fill="#1f4e8c" title={(d: any) => d.kinase} />
      {#if load.length <= 25}<Text data={load} x="breadth" y="load" text="kinase" dy={-9} fontSize={9} />{/if}
    </Plot>
  </div>
{/if}
<style>p { margin: 0 0 6px; font-size: var(--pkv-text-sm); } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }</style>
