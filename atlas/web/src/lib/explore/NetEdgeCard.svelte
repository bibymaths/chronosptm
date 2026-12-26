<script lang="ts">
  // The hover card of an edge of the network band: the model's weight as fitted (a parameter: the same on either of the
  // page's scales), and the evidence rows of the
  // snapshot's network that join the edge's two entities (evidence.ts), each with its evidence class, source database
  // and version, reference and licence, as stored. A field the row leaves empty says so; nothing is filled in. The card
  // is no taller than the band has room for (netFrame.ts cardStyle): it shows the rows that fit whole and ends with
  // "N more" for the rest (rowsThatFit), measured once the rows are laid out, never cut without a word.
  import type { Edge as NetEdge } from '../data/types'
  import { fmtNum } from '../plots/segments'
  import type { Edge, Node } from './graph'
  import { rowsThatFit } from './netFrame'

  let { edge, from, to, rows, place, id }: {
    edge: Edge
    from: Node | undefined
    to: Node | undefined
    /** the evidence rows (evidence.ts EvidenceLookup) */
    rows: Promise<NetEdge[]>
    /** the card's position in the drawing (netFrame.ts cardStyle) */
    place: string
    id?: string
  } = $props()

  const name = (n: Node | undefined, key: string) => (n ? (n.label ?? n.id) : key)
  const KIND: Record<Edge['kind'], string> = { 'kinase-site': 'kinase → site', 'tf-gene': 'TF → gene', translation: 'mRNA → protein', 'site-of': 'site of the protein' }
  const stated = (v: string | null) => v ?? 'not stated'

  /** the rows as read (undefined while they are read), or why they could not be */
  let found = $state.raw<NetEdge[] | undefined>()
  let failed = $state<string | null>(null)
  $effect(() => {
    const p = rows
    found = undefined
    failed = null
    p.then(
      (r) => rows === p && (found = r),
      (e) => rows === p && (failed = (e as Error).message),
    )
  })
  /** how many rows fit, for these rows where the card is placed; until it is measured there, every row is laid out */
  let fit = $state.raw<{ of: NetEdge[]; at: string; n: number } | null>(null)
  const shown = $derived(found && fit && fit.of === found && fit.at === place ? fit.n : null)
  let card: HTMLElement | undefined = $state()
  // after the rows are laid out (an effect runs after the DOM is updated): measured once for these rows at this place
  $effect(() => {
    const of = found, at = place
    if (!card || !of?.length || shown !== null) return
    const cs = getComputedStyle(card)
    const room = parseFloat(cs.maxHeight)
    const rowsLaid = [...card.querySelectorAll<HTMLElement>(':scope > .row')]
    if (rowsLaid.length !== of.length) return
    // the rows' bottoms from the card's top (its border box: the card is their offset parent), and the inside of its
    // bottom edge; the "N more" line is one line of the card's text after a gap
    const limit = room - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth)
    const n = Number.isFinite(limit) ? rowsThatFit(rowsLaid.map((r) => r.offsetTop + r.offsetHeight), limit, Math.ceil(parseFloat(cs.lineHeight) || 16) + 4) : of.length
    fit = { of, at, n }
  })
  const visible = $derived(found ? found.slice(0, shown ?? found.length) : [])
</script>

<div class="net-card" role="tooltip" {id} style={place} data-testid="net-edge-card" bind:this={card}>
  <h5>{name(from, edge.from)} → {name(to, edge.to)} <span class="kind">{KIND[edge.kind]}</span></h5>
  <table>
    <tbody>
      <tr>
        <td>weight</td>
        {#if edge.param === null}
          <td>none: this edge has no parameter in the model</td>
        {:else}
          <td>{edge.value === null ? 'no value' : fmtNum(edge.value)} as fitted <span class="param">({edge.param})</span><br /><span class="param" data-testid="edge-weight-scale">a model parameter, not a fold change: the same on both scales</span></td>
        {/if}
      </tr>
    </tbody>
  </table>
  <div class="sub">Evidence</div>
  {#if failed !== null}
    <p role="alert">{failed}</p>
  {:else if found === undefined}
    <p class="muted">Reading the evidence…</p>
  {:else}
    {#each visible as r, i (i)}
      <div class="row" data-testid="edge-evidence">
        <p><b>{r.source_id} {r.edge_type ?? '(edge type not stated)'} {r.target_id}</b> <span class="param">{r.network_key}</span></p>
        <table>
          <tbody>
            <tr><td>evidence class</td><td>{stated(r.evidence_class)}</td></tr>
            <tr><td>source</td><td>{r.source_db === null ? 'not stated' : `${r.source_db} ${r.db_version ?? '(version not stated)'}`}</td></tr>
            <tr><td>reference</td><td>{stated(r.reference)}</td></tr>
            <tr><td>licence</td><td>{stated(r.licence)}</td></tr>
          </tbody>
        </table>
      </div>
    {:else}
      {#if !found.length}<p>no evidence row in this snapshot</p>{/if}
    {/each}
    {#if visible.length < found.length}<p class="more" data-testid="edge-more">{found.length - visible.length} more</p>{/if}
  {/if}
</div>
