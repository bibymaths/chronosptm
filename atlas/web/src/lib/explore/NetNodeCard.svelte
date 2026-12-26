<script lang="ts">
  // The hover card of a node of the network band (netFrame.ts nodeCard): its values at t, ▲ or ▼ against as fitted,
  // never a difference, and the measured values nearest in time, each named (its label wraps); words in place of a number (at the solver's floor, no log2) wrap at spaces, their "(…)" whole.
  // It is no taller than the band has room for (netFrame.ts cardStyle): where its rows do not all fit it shows those
  // that fit whole and ends with "N more" (nodeRowsThatFit), measured once the rows are laid out, never cut without a
  // word; the line naming how the atlas put the measured values on the page's scale stays with any measured row shown.
  import { isMeasuredRow, nodeRowsThatFit, type NodeCard } from './netFrame'

  let { card, place, id }: { card: NodeCard; place: string; id: string } = $props()
  /** words in place of a number keep a closing "(…)" on one line: "at the solver's floor (≤ atol 1e-8)" */
  const split = (v: string) => {
    const m = /^(.*\S)\s+(\([^()]*\))$/.exec(v)
    return m ? { head: `${m[1]} `, tail: m[2] } : { head: v, tail: '' }
  }
  /** how many rows fit, for this card where it is placed; until it is measured there, every row is laid out */
  let fit = $state.raw<{ of: NodeCard; at: string; n: number } | null>(null)
  const shown = $derived(fit && fit.of === card && fit.at === place ? fit.n : null)
  const first = $derived(card.rows.findIndex(isMeasuredRow))
  const rows = $derived(shown === null ? card.rows : card.rows.slice(0, shown))
  /** the measured values' label line: with any measured row shown */
  const tailShown = $derived(!!card.measured && first >= 0 && rows.length > first)
  let el: HTMLElement | undefined = $state()
  // after the rows are laid out (an effect runs after the DOM is updated): measured once for this card at this place
  $effect(() => {
    const of = card, at = place
    if (!el || shown !== null) return
    const trs = [...el.querySelectorAll<HTMLElement>('tbody > tr')]
    if (trs.length !== of.rows.length) return
    const cs = getComputedStyle(el)
    // the rows' bottoms from the card's top (its border box), and the inside of its bottom edge; the label line with its
    // margins; the "N more" line is one line of the card's text after a gap
    const top = el.getBoundingClientRect().top
    const limit = parseFloat(cs.maxHeight) - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth)
    const line = el.querySelector<HTMLElement>('[data-testid=net-card-measured]')
    const ls = line ? getComputedStyle(line) : null
    const tail = line && ls ? line.getBoundingClientRect().height + parseFloat(ls.marginTop) + parseFloat(ls.marginBottom) : 0
    const n = Number.isFinite(limit)
      ? nodeRowsThatFit(trs.map((r) => r.getBoundingClientRect().bottom - top), limit, Math.ceil(parseFloat(cs.lineHeight) || 16) + 4, tail, of.rows.findIndex(isMeasuredRow))
      : of.rows.length
    fit = { of, at, n }
  })
</script>

<div class="net-card" role="tooltip" {id} style={place} data-testid="net-node-card" bind:this={el}>
  <h5>{card.title} <span class="kind">{card.kind}</span></h5>
  {#if card.scale}<p class="scale" data-testid="net-card-scale">{card.scale}</p>{/if}
  <table>
    <tbody>
      {#each rows as r, i (i)}
        {@const v = split(r.value)}
        <tr>
          <td class:wrap={r.wrap}>{r.label}</td>
          <td class="num">{v.head}{#if v.tail}<span class="nb">{v.tail}</span>{/if}{#if r.dir}<span class={r.dir > 0 ? 'up' : 'down'} role="img" aria-label={r.dir > 0 ? 'higher than as fitted' : 'lower than as fitted'}>{r.dir > 0 ? '▲' : '▼'}</span>{/if}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  {#if rows.length < card.rows.length}<p class="more" data-testid="net-card-more">{card.rows.length - rows.length} more</p>{/if}
  {#if tailShown}<p class="scale" data-testid="net-card-measured">{card.measured}</p>{/if}
</div>
