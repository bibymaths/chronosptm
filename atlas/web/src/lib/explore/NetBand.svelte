<script lang="ts">
  // The Explorer's network band: a bar (▸ Network, Cascade | SBGN, how many changes, "Show where the dynamics change")
  // and when open a legend, over the drawing (NetCascade.svelte or NetSbgn.svelte), laid out for the band's own size:
  // the layout plus PAD on every side, and in Cascade the 20 px row of lane titles. Closed, the bar alone. Change points
  // (changes.ts) tick Cascade's sparklines: as fitted's stand on the foot, your change's hang from the top. With Similar:
  // top k (the curves' SimilarTopK.svelte), the nodes it names stay bright and the rest is dimmed (`dim`), said in the
  // legend.
  import Info from '../ui/Info.svelte'
  import { ENGINE_LABEL } from '../engine/engine'
  import type { SimResult } from '../engine/types'
  import type { Change } from '../wasm/changepoints'
  import { legendWords } from './changes'
  import type { EvidenceLookup } from './evidence'
  import { cascadeLayout, sbgnLayout, type Graph } from './graph'
  import NetCascade from './NetCascade.svelte'
  import { PAD, type NetProps, type NetStyle, type ScaledCurves, type Tolerance } from './netFrame'
  import NetSbgn from './NetSbgn.svelte'
  import { PANEL } from './panels'

  let { open, height, fill, style, changes, graph, fitted, fittedFrom, changed, scaled = null, t, tolerance, evidence, timeUnit, measuredAt, waiting, ontoggle, onstyle, cp = false, oncp = () => {}, changepoints = null, dim, dimWords = null }: {
    open: boolean
    /** the open band's height in px, its bar included (ignored when `fill`) */
    height: number
    /** the curves are folded: the band takes the column's height */
    fill: boolean
    style: NetStyle
    /** how many changes the scenario has */
    changes: number
    graph: Graph | null
    fitted: SimResult | null
    fittedFrom: 'simulated' | 'stored'
    changed: SimResult | null
    /** as fitted and your change on the page's scale (cards.ts scaledCurves): the sparklines, levels and the node
     *  card's numbers; without it, the engine's amounts */
    scaled?: ScaledCurves | null
    t: number
    tolerance: Tolerance
    evidence: EvidenceLookup
    timeUnit: string | null
    measuredAt?: NetProps['measuredAt']
    /** why there is nothing to draw yet, or at all */
    waiting: string
    ontoggle: () => void
    onstyle: (s: NetStyle) => void
    /** "Show where the dynamics change" is ticked (the link's cp=1, shared with the curves' tickbox) */
    cp?: boolean
    oncp?: (on: boolean) => void
    /** the model curves' change points, keyed <node key>:fitted | changed; their indices are the results' */
    changepoints?: ReadonlyMap<string, readonly Change[]> | null
    /** node keys drawn dim (Similar: top k keeps its nodes bright); absent: none */
    dim?: ReadonlySet<string>
    /** what the dimming means, for the legend */
    dimWords?: string | null
  } = $props()

  let bodyW = $state(0)
  let bodyH = $state(0)
  const LANE_ROW = 20
  const layout = $derived.by(() => {
    if (!graph || bodyW <= 0 || bodyH <= 0) return null
    const size = { width: Math.max(200, bodyW - 2 * PAD), height: Math.max(80, bodyH - 2 * PAD - (style === 'cascade' ? LANE_ROW : 0)) }
    return style === 'cascade' ? cascadeLayout(graph, size) : sbgnLayout(graph, size)
  })
  /** the page's scale in the legend's words: where a curve is a fold change, it is on this */
  const scaleName = $derived(scaled?.name ?? '')
  const count = $derived(changes === 0 ? 'no change' : `${changes} change${changes === 1 ? '' : 's'}`)
</script>

