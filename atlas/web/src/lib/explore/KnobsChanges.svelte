<script lang="ts">
  // The Changes tab: every change of your scenario in words (knobrows.ts changeItems), each with its reset, Reset all
  // and Copy link; then the distance to the measured data (distance.ts), computed by the atlas: per entity and in total, as
  // fitted → your change, with the points compared and the measured values left out, by reason.
  import { DISTANCE_WORDS } from '../data/words'
  import type { Knobs } from '../engine/types'
  import { fmtDistance, type Distance, type Distances } from './distance'
  import { changeItems } from './knobrows'
  import type { Scenario } from './scenario'

  let { knobs, scenario, name, entityName, fitted, changed, why = null, onscenario, onshare }: {
    knobs: Knobs
    scenario: Scenario
    name: (id: string) => string
    /** an export entity's name in words */
    entityName: (entityId: string, kind: string) => string
    /** the distance as fitted and of your change; null while it is computed or where there is none */
    fitted: Distances | null
    changed: Distances | null
    /** why there is no distance */
    why?: string | null
    onscenario: (next: Scenario, commit: boolean) => void
    /** copy the link of this view (the page's Share) */
    onshare: () => void
  } = $props()

  const NONE: Scenario = { experiments: [], params: {} }
  const items = $derived(changeItems(scenario, knobs, name))
  const fmt = (d: Distance | null | undefined) => (d ? fmtDistance(d.rss) : '–')
  const changedOf = (id: string, kind: string) => changed?.entities.find((e) => e.entity_id === id && e.entity_kind === kind) ?? null
  const reasons = $derived(fitted?.total.reasons ?? [])
</script>

<div class="changes">
  {#if items.length}
    <ol class="list">
      {#each items as it (it.key)}
        <li>
          <span data-testid="change-text">{it.text}</span>
          <button type="button" class="ghost reset" aria-label="Reset: {it.text}" title="Reset this change" onclick={() => onscenario(it.without, true)}>Reset</button>
        </li>
      {/each}
    </ol>
  {:else}
    <p class="muted">No change: the model as fitted.</p>
  {/if}
  <div class="acts">
    <button type="button" class="tonal" disabled={!items.length} onclick={() => onscenario(NONE, true)}>Reset all</button>
    <button type="button" class="tonal" title="Copy the link of this view: your changes are in it" onclick={onshare}>Copy link</button>
  </div>

  <section class="dist" data-testid="distances" aria-label="Distance to the measured data">
    <h4>Distance to the measured data</h4>
    <p class="how" data-testid="distance-words">{DISTANCE_WORDS}, in this browser from the curves drawn: nothing is interpolated; a null or a value that is not finite is left out and counted.</p>
    {#if fitted}
      <table>
        <thead><tr><th scope="col">entity</th><th scope="col">as fitted</th><th scope="col">your change</th><th scope="col">n</th></tr></thead>
        <tbody>
          {#each fitted.entities as e (`${e.entity_id} ${e.entity_kind}`)}
            {@const c = changedOf(e.entity_id, e.entity_kind)}
            <tr title={e.left_out ? `${e.left_out} measured value${e.left_out === 1 ? '' : 's'} left out` : undefined}>
              <th scope="row">{entityName(e.entity_id, e.entity_kind)}</th>
              <td>{fmt(e)}</td>
              <td class:on={!!c}>{changed ? fmt(c) : '–'}</td>
              <td>{e.n}<small>{e.left_out ? ` · ${e.left_out} left out` : ''}</small></td>
            </tr>
          {/each}
        </tbody>
        <tfoot>
          <tr data-testid="distance-total">
            <th scope="row">all {fitted.entities.length} entit{fitted.entities.length === 1 ? 'y' : 'ies'}</th>
            <td>{fmt(fitted.total)}</td>
            <td class:on={!!changed}>{changed ? fmt(changed.total) : '–'}</td>
            <td>{fitted.total.n}</td>
          </tr>
        </tfoot>
      </table>
      {#if changed && changed.total.n !== fitted.total.n}
        <p class="how">Your change is compared on {changed.total.n} points, as fitted on {fitted.total.n}: the totals are of different points.</p>
      {/if}
      {#if fitted.total.left_out}
        <details>
          <summary>{fitted.total.left_out} measured value{fitted.total.left_out === 1 ? '' : 's'} left out</summary>
          <ul>
            {#each reasons as r (r.reason)}<li>{r.count}: {r.reason}</li>{/each}
          </ul>
        </details>
      {/if}
      {#if !changed}<p class="how">“your change”: no change is simulated.</p>{/if}
    {:else}
      <p class="muted">{why ?? 'The distance is being computed…'}</p>
    {/if}
  </section>
</div>

<style>
  .changes { display: flex; flex-direction: column; gap: 8px; }
  .list { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
  .list li { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 8px; background: var(--atlas-surface-2); font-size: 12.5px; color: var(--atlas-ink); }
  .list li span { flex: 1; min-width: 0; }
  .reset { padding: 1px 8px; font-size: 11.5px; }
  .acts { display: flex; gap: 6px; }
  .acts button { padding: 3px 10px; }
  .dist { border-top: 1px solid var(--atlas-border); padding-top: 8px; }
  h4 { margin: 0 0 4px; font-size: 12.5px; color: var(--atlas-ink); }
  .how { margin: 0 0 6px; font-size: 11px; line-height: 1.35; color: var(--atlas-ink-3); }
  table { width: 100%; border-collapse: collapse; font-size: 11.5px; font-variant-numeric: tabular-nums; }
  th, td { padding: 3px 4px; text-align: right; border-bottom: 1px solid var(--atlas-border); color: var(--atlas-ink-2); }
  th[scope='row'], thead th:first-child { text-align: left; font-weight: 400; color: var(--atlas-ink); overflow-wrap: anywhere; }
  thead th { font-weight: 700; color: var(--atlas-ink-3); }
  tfoot th, tfoot td { font-weight: 700; color: var(--atlas-ink); border-bottom: 0; }
  td.on { color: var(--atlas-change); }
  details { font-size: 11px; color: var(--atlas-ink-2); margin-top: 4px; }
  details ul { margin: 4px 0 0; padding-left: 16px; }
</style>
