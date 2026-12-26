<svelte:options namespace="svg" />

<script lang="ts">
  // The edges of a network band renderer, under its nodes: each a line with its sign's head (positive an open arrow,
  // negative a bar, none for no sign) and a wider, unseen line that takes the pointer. Styles in atlas.css (.net-*).
  import { edgeId } from './netFrame'
  import type { NetView } from './netView.svelte'

  let { view }: { view: NetView } = $props()

  const marker = (sign: number | undefined) => (sign === undefined || sign === 0 ? undefined : `url(#${view.p}-${sign > 0 ? 'pos' : 'neg'})`)
</script>

<defs>
  <marker id="{view.p}-pos" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="10" markerHeight="10" orient="auto" markerUnits="userSpaceOnUse"><path class="net-m-pos" d="M1,1.5 L11,6 L1,10.5 Z" /></marker>
  <marker id="{view.p}-neg" viewBox="0 0 12 12" refX="7" refY="6" markerWidth="12" markerHeight="12" orient="auto" markerUnits="userSpaceOnUse"><path class="net-m-neg" d="M7,0.5 L7,11.5" /></marker>
</defs>
<!-- svelte-ignore a11y_no_static_element_interactions (an edge's card is a pointer hover over the drawing; the nodes take the keyboard) -->
<g class="net-edges" onpointermove={view.edgeMove} onpointerleave={view.leave}>
  {#each view.edges as { j, d, edge } (j)}
    <g id={edgeId(view.p, j)} class="net-edge" class:hot={view.hoveredEdge === j}>
      <path class="net-line" {d} marker-end={marker(edge?.sign)} />
      <path class="net-hit" {d} data-edge={j} />
    </g>
  {/each}
</g>