<section class="band" class:open class:fill={open && fill} style:height={open && !fill ? `${height}px` : undefined} style:--bar="{PANEL.bar}px" data-testid="net-band" id="explore-band" aria-label="Network">
  <div class="bar">
    <button type="button" class="fold ghost" aria-expanded={open} aria-controls="explore-band" data-testid="net-toggle" onclick={ontoggle}>{open ? '▾' : '▸'} Network</button>
    <span class="seg" role="group" aria-label="Network style">
      <button type="button" aria-pressed={style === 'cascade'} onclick={() => onstyle('cascade')}>Cascade</button>
      <button type="button" aria-pressed={style === 'sbgn'} onclick={() => onstyle('sbgn')}>SBGN</button>
    </span>
    <span class="count" class:some={changes > 0} data-testid="net-changes">{count}</span>
    <!-- one tickbox for the page (the curves' line holds it); here only while the curves are hidden -->
    {#if fill}<label class="cp-toggle"><input type="checkbox" checked={cp} onchange={(e) => oncp(e.currentTarget.checked)} data-testid="net-cp-toggle" /> Show where the dynamics change</label>{/if}
    {#if open}
      <!-- the legend in short on the bar (each line named); in full, with the engine, the scale and the marks, under ⓘ -->
      <span class="key" data-testid="net-key">
        <span><svg width="16" height="8" aria-hidden="true"><line x1="1" x2="15" y1="4" y2="4" class="l-fit" /></svg>as fitted</span>
        {#if fittedFrom === 'simulated'}<span><svg width="16" height="8" aria-hidden="true"><line x1="1" x2="15" y1="4" y2="4" class="l-chg" /></svg>your change</span>{/if}
        {#if dim && dimWords}<span class="sim" data-testid="net-sim">{dimWords}</span>{/if}
        <Info label="About the network's drawing" testid="net-info">
          <span class="legend" data-testid="net-legend">
      <span><svg width="18" height="8" aria-hidden="true"><line x1="1" x2="17" y1="4" y2="4" class="l-fit" /></svg>as fitted{fittedFrom === 'stored' ? ', stored trajectories' : ''}</span>
      {#if fittedFrom === 'simulated'}
        <span><svg width="18" height="8" aria-hidden="true"><line x1="1" x2="17" y1="4" y2="4" class="l-chg" /></svg>your change</span>
        <span class="muted">both {ENGINE_LABEL}</span>
      {/if}
      <span><svg width="8" height="12" aria-hidden="true"><line x1="4" x2="4" y1="0" y2="12" class="l-head" /></svg>playhead</span>
      {#if fittedFrom === 'simulated'}<span><span class="up">▲</span><span class="down">▼</span> higher / lower than as fitted</span>{/if}
      {#if scaled}<span class="muted" data-testid="net-scale">on {scaleName}</span>{/if}
      {#if cp && style === 'cascade'}
        <span data-testid="net-cp-legend"><svg width="8" height="12" aria-hidden="true"><line x1="1" x2="7" y1="11.5" y2="11.5" class="l-base" /><line x1="4" x2="4" y1="6" y2="11.5" class="l-cpf" /></svg>{legendWords('fitted')}</span>
        {#if changed}<span data-testid="net-cp-legend"><svg width="8" height="12" aria-hidden="true"><line x1="1" x2="7" y1="0.5" y2="0.5" class="l-base" /><line x1="4" x2="4" y1="0.5" y2="6" class="l-cpc" /></svg>{legendWords('changed')}</span>{/if}
      {:else if cp}
        <span class="muted">change points are ticked in Cascade</span>
      {/if}
    </span>
        </Info>
      </span>
    {/if}
  </div>
  {#if open}
    <div class="body" data-testid="net-scroll" data-scroll-panel bind:clientWidth={bodyW} bind:clientHeight={bodyH}>
      {#if layout && graph && fitted}
        {#if style === 'cascade'}
          <NetCascade {graph} {layout} {fitted} {changed} {scaled} {t} {tolerance} {evidence} {timeUnit} {measuredAt} {dim} changepoints={cp ? (changepoints ?? undefined) : undefined} />
        {:else}
          <NetSbgn {graph} {layout} {fitted} {changed} {scaled} {t} {tolerance} {evidence} {timeUnit} {measuredAt} {dim} />
        {/if}
      {:else}
        <p class="wait muted" role="status">{waiting}</p>
      {/if}
    </div>
  {/if}
</section>

<style>
  .band { display: flex; flex-direction: column; flex: none; min-height: 0; min-width: 0; height: var(--bar); background: var(--atlas-surface); border-bottom: 1px solid var(--atlas-border); }
  .band.fill { flex: 1; height: auto; }
  .bar { display: flex; align-items: center; gap: 10px; flex: none; height: var(--bar); box-sizing: border-box; padding: 0 12px; font-size: var(--pkv-text-sm); }
  .fold { padding: 2px 8px; font-weight: 700; color: var(--atlas-ink); }
  .seg > button { padding: 2px 10px; }
  .count { color: var(--atlas-ink-2); }
  .count.some { color: var(--atlas-change); font-weight: 700; }
  .bar > * { flex: none; white-space: nowrap; }
  /* the full legend, under ⓘ: one entry a line */
  .legend { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
  .legend > :global(span) { display: inline-flex; align-items: center; gap: 4px; }
  /* the short key, at the bar's end; the dimming's words wrap where the bar is narrow */
  .bar > .key { margin-left: auto; flex: 0 1 auto; min-width: 0; display: inline-flex; align-items: center; gap: 4px 12px; flex-wrap: wrap; justify-content: flex-end; font-size: var(--pkv-text-xs); color: var(--atlas-ink-2); white-space: normal; }
  .key > span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
  .key > span.sim { white-space: normal; }
  /* in the small size: where the bar is narrow its words go on two lines, inside the bar, never cut */
  .bar > .cp-toggle { flex: 0 1 auto; min-width: 0; display: inline-flex; align-items: center; gap: 4px; color: var(--atlas-ink-2); font-size: var(--pkv-text-xs); white-space: normal; line-height: 1.15; }
  .l-base { stroke: var(--atlas-border-strong); stroke-width: 1; }
  .l-cpf { stroke: var(--atlas-ink-3); stroke-width: 1.2; }
  .l-cpc { stroke: var(--atlas-change); stroke-width: 1.2; }
  .l-fit { stroke: var(--atlas-ink-3); stroke-width: 1.6; }
  .l-chg { stroke: var(--atlas-change); stroke-width: 1.8; stroke-dasharray: 4 2; }
  .l-head { stroke: var(--atlas-accent); stroke-width: 1.2; }
  .up { color: var(--atlas-up); }
  .down { color: var(--atlas-down); }
  .body { flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable; background: var(--atlas-net-bg); }
  .wait { margin: 12px; }
</style>
