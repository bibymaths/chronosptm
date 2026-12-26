<script lang="ts">
  // The network band in SBGN Activity Flow glyphs (graph.ts sbgnLayout): kinases and TF activities as activity boxes,
  // proteins as macromolecules, mRNA as nucleic acid features, sites as ellipses over their protein; positive influence
  // an open arrow, negative a bar. A glyph's level bar (a site's ring) shows its value at t on the range of both
  // curves, over a track shown only where there is a value, so no value never looks like a level at its least; a
  // constant curve is half full. The SVG is drawn for a layout and its results; the time t changes attributes only
  // (netFrame.ts). A node your change moves has a halo and ▲ or ▼, its numbers only in the hover card. Colours are the
  // atlas's tokens (atlas.css), so Slate and Midnight draw one layout. The drawing is the layout 1 px to 1 px with a
  // margin of PAD (netFrame.ts) on every side; the band around it scrolls. Change points are ticked on Cascade's
  // sparklines only (SBGN draws no curve). Hover, pick and the cards: netView.svelte.ts.
  import type { Box } from './graph'
  import NetEdgeCard from './NetEdgeCard.svelte'
  import NetEdges from './NetEdges.svelte'
  import NetNode from './NetNode.svelte'
  import NetNodeCard from './NetNodeCard.svelte'
  import { levelBar, nodeId, PAD, ringPath, type NetProps } from './netFrame'
  import { NetView } from './netView.svelte'

  const props: NetProps = $props()
  const uid = $props.id()
  const view = new NetView(() => props, 'sbgn', uid)

  /** the corner radius of a glyph: an activity box is square, a macromolecule rounded */
  const RX: Record<string, number> = { kinase: 3, tf: 3, protein: 10, mrna: 8 }
  /** a nucleic acid feature: square on top, rounded at the foot */
  const nucleic = (b: Box, r = 8) =>
    `M ${b.x} ${b.y} h ${b.w} v ${b.h - r} a ${r} ${r} 0 0 1 ${-r} ${r} h ${-(b.w - 2 * r)} a ${r} ${r} 0 0 1 ${-r} ${-r} Z`
</script>

<div class="net-band sbgn" style:width="{view.W}px" data-testid="net-sbgn">
  <div class="net-stage" bind:this={view.stage} style:height="{view.H}px">
    <svg bind:this={view.svg} width={view.W} height={view.H} viewBox="0 0 {view.W} {view.H}" role="group" aria-label="Network, SBGN: {view.nodes.length} nodes, {view.edges.length} edges">
      <defs>
        <linearGradient id="{view.p}-lv" x1="0" x2="1"><stop class="lv1" offset="0" /><stop class="lv2" offset="1" /></linearGradient>
      </defs>
      <rect class="net-bg" width={view.W} height={view.H} />
      <g transform="translate({PAD} {PAD})">
        <NetEdges {view} />
        {#each view.nodes as { n, i, box } (n.key)}
          {@const cx = box.x + box.w / 2}
          {@const cy = box.y + box.h / 2}
          {@const bar = levelBar(box)}
          <NetNode {view} {n} {i} {box}>
            {#if n.kind === 'site'}
              <ellipse id={nodeId(view.p, i, 'halo')} class="net-halo" {cx} {cy} rx={box.w / 2 + 5} ry={box.h / 2 + 5} visibility="hidden" />
              <ellipse class="glyph" {cx} {cy} rx={box.w / 2} ry={box.h / 2} />
              <path id={nodeId(view.p, i, 'track')} class="ring-track" d={ringPath(box)} visibility="hidden" />
              <path id={nodeId(view.p, i, 'level')} class="ring" d={ringPath(box)} pathLength="100" stroke-dasharray="0 100" visibility="hidden" />
              <text class="net-label centred" x={cx} y={cy + 4}>{box.text}</text>
            {:else}
              <rect id={nodeId(view.p, i, 'halo')} class="net-halo" x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8} rx={(RX[n.kind] ?? 3) + 4} visibility="hidden" />
              {#if n.kind === 'mrna'}
                <path class="glyph" d={nucleic(box)} />
              {:else}
                <rect class="glyph" x={box.x} y={box.y} width={box.w} height={box.h} rx={RX[n.kind] ?? 3} />
              {/if}
              <text class="net-label centred" x={cx} y={cy + 2}>{box.text}</text>
              <rect id={nodeId(view.p, i, 'track')} class="track" x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx="2" visibility="hidden" />
              <rect id={nodeId(view.p, i, 'level')} class="level" x={bar.x} y={bar.y} height={bar.h} width="0" rx="2" fill="url(#{view.p}-lv)" visibility="hidden" />
            {/if}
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
  .lv1 { stop-color: var(--atlas-level-1); }
  .lv2 { stop-color: var(--atlas-level-2); }
  .glyph { fill: var(--atlas-net-bg); stroke: var(--atlas-glyph); stroke-width: 1.5; }
  :global(.net-node.site) .glyph, :global(.net-node.mrna) .glyph { stroke-width: 1.2; }
  :global(.net-node:hover) .glyph, :global(.net-node:focus-visible) .glyph { stroke: var(--atlas-accent); stroke-width: 2; }
  .centred { text-anchor: middle; }
  /* a track is shown where the node has a value at t: empty on it is a level at its least, no track is no value */
  .track { fill: var(--atlas-border-strong); }
  .ring-track { fill: none; stroke: var(--atlas-border-strong); stroke-width: 2.6; }
  .ring { fill: none; stroke: var(--atlas-ring); stroke-width: 2.6; }
</style>
