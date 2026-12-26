<svelte:options namespace="svg" />

<script lang="ts">
  // A card's similar curves (topk.ts), inside its plot: each match a thin grey line over the range it was compared on
  // (a model curve solid, a measured one dashed), under the card's own lines; over them, in a layer of its own, a wider
  // unseen stroke of each takes the pointer and the keyboard: a link to that model's Explorer at that entity (or the
  // study of a measured match), its words on hover and focus. Only CurveCard.svelte mounts it, so never Zen mode.
  import type { CardSimilar } from './topk'

  let { lines, layer, path, clip, onhover }: {
    lines: CardSimilar['lines']
    /** the lines themselves (under the card's), or the layer that takes the pointer (over them) */
    layer: 'lines' | 'hits'
    /** the card's own path of a line on its axes */
    path: (pts: CardSimilar['lines'][number]['pts']) => string
    /** the clip path of the plot's box */
    clip: string
    /** the hover's words at the pointer (or the line, for the keyboard); null: none */
    onhover: (words: [string, string] | null, at: { x: number; y: number }) => void
  } = $props()

  function enter(i: number, e: PointerEvent | FocusEvent) {
    const r = (e.currentTarget as Element).getBoundingClientRect()
    const at = e instanceof PointerEvent ? { x: e.clientX, y: e.clientY } : { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    onhover(lines[i].words, at)
  }
  const leave = () => onhover(null, { x: 0, y: 0 })
</script>

<g clip-path="url(#{clip})" class="sims {layer}">
  {#each lines as l, i (l.id)}
    {#if layer === 'lines'}
      <path class="sim-path {l.kind}" d={path(l.pts)} data-testid="sim-path" data-kind={l.kind} />
    {:else if l.href}
      <a href={l.href} class="sim" data-testid="sim-line" data-kind={l.kind} data-via={l.via} data-id={l.id} aria-label="{l.words[0]}. {l.words[1]}"
        onpointerenter={(e) => enter(i, e)} onpointerleave={leave} onfocus={(e) => enter(i, e)} onblur={leave}>
        <path class="sim-path {l.kind}" d={path(l.pts)} />
        <path class="sim-hit" d={path(l.pts)} />
      </a>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <g class="sim" data-testid="sim-line" data-kind={l.kind} data-via={l.via} data-id={l.id} onpointerenter={(e) => enter(i, e)} onpointerleave={leave}>
        <path class="sim-path {l.kind}" d={path(l.pts)} />
        <path class="sim-hit" d={path(l.pts)} />
      </g>
    {/if}
  {/each}
</g>

<style>
  /* thin and grey: never taken for the card's own curves; a measured match dashed, a model one solid */
  .sim-path { fill: none; stroke: var(--atlas-ink-3); stroke-opacity: 0.7; stroke-width: 1.1; pointer-events: none; }
  .sim-path.measured { stroke-dasharray: 3 2.5; }
  /* in the layer that takes the pointer the line is drawn again only while it is hovered or focused: over the card's
     lines, wider, so the one the words name is seen */
  .hits .sim > .sim-path { stroke: none; }
  .hits .sim:hover > .sim-path { stroke: var(--atlas-ink-2); stroke-opacity: 1; stroke-width: 2.2; }
  .hits .sim:focus-visible > .sim-path { stroke: var(--atlas-accent); stroke-opacity: 1; stroke-width: 2.2; }
  .sim { outline: none; cursor: pointer; }
  .sim-hit { fill: none; stroke: transparent; stroke-width: 9; pointer-events: stroke; }
</style>
