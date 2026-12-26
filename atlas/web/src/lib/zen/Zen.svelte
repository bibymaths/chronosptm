<script lang="ts">
  // Zen mode (H2): the model's network alone, as livegraph draws it (vendor/livegraph: livegraph 1.0.0 by Aditya Mishra,
  // MIT), in place of the Explorer's band, curves and transport; the Explorer's knobs panel stays at the right and
  // re-simulates as it does there. Each node is drawn in three layers against its own as-fitted peak (graph.ts): a thin
  // ring as fitted, a fill your change, a dashed ring the measured values. A slim header names the run and leaves Zen;
  // the viewer has its own slim time bar. Always dark: livegraph's midnight, in Slate too (zen.css maps the atlas's
  // tokens to it, so the header and the knobs take its look). The layout runs in a worker (layout.ts); the network is
  // shown once it has landed, never as the seeded cloud snapping into place. Space plays and pauses, unless the focus
  // is in a field, a button or a slider; Escape leaves Zen (but where the canvas or an open dialog takes it, a node's
  // card is open or a field has the focus). Opened, Zen gives the focus to its heading.
  import { untrack, type Snippet } from 'svelte'
  import type { Measurement } from '../data/types'
  import type { Knobs, SimResult } from '../engine/types'
  import { cardCurves, scaledCurves, type CardContext } from '../explore/cards'
  import { entityIds } from '../explore/evidence'
  import type { Graph } from '../explore/graph'
  import { DEFAULT_SIZES, PANEL } from '../explore/panels'
  import Splitter from '../explore/Splitter.svelte'
  import type { Graph as Doc, LayoutInput, LiveGraphApi, View } from '../../vendor/livegraph/livegraph'
  import type { SigmaView } from '../../vendor/livegraph/livegraph'
  import { sigmaView } from './flow'
  import { replicateMeans, zenGraph, type MeasuredByNode } from './graph'
  import { sigma, sigmaStored, type FluxesFile, type SigmaFile } from './sigma'
  import { zenLayout } from './layout'
  import { loadLiveGraph } from './load'
  import './zen.css'

  let {
    title,
    graph,
    knobs,
    fitted,
    fittedFrom,
    changed,
    subtitle,
    same,
    waiting,
    timeUnit,
    measuredOf,
    open = $bindable(),
    knobsW = $bindable(),
    onsizes,
    onexit,
    panel,
    notes,
    flow = false,
    onflow = () => {},
    engineJson = () => null,
  }: {
    /** the run's id */
    title: string
    graph: Graph | null
    knobs: Knobs | null
    /** as fitted (simulated, or the run's stored trajectories), and your change; null until there is one */
    fitted: SimResult | null
    fittedFrom: 'simulated' | 'stored'
    changed: SimResult | null
    /** your change in words */
    subtitle: string
    /** why the fill is as fitted while there is a change (or nothing can be changed); null: there is no change */
    same: string | null
    /** what the network waits for, while there is no as fitted */
    waiting: string
    timeUnit: string | null
    /** what the measured values are read with (as the cards read them, explore/cards.ts cardCurves) */
    measuredOf: Pick<CardContext, 'parity' | 'units' | 'entities' | 'studyKey' | 'measured'>
    /** the knobs panel is shown (Zen's own: the Explorer's stays as it was) */
    open: boolean
    /** its width, the Explorer's (panels.ts) */
    knobsW: number
    /** a width to keep in this browser */
    onsizes: () => void
    onexit: () => void
    /** the Explorer's knobs panel: shown, its fold, and glass (Zen's look) */
    panel: Snippet<[boolean, (open: boolean) => void, boolean]>
    /** the Explorer's notes (the model does not run here, a solver stop, what the link left out) */
    notes: Snippet
    /** Flow (σ) in place of Orbit: the link's zen=flow */
    flow?: boolean
    /** the user chose Orbit or Flow on the viewer's switch */
    onflow?: (flow: boolean) => void
    /** one of the run's engine files (fluxes.json, sigma.json), or null where the snapshot lists none */
    engineJson?: (file: string) => Promise<unknown> | null
  } = $props()

  /** below this width (px) the viewer takes its narrow layout: at 1024 px wide, with the knobs at 330 px, it does not */
  const NARROW = 560
  /** the gap at the right of the knobs panel (px): the panel itself is the Explorer's width */
  const EDGE = 14

  // ---------------------------------------------------------------- what is drawn
  /** a node's measured values, as the cards read them on fold change: once per run (never per result) */
  const measured = $derived.by((): MeasuredByNode => {
    const out: MeasuredByNode = new Map()
    if (!graph || !knobs) return out
    const ids = entityIds(graph, knobs)
    const by = new Map<string, Measurement[]>()
    for (const m of measuredOf.measured) {
      const list = by.get(m.entity_id)
      if (list) list.push(m)
      else by.set(m.entity_id, [m])
    }
    const ctx: CardContext = { ...measuredOf, knobs, graph, measured: [], fitted: null, changed: null, fittedFrom, scale: 'fc' }
    for (const n of graph.nodes) {
      const entity = ids.get(n.key)
      const rows = entity ? by.get(entity) : undefined
      if (!rows) continue
      const card = cardCurves(n, { ...ctx, measured: rows })
      if (card.measured.length) out.set(n.key, replicateMeans(card.measured, card.labels.measured))
    }
    return out
  })
  /** as fitted and your change on fold change, as the band puts them: once per result */
  const scaled = $derived(fitted && knobs ? scaledCurves(fitted, changed, { knobs, parity: measuredOf.parity, units: measuredOf.units, fittedFrom, scale: 'fc' }) : null)
  /** the network's values, without its subtitle (the knobs' words): a knob moved changes the words at once, and the
   *  values only with its result, so the viewer is given the words alone until then (setMeta) */
  const values = $derived(scaled && graph ? zenGraph(graph, scaled.fitted, scaled.changed, measured, { title, subtitle: '', fittedFrom, timeUnit, why: scaled.why, words: scaled.words, same }) : null)
  const doc = $derived(values ? { ...values, meta: { ...values.meta, subtitle } } : null)
  const ready = $derived(doc !== null)

  // ---------------------------------------------------------------- Flow: σ (computed by the atlas)
  /** σ as the viewer draws it, or why there is none; computed once a result (your change, or as fitted), only in Flow.
   *  Simulated here where the engine ran (fluxes.json's atol and units), else engine/sigma.json as fitted: one source
   *  for the whole grid, never the two mixed */
  let flowSig = $state.raw<{ view: SigmaView } | { why: string } | null>(null)
  let fluxesFile: Promise<FluxesFile> | null = null
  async function flowOf(r: SimResult, from: 'simulated' | 'stored', k: Knobs, g: Graph): Promise<{ view: SigmaView } | { why: string }> {
    if (!(k.reaction_pairs ?? []).length) return { why: 'The model has no pair of opposite reactions, so it has no σ.' }
    if (from === 'simulated' && r.fluxes) {
      const f = (fluxesFile ??= (engineJson('fluxes.json') as Promise<FluxesFile> | null) ?? Promise.reject(new Error('the snapshot lists no fluxes.json')))
      const file = await f
      return { view: sigmaView(await sigma(r, k, file.atol, file), g.nodes, 'simulated') }
    }
    const j = engineJson('sigma.json') as Promise<SigmaFile> | null
    if (!j) return { why: 'The model does not run here and the snapshot lists no engine/sigma.json, so σ is not shown.' }
    return { view: sigmaView(sigmaStored(await j), g.nodes, 'stored') }
  }
  $effect(() => {
    const on = flow, k = knobs, g = graph, r = changed ?? fitted, from = fittedFrom
    if (!on || !k || !g || !r) {
      if (!on) flowSig = null
      return
    }
    let live = true
    flowOf(r, from, k, g).then(
      (v) => live && (flowSig = v),
      (e) => live && (flowSig = { why: `σ could not be computed: ${(e as Error).message}` }),
    )
    return () => (live = false)
  })
  const flowWhy = $derived(flow && flowSig && 'why' in flowSig ? flowSig.why : null)

  // ---------------------------------------------------------------- the viewer
  let api = $state.raw<LiveGraphApi | null>(null)
  let failed = $state<string | null>(null)
  loadLiveGraph().then(
    (a) => (api = a),
    (e) => (failed = `The network viewer could not be loaded in this browser: ${(e as Error).message}`),
  )
  let host = $state<HTMLDivElement>()
  /** the first layout has landed: until then the network is hidden */
  let laid = $state(false)
  let view: View | null = null
  /** the mounted viewer, for the effects that hand it σ and the mode */
  let shown = $state.raw<View | null>(null)
  // mounted once there is as fitted; new results change the values only (the layout, the camera and the time stay).
  // Its layout kernel is its own, closed when it goes: the viewer first, so the layout the kernel then refuses is
  // dropped (a living viewer would lay out by itself on the page's thread)
  $effect(() => {
    const a = api, el = host
    if (!a || !el || !ready) return
    const d = untrack(() => doc!)
    sent = untrack(() => values)
    const layout = zenLayout()
    const kernel = (input: LayoutInput) => layout.run(input).finally(() => (laid = true))
    const mode = untrack(() => (flow ? 'flow' : 'orbit'))
    const v = a.mount(el, d, { theme: 'midnight', lockTheme: true, mode, labels: 'tap', narrowBelow: NARROW, fitFree: true, layoutKernel: kernel, onMode: (m) => onflow(m === 'flow') })
    if (!d.nodes.length) laid = true
    view = v
    shown = v
    // the canvas's text alternative is the legend: its groups, layers and link signs
    const legend = el.querySelector<HTMLElement>('.lg-left'), canvas = el.querySelector('.lg-cv')
    if (legend && canvas) {
      legend.id = 'zen-legend'
      canvas.setAttribute('aria-describedby', 'zen-legend')
    }
    return () => {
      v.destroy()
      view = null
      shown = null
      layout.close()
    }
  })
  /** the values the viewer has: a new doc with the same values (its subtitle changed) gives the viewer new words only */
  let sent: Doc | null = null
  $effect(() => {
    const d = doc
    if (!d || !view) return
    untrack(() => {
      if (values === sent) view!.setMeta(d.meta ?? {})
      else view!.setValues(d)
      sent = values
    })
  })

  // the link's mode (a back or forward, a link opened) on the viewer, and σ once it is computed (null in Orbit)
  $effect(() => {
    const v = shown, m = flow ? 'flow' : 'orbit'
    if (v && untrack(() => v.state().mode) !== m) v.setMode(m)
  })
  $effect(() => {
    const v = shown, f = flowSig
    if (v) v.setSigma(f && 'view' in f ? f.view : null)
  })

  /** the heading, which has the focus when Zen opens (the button that opened it is gone with the Explorer) */
  let heading = $state<HTMLHeadingElement>()
  $effect(() => heading?.focus({ preventScroll: true }))

  /** a field Escape has a meaning in (a search clears it, a list closes): not a slider, a box or a button */
  const textField = (el: HTMLElement | null) =>
    el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || !!el?.isContentEditable ||
    (el instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image'].includes(el.type))

  /** Space plays and pauses the network's time, but in a field, on a button or a slider (theirs). Escape leaves Zen,
   *  but where something took it first (the canvas: its camera goes home), a dialog is open (the keyboard help, the
   *  palette: Escape is the dialog's, which closes), a node's card is open (the card is closed first, with its own ×)
   *  or the focus is in a field (a search clears) */
  function onkeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
    const at = e.target as HTMLElement | null
    if (e.key === 'Escape') {
      if (at?.closest?.('dialog') || document.querySelector('dialog[open]')) return
      if ((view && view.state().picked !== null) || textField(at)) return
      e.preventDefault()
      onexit()
      return
    }
    if (e.key !== ' ' || !view) return
    if (at?.closest?.('input, textarea, select, button, a, [contenteditable], [role=slider], [role=separator], [role=tab], [role=radio]')) return
    e.preventDefault()
    if (view.state().playing) view.pause()
    else view.play()
  }
