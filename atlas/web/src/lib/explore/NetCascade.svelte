<script lang="ts">
  // The network band in Cascade (graph.ts cascadeLayout): lanes Kinases | Sites | TF activity | mRNA | Protein, left to
  // right, each node a tile with its label and a sparkline of as fitted (solid) and your change (dashed) with the
  // playhead; change points tick as fitted from the sparkline's foot, your change from its top. The SVG is drawn for a
  // layout and its results; the time t changes attributes only (netFrame.ts). A node your change moves has a halo and
  // ▲ or ▼, its numbers only in the hover card. Colours are the atlas's tokens (atlas.css), so Slate and Midnight draw
  // one layout. The drawing is the layout 1 px to 1 px with a margin of PAD (netFrame.ts) on every side, under a 20 px
  // row of lane titles that stays on top when the band around it scrolls. Hover, pick and the cards: netView.svelte.ts.
  import { LANES } from './graph'
  import NetEdgeCard from './NetEdgeCard.svelte'
  import NetEdges from './NetEdges.svelte'
  import NetNode from './NetNode.svelte'
  import NetNodeCard from './NetNodeCard.svelte'
  import { curveRange, nodeId, PAD, SPARK_SCALE, sparkArea, sparkPath, tickXs, tickY, type NetProps } from './netFrame'
  import { NetView } from './netView.svelte'

  const props: NetProps = $props()
  const uid = $props.id()
  const view = new NetView(() => props, 'cascade', uid)

  const laneWidth = $derived(props.layout.width / LANES.length)

  /** by node key: its sparkline on the range of both curves, and the x of its change points; absent: no curve */
  const sparks = $derived.by(() => {
    const { changepoints } = props
    // on the page's scale (scale.ts): the same times as the engine's results
    const fitted = props.scaled?.fitted ?? props.fitted, changed = props.scaled ? props.scaled.changed : props.changed
    const t0 = fitted.times[0], t1 = fitted.times[fitted.times.length - 1]
    return new Map(view.nodes.flatMap(({ n, box }) => {
      const range = curveRange(n, fitted, changed)
      if (!range || n.sbml_id === null) return []
      const a = sparkArea(box), fs = fitted.series.get(n.sbml_id), cs = changed?.series.get(n.sbml_id)
      return [[n.key, {
        fit: fs ? sparkPath(fitted.times, fs, a, t0, t1, range[0], range[1]) : '',
        chg: changed && cs ? sparkPath(changed.times, cs, a, t0, t1, range[0], range[1]) : '',
        ticks: [
          ...tickXs(changepoints?.get(`${n.key}:fitted`), fitted, a, t0, t1).map((x) => ({ x, curve: 'fitted' as const })),
          ...tickXs(changepoints?.get(`${n.key}:changed`), changed, a, t0, t1).map((x) => ({ x, curve: 'changed' as const })),
        ],
      }]] as const
    }))
  })
</script>

<div class="net-band cascade" style:width="{view.W}px" data-testid="net-cascade">
  <div class="lanes" aria-hidden="true" style:padding-left="{PAD}px">
    {#each LANES as l (l.kind)}<span style:width="{laneWidth}px">{l.title}</span>{/each}
  </div>
  <div class="net-stage" bind:this={view.stage} style:height="{view.H}px">
    <svg bind:this={view.svg} width={view.W} height={view.H} viewBox="0 0 {view.W} {view.H}" role="group" aria-label="Network, Cascade: {view.nodes.length} nodes, {view.edges.length} edges">
      <rect class="net-bg" width={view.W} height={view.H} />
      <g transform="translate({PAD} {PAD})">
        {#each LANES as l, i (l.kind)}
          {#if i % 2}<rect class="stripe" x={i * laneWidth} y={-PAD} width={laneWidth} height={view.H} />{/if}
        {/each}
        <NetEdges {view} />
        {#each view.nodes as { n, i, box } (n.key)}
          {@const s = sparks.get(n.key)}
          {@const a = sparkArea(box)}
          <NetNode {view} {n} {i} {box}>
            <rect id={nodeId(view.p, i, 'halo')} class="net-halo" x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8} rx="12" visibility="hidden" />
            <rect class="tile" x={box.x} y={box.y} width={box.w} height={box.h} rx="8" />
            <text class="net-label" x={box.x + 6} y={box.y + 15}>{box.text}</text>
            {#if s}
              <g transform="scale({1 / SPARK_SCALE})">
                <path class="fit" d={s.fit} />
                <path class="chg" d={s.chg} />
              </g>
              {#each s.ticks as { x, curve }, k (k)}
                {@const [y1, y2] = tickY(a, curve)}
                <line class="tick {curve}" x1={x} x2={x} {y1} {y2} />
              {/each}
            {:else}
              <text class="none" x={a.x} y={a.y + a.h / 2 + 3}>no value</text>
            {/if}
            <line id={nodeId(view.p, i, 'head')} class="head" y1={a.y} y2={a.y + a.h} visibility="hidden" />
          </NetNode>
        {/each}
      </g>
    </svg>
    {#if view.nodeHover}
      <NetNodeCard card={view.nodeHover.card} place={view.nodeHover.place} id={view.cardId} />
    {/if}
    {#if view.edgeHover}
      <NetEdgeCard edge={view.edgeHover.edge} from={view.edgeHover.from} to={view.edgeHover.to} rows={view.edgeHover.rows} place={view.edgeHover.place} />
    {/if}
  </div>
</div>

<style>
  .lanes { display: flex; position: sticky; top: 0; z-index: 2; height: 20px; background: var(--atlas-net-bg); }
  .lanes span { text-align: center; font-size: 11px; font-weight: 700; line-height: 20px; color: var(--atlas-ink-3); }
  .lanes span:nth-child(even) { background: var(--atlas-surface-2); }
  .stripe { fill: var(--atlas-surface-2); }
  .tile { fill: var(--atlas-surface); stroke: var(--atlas-border-strong); stroke-width: 1; }
  :global(.net-node:hover) .tile, :global(.net-node:focus-visible) .tile { stroke: var(--atlas-accent); stroke-width: 2; }
  .none { font-size: 10px; fill: var(--atlas-ink-3); }
  /* the sparklines are drawn under scale(1 / SPARK_SCALE): 10 units to the px */
  .fit { fill: none; stroke: var(--atlas-ink-3); stroke-width: 12; }
  .chg { fill: none; stroke: var(--atlas-change); stroke-width: 15; stroke-dasharray: 40 20; }
  .tick { stroke-width: 1.2; }
  .tick.fitted { stroke: var(--atlas-ink-3); }
  .tick.changed { stroke: var(--atlas-change); }
  .head { stroke: var(--atlas-accent); stroke-width: 1; }
</style>
