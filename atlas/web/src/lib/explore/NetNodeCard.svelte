<script lang="ts">
  // The hover card of a node of the network band (netFrame.ts nodeCard): its values at t, ▲ or ▼ against as fitted,
  // never a difference, and the measured values nearest in time, each named (its label wraps); words in place of a number (at the solver's floor, no log2) wrap at spaces, their "(…)" whole.
  import type { NodeCard } from './netFrame'

  let { card, place, id }: { card: NodeCard; place: string; id: string } = $props()
  /** words in place of a number keep a closing "(…)" on one line: "at the solver's floor (≤ atol 1e-8)" */
  const split = (v: string) => {
    const m = /^(.*\S)\s+(\([^()]*\))$/.exec(v)
    return m ? { head: `${m[1]} `, tail: m[2] } : { head: v, tail: '' }
  }
</script>

<div class="net-card" role="tooltip" {id} style={place} data-testid="net-node-card">
  <h5>{card.title} <span class="kind">{card.kind}</span></h5>
  {#if card.scale}<p class="scale" data-testid="net-card-scale">{card.scale}</p>{/if}
  <table>
    <tbody>
      {#each card.rows as r, i (i)}
        {@const v = split(r.value)}
        <tr>
          <td class:wrap={r.wrap}>{r.label}</td>
          <td class="num">{v.head}{#if v.tail}<span class="nb">{v.tail}</span>{/if}{#if r.dir}<span class={r.dir > 0 ? 'up' : 'down'} role="img" aria-label={r.dir > 0 ? 'higher than as fitted' : 'lower than as fitted'}>{r.dir > 0 ? '▲' : '▼'}</span>{/if}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  {#if card.measured}<p class="scale" data-testid="net-card-measured">{card.measured}</p>{/if}
</div>