</script>

<svelte:window {onkeydown} />
<div class="zen" data-testid="zen">
  {#if api || failed}
    <header class="zen-head lg-glass" data-testid="zen-head">
      <h1 class="zen-title" tabindex="-1" bind:this={heading}>{title}</h1>
      <span class="zen-mode">Zen mode</span>
      <span class="zen-gap"></span>
      <button type="button" class="zen-exit" data-testid="zen-exit" onclick={onexit}>Exit Zen</button>
    </header>
    <div class="zen-notes">{@render notes()}</div>
    <div class="zen-body" style:grid-template-columns="minmax(0, 1fr) auto {(open ? knobsW : PANEL.rail) + EDGE}px">
      <div class="zen-net" data-testid="zen-net" data-laid={laid ? 'true' : 'false'}>
        <div class="zen-host" bind:this={host}></div>
        {#if flowWhy && !failed}<p class="zen-flow-why" role="status" data-testid="zen-flow-why">{flowWhy}</p>{/if}
        {#if failed}
          <p class="zen-wait" role="alert">{failed}</p>
        {:else if !graph}
          <p class="zen-wait" role="status">The run has no knobs.json, so there is no network to show.</p>
        {:else if !doc}
          <p class="zen-wait" role="status">{waiting}</p>
        {/if}
      </div>
      {#if open}
        <div class="zen-split">
          <Splitter orientation="vertical" bind:value={knobsW} min={PANEL.knobsMin} max={PANEL.knobsMax} initial={DEFAULT_SIZES.knobsWidth} label="Knobs panel width" invert testid="split-knobs" controls="explore-knobs" oncommit={onsizes} />
        </div>
      {/if}
      <div class="zen-side" style:padding-right="{EDGE}px">{@render panel(open, (v) => (open = v), true)}</div>
    </div>
  {:else}
    <p class="zen-wait" role="status">Opening Zen mode…</p>
  {/if}
</div>

<style>
  .zen { position: relative; flex: 1; min-height: 0; display: grid; grid-template-rows: auto auto minmax(0, 1fr); }
  .zen-head { display: flex; align-items: center; gap: 10px; margin: 12px 14px 0; padding: 4px 5px 4px 14px; }
  .zen-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.3; }
  .zen-title:focus { outline: none; }
  .zen-mode { color: var(--t2); font-size: 12px; }
  .zen-gap { flex: 1; }
  .zen-body { display: grid; min-height: 0; }
  .zen-net { grid-column: 1; position: relative; min-width: 0; min-height: 0; }
  .zen-host { position: absolute; inset: 0; }
  .zen-split { grid-column: 2; display: flex; padding: 14px 0; }
  .zen-side { grid-column: 3; display: flex; flex-direction: column; min-height: 0; padding: 14px 0; }
  .zen-flow-why { position: absolute; right: 14px; top: 66px; max-width: 300px; margin: 0; padding: 8px 11px; font-size: 12px; color: var(--t2); background: var(--glass, rgba(10, 14, 24, 0.7)); border-radius: 10px; }
  .zen-wait { position: absolute; inset: 0; margin: auto; height: fit-content; text-align: center; color: var(--t2); font-size: 13px; }
</style>
