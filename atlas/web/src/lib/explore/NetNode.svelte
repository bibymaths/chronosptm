<svelte:options namespace="svg" />

<script lang="ts">
  // A node of a network band renderer: a button (hover or focus shows its card, a click, Enter or Space picks it)
  // around the renderer's glyph (`children`, which draws the node's halo), with the ▲ and ▼ the frame shows. The frame
  // writes the group's opacity (dimming) and the marks' visibility (netFrame.ts).
  import type { Snippet } from 'svelte'
  import type { Box, Node } from './graph'
  import { KIND_WORD, markPath, nodeId } from './netFrame'
  import type { NetView } from './netView.svelte'

  let { view, n, i, box, children }: { view: NetView; n: Node; i: number; box: Box; children: Snippet } = $props()
</script>

<g id={nodeId(view.p, i)} data-key={n.key} class="net-node {n.kind}" role="button" tabindex="0" aria-label="{n.label ?? n.id}, {KIND_WORD[n.kind]}"
  aria-describedby={view.hoveredNode === i ? view.cardId : undefined}
  onpointerenter={() => view.enter(i)} onpointerleave={view.leave} onfocus={() => view.enter(i)} onblur={view.leave}
  onclick={() => view.pick(n.key)} onkeydown={(e) => view.pickKey(e, n.key)}>
  {@render children()}
  <path id={nodeId(view.p, i, 'up')} class="net-mark up" d={markPath(box, 1)} visibility="hidden" />
  <path id={nodeId(view.p, i, 'down')} class="net-mark down" d={markPath(box, -1)} visibility="hidden" />
</g>
