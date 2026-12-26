<script lang="ts">
  // The Explorer's curves: the entity strip (name, kind, accession, the picker; the cards of the chosen entity, of
  // what your change moves, or of every node), a line of switches ("Show where the dynamics change": each curve's
  // change points, changes.ts, with their legend under the line; Similar: top k, SimilarControls.svelte, its matches
  // drawn on the cards), and the cards (CurveCard.svelte). Folded, one bar. The top-k search (SimilarTopK.svelte) stays
  // mounted while the curves are folded: the band keeps its bright nodes.
  import type { Atlas } from '../data/atlas'
  import type { Entity } from '../data/types'
  import { ENGINE_LABEL } from '../engine/engine'
  import { searchEntities, type CardCurves, type CurveView, type ModelEntity } from './cards'
  import { cpKey, legendCurves, legendWords, type CurveName, type Mark } from './changes'
  import CurveCard from './CurveCard.svelte'
  import type { Distance } from './distance'
  import { PANEL } from './panels'
  import SimilarControls from './SimilarControls.svelte'
  import SimilarTopK from './SimilarTopK.svelte'
  import type { SimFound } from './topk'
  import type { MatchSource } from './url'
  import type { SimPool } from './url'

  let { open, ontoggle, entities, entity, onentity, view, onview, cards, empty, t, t0, t1, timeUnit, ptm, onptm, phase, chips = null, drawn = '', cp = false, oncp = () => {}, marks = null, delta = false, cpWhy = null, similar = null, logUnit = null, logy = false }: {
    open: boolean
    ontoggle: () => void
    entities: ModelEntity[]
    entity: ModelEntity | null
    onentity: (key: string) => void
    view: CurveView
    onview: (v: CurveView) => void
    cards: CardCurves[]
    /** why there is no card */
    empty: string
    t: number
    t0: number
    t1: number
    timeUnit: string | null
    /** the derived (ptmcurve) chip is on */
    ptm: boolean
    onptm: (on: boolean) => void
    /** the model is opening, runs here (your change is simulated), or does not run here (stored curves only) */
    phase: 'opening' | 'runs' | 'unavailable'
    /** each card's distance chip (distance.ts), by the card's key */
    chips?: ((card: CardCurves) => { fitted: Distance | null; changed: Distance | null } | null) | null
    /** the scenario whose simulation the cards draw (its share-link text; empty: none) */
    drawn?: string
    /** "Show where the dynamics change" is ticked (the link's cp=1) */
    cp?: boolean
    oncp?: (on: boolean) => void
    /** the change points of the cards' curves (changes.ts), keyed <node key>:<curve>; null while they are found */
    marks?: ReadonlyMap<string, readonly Mark[]> | null
    /** the dose response's Δ view is on: the cards draw no change points */
    delta?: boolean
    /** why no change point could be found here */
    cpWhy?: string | null
    /** Similar: top k (SimilarTopK.svelte, SimilarControls.svelte): the snapshot, the run, the link's sim and how to
     *  change it, the export's entities (to name the matches), the band's nodes with their entity, a model's Explorer at
     *  an entity, the change that may be searched live (SimilarTopK's `change`), and where the band's bright nodes go;
     *  null: no control (nothing to search) */
    similar?: {
      atlas: Atlas
      run: { runId: string; studyKey: string }
      sim: { k: number; pool: SimPool } | null
      onsim: (next: { k: number; pool: SimPool } | null) => void
      entities: Entity[]
      nodes: { key: string; entityId: string | null; entityKind: string | null }[]
      linkTo: (runId: string, entity: string) => string
      change: string | null
      onbright: (nodes: ReadonlySet<string> | null) => void
      onsources: (sources: MatchSource[]) => void
    } | null
    /** log x: the unit t₁ (CurveCard.svelte); null: linear */
    logUnit?: number | null
    /** log y (CurveCard.svelte) */
    logy?: boolean
  } = $props()
  /** the cards' similar curves, as SimilarTopK found them; null: off */
  let simFound = $state.raw<SimFound | null>(null)

  let picking = $state(false)
  let query = $state('')
  let active = $state(0)
  let search: HTMLInputElement | undefined = $state()
  let picker: HTMLElement | undefined = $state()
  let pickerButton: HTMLButtonElement | undefined = $state()
  const found = $derived(searchEntities(entities, query))
  const KIND_OF: Record<string, string> = { kinase: 'kinase activity', tf: 'TF activity', site: 'site', mrna: 'mRNA', protein: 'protein' }
  const summary = (e: ModelEntity) => {
    const sites = e.nodes.filter((n) => n.startsWith('site:')).length
    const rest = e.nodes.filter((n) => !n.startsWith('site:')).map((n) => KIND_OF[n.slice(0, n.indexOf(':'))])
    return [sites ? `${sites} site${sites === 1 ? '' : 's'}` : '', ...rest].filter(Boolean).join(', ')
  }
  function openPicker() {
    picking = !picking
    query = ''
    active = 0
    if (picking) queueMicrotask(() => search?.focus())
  }
  /** the list closed, the focus back on Entity ▾ (never left on the page, where Space would play) */
  function close() {
    picking = false
    pickerButton?.focus()
  }
  function choose(e: ModelEntity) {
    close()
    onentity(e.key)
  }
  function keys(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') active = Math.min(active + 1, found.length - 1)
    else if (e.key === 'ArrowUp') active = Math.max(active - 1, 0)
    else if (e.key === 'Enter' && found[active]) choose(found[active])
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
  }
  function outside(e: PointerEvent) {
    if (picking && picker && !picker.contains(e.target as Node)) picking = false
  }

  /** each card's change points, while they are shown */
  const marksOf = (key: string) => (cp && marks ? { fitted: marks.get(cpKey(key, 'fitted')) ?? [], changed: marks.get(cpKey(key, 'changed')) ?? [], measured: marks.get(cpKey(key, 'measured')) ?? [] } : null)
  /** the legend of the marks: one entry per curve the cards draw (none in the Δ view) */
  const cpLegend = $derived<CurveName[]>(
    cp && !delta ? legendCurves(cards) : [],
  )

  /** the model's phase in words. Its place on the header's line keeps the room of the longest of them (.phase): the
   *  line wraps the same way while the model opens as once it runs, so the cards (the panel less its header) keep their
   *  size when the engine answers, and the curves first drawn are not drawn again a frame later at another height */
  const PHASE_WORDS = { opening: 'opening the model…', runs: `your change: ${ENGINE_LABEL}`, unavailable: 'the model does not run here: the stored trajectories only' } as const
  const phaseRoom = $derived((['opening', 'runs', 'unavailable'] as const).filter((p) => p !== phase).map((p) => PHASE_WORDS[p]))

  let areaH = $state(0)
  const rowH = $derived(Math.max(220, Math.floor((areaH - 12 - 10) / 2)))
</script>

<svelte:window onpointerdown={outside} />

{#if similar}
  <SimilarTopK
    atlas={similar.atlas} run={similar.run} sim={similar.sim} entities={similar.entities} nodes={similar.nodes} linkTo={similar.linkTo} change={similar.change}
    onbright={similar.onbright} onsources={similar.onsources} {cards} {timeUnit} {delta} onresult={(r) => (simFound = r)}
  />
{/if}

<section class="curves" class:folded={!open} data-testid="curves" data-drawn={drawn} aria-label="Curves" id="explore-curves" style:--bar="{PANEL.bar}px">
  {#if !open}
    <div class="bar">
      <button type="button" class="fold ghost" aria-expanded="false" aria-controls="explore-curves" data-testid="plots-toggle" onclick={ontoggle}>▸ Curves</button>
      {#if entity}<span class="muted">{entity.name} · {cards.length} card{cards.length === 1 ? '' : 's'}</span>{/if}
    </div>
  {:else}
    <div class="strip" data-testid="entity-strip">
      <button type="button" class="fold ghost" aria-expanded="true" aria-controls="explore-curves" aria-label="Hide the curves" title="Hide the curves" data-testid="plots-toggle" onclick={ontoggle}>▾</button>
      {#if entity}
        <b class="name" data-testid="entity-name">{entity.name}</b>
        <span class="muted">{entity.kind}{entity.tf ? ' (and a TF)' : ''} · {entity.accession ? `accession ${entity.accession}` : 'no accession in the export'} · {summary(entity)}</span>
      {/if}
      <span class="pick" bind:this={picker}>
        <button type="button" class="tonal picker" bind:this={pickerButton} aria-haspopup="listbox" aria-expanded={picking} data-testid="entity-picker" onclick={openPicker}>Entity ▾</button>
        {#if picking}
          <!-- a combobox: the input controls the listbox of the model's entities, expanded while it has an option -->
          <div class="popover">
            <input
              bind:this={search} bind:value={query} type="search" role="combobox" placeholder="Name, id or accession" aria-label="Find an entity of the model"
              aria-autocomplete="list" aria-expanded={found.length > 0} aria-controls="entity-list" aria-activedescendant={found[active] ? `entity-opt-${active}` : undefined}
              aria-describedby={found.length ? undefined : 'entity-none'} data-testid="entity-search" onkeydown={keys} oninput={() => (active = 0)}
            />
            <ul role="listbox" id="entity-list" aria-label="Entities of the model" hidden={!found.length} data-scroll-panel>
              {#each found as e, i (e.key)}
                <li role="option" id="entity-opt-{i}" tabindex="-1" aria-selected={e.key === entity?.key} class:active={i === active} onclick={() => choose(e)} onkeydown={(ev) => ev.key === 'Enter' && choose(e)}>
                  <b>{e.name}</b> <span class="muted">{e.kind} · {e.accession ?? e.id} · {summary(e)}</span>
                </li>
              {/each}
            </ul>
            {#if !found.length}
              <p class="muted none" id="entity-none" data-testid="entity-none">No entity of the model matches.</p>
            {/if}
          </div>
        {/if}
      </span>
      <span class="seg views" role="group" aria-label="Cards">
        {#each [['chosen', 'Chosen'], ['changed', 'Changed'], ['all', 'All']] as const as [v, label] (v)}
          <button type="button" aria-pressed={view === v} onclick={() => onview(v)}>{label}</button>
        {/each}
      </span>
    </div>
    <div class="line">
      <span class="phase" class:change={phase === 'runs'} data-room-a={phaseRoom[0]} data-room-b={phaseRoom[1]}><span>{PHASE_WORDS[phase]}</span></span>
      <label class="chip-toggle"><input type="checkbox" checked={ptm} onchange={(e) => onptm(e.currentTarget.checked)} data-testid="derived-toggle" /> derived (ptmcurve)</label>
      <span class="later">
        {#if similar}<SimilarControls sim={similar.sim} onsim={similar.onsim} />{/if}
        <label class="cp-toggle"><input type="checkbox" checked={cp} onchange={(e) => oncp(e.currentTarget.checked)} data-testid="cp-toggle" /> Show where the dynamics change</label>
      </span>
    </div>
    {#if cpLegend.length}
      <ul class="cp-legend" data-testid="cp-legend">
        {#each cpLegend as c (c)}
          <li>
            {#if c === 'measured'}
              <svg width="30" height="12" aria-hidden="true"><line class="l-span" x1="4" x2="26" y1="6" y2="6" /><line class="l-cap" x1="4" x2="4" y1="2.5" y2="9.5" /><line class="l-cap" x1="26" x2="26" y1="2.5" y2="9.5" /></svg>
            {:else}
              <svg width="10" height="16" aria-hidden="true"><line class="l-{c}" x1="5" x2="5" y1="2" y2="14" /></svg>
            {/if}
            {legendWords(c)}
          </li>
        {/each}
      </ul>
    {/if}
    {#if cp && cpWhy}<p class="cp-why" role="status">{cpWhy}</p>{/if}
    {#if similar?.sim && simFound?.why}<p class="cp-why" role="status" data-testid="sim-why">{simFound.why}</p>{/if}
    <!-- a scroll region the keyboard can reach (it scrolls when the cards are taller than the panel) -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="cards" role="region" aria-label="Curve cards" tabindex="0" data-scroll-panel bind:clientHeight={areaH}>
      {#each cards as card (card.key)}
        <CurveCard {card} {t} {t0} {t1} {timeUnit} height={rowH} chip={chips?.(card) ?? null} marks={marksOf(card.key)} similar={similar?.sim ? (simFound?.cards.get(card.key) ?? null) : null} {logUnit} {logy} />
      {:else}
        <p class="empty" role="status">{empty}</p>
      {/each}
    </div>
  {/if}
</section>

<style>
  .curves { display: flex; flex-direction: column; min-height: 0; min-width: 0; flex: 1; }
  .curves.folded { flex: none; height: var(--bar); }
  .bar { display: flex; align-items: center; gap: 10px; height: var(--bar); box-sizing: border-box; padding: 0 12px; border-top: 1px solid var(--atlas-border); background: var(--atlas-surface); font-size: var(--pkv-text-sm); }
  .fold { padding: 2px 8px; font-weight: 700; color: var(--atlas-ink); }
  .strip { display: flex; align-items: center; gap: 10px; margin: 10px 12px 0; padding: 6px 10px; background: var(--atlas-surface); border: 1px solid var(--atlas-border); border-radius: 12px; min-width: 0; }
  .name { font-size: 1.05rem; }
  .strip > .muted { font-size: var(--pkv-text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .pick { position: relative; }
  .tonal { padding: 4px 10px; }
  .picker { white-space: nowrap; }
  .popover { position: absolute; top: calc(100% + 4px); left: 0; z-index: 20; width: 360px; background: var(--atlas-surface); border: 1px solid var(--atlas-border-strong); border-radius: 10px; box-shadow: var(--pkv-shadow-pop); padding: 6px; }
  .popover input { width: 100%; box-sizing: border-box; }
  .popover ul { list-style: none; margin: 6px 0 0; padding: 0; max-height: 280px; overflow-y: auto; }
  .popover li { padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: var(--pkv-text-sm); }
  .popover li.active, .popover li:hover { background: var(--atlas-accent-soft); }
  /* on the soft fill the third ink falls under 4.5:1 in Slate: the second */
  .popover li.active .muted, .popover li:hover .muted { color: var(--atlas-ink-2); }
  .popover .none { margin: 6px 8px; font-size: var(--pkv-text-sm); }
  .views { margin-left: auto; }
  /* it wraps where the panel is narrow (no switch or word is cut) */
  .line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin: 6px 12px 0; font-size: var(--pkv-text-xs); color: var(--atlas-ink-2); min-width: 0; }
  .line > label { white-space: nowrap; }
  .line .change { color: var(--atlas-change); }
  /* the phase's words, over the two it is not (hidden: no reader reads them, and they are no text of the page): its
     place is as wide as the longest of the three, and as tall where the line is narrow */
  .phase { display: inline-grid; }
  .phase > span, .phase::before, .phase::after { grid-area: 1 / 1; }
  .phase::before { content: attr(data-room-a); visibility: hidden; }
  .phase::after { content: attr(data-room-b); visibility: hidden; }
  .chip-toggle { display: inline-flex; align-items: center; gap: 4px; border: 1px dashed var(--atlas-border-strong); border-radius: 999px; padding: 1px 8px; }
  .later { margin-left: auto; display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
  .cp-toggle { display: inline-flex; align-items: center; gap: 4px; }
  .cp-legend { display: flex; flex-wrap: wrap; gap: 2px 16px; margin: 4px 12px 0; padding: 0; list-style: none; font-size: var(--pkv-text-xs); color: var(--atlas-ink-2); }
  .cp-legend li { display: inline-flex; align-items: center; gap: 5px; }
  .l-fitted { stroke: var(--atlas-ink); stroke-width: 2.6; }
  .l-changed { stroke: var(--atlas-change); stroke-width: 2.6; stroke-dasharray: 4 2.5; }
  .l-span { stroke: var(--atlas-ink); stroke-width: 1.6; stroke-dasharray: 1.5 2.5; }
  .l-cap { stroke: var(--atlas-ink); stroke-width: 1.6; }
  .cp-why { margin: 4px 12px 0; font-size: var(--pkv-text-xs); color: var(--atlas-ink-2); }
  .cards:focus-visible { outline: 2px solid var(--atlas-accent); outline-offset: -2px; }
  /* each row as tall as its tallest card (a card is at least rowH, so two rows fill the panel): an auto row would only
     take what the panel has left and cut a taller card off under the next */
  .cards { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: max-content; gap: 10px; padding: 10px 12px 12px; align-content: start; }
  .cards .empty { grid-column: 1 / -1; }
</style>
