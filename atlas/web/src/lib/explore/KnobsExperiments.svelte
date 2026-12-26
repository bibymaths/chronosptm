<script lang="ts">
  import Toggle from './Toggle.svelte'
  // The Experiments tab: PhosKinTime's experiments on the run's fitted model (knobrows.ts experimentGroups) in the
  // knob rows. An inhibition's ⋯ holds its time window (the boxes show the run's own window, 0 to its end, until one is
  // typed; an entry the model cannot take is refused in words and the box goes back) and the dose response with its Δ
  // (each dose as its change from as fitted); a knockdown's, the dose response and Δ. In Zen mode, which draws neither,
  // both are shown as they are, off, with one sentence why.
  import type { Knobs } from '../engine/types'
  import KnobRows from './KnobRows.svelte'
  import { doseOf, editExperiment, experimentGroups, keyOf, windowRefusal, withDose, withWindow, type KnobRow } from './knobrows'
  import { toValues, type Experiment, type Scenario } from './scenario'

  let { knobs, scenario, name, disabled = null, onscenario, delta = false, ondelta = () => {}, zen = false }: {
    knobs: Knobs
    scenario: Scenario
    name: (id: string) => string
    disabled?: string | null
    onscenario: (next: Scenario, commit: boolean) => void
    /** the Δ view of the dose response (the link's dd=1) */
    delta?: boolean
    ondelta?: (on: boolean) => void
    /** in Zen mode: the dose response and its Δ are the Explorer's cards', not changed or simulated there */
    zen?: boolean
  } = $props()
  const DELTA = 'Δ: each dose as its change from the model as fitted'

  const groups = $derived(experimentGroups(knobs, scenario, name))
  const unit = $derived(knobs.time_unit ? ` ${knobs.time_unit}` : '')
  const end = $derived(knobs.t_end)
  const fittedValues = $derived(toValues({ experiments: [], params: {} }, knobs))
  /** the kinase of an inhibition row has the parameters of a time window */
  const windowed = (rowId: string) => {
    const k = knobs.kinases.find((x) => `inhibit:${x.id}` === rowId)
    return !!k && k.ton !== null && k.toff !== null && fittedValues.has(k.ton) && fittedValues.has(k.toff)
  }
  /** the inhibition of a row, without its dose response */
  const inhibitionOf = (rowId: string) => {
    const e = [...scenario.experiments].reverse().find((x) => keyOf(x) === rowId)
    const of: Experiment | undefined = e?.kind === 'dose' ? e.of : e
    return of?.kind === 'inhibit' ? of : null
  }
  const dosed = (rowId: string) => {
    const d = doseOf(scenario)
    return d !== null && keyOf(d) === rowId
  }
  /** the run's own window, as the boxes' placeholders: from 0 to the end of the run */
  const endText = $derived(end === null ? 'end' : String(+end.toPrecision(6)))
  /** why a window entry of a row was refused, until the next entry */
  let refused = $state<Record<string, string | null>>({})
  /** a box's time: empty is no bound; text that is not a number (the browser gives '') is NaN, refused */
  const timeOf = (box: HTMLInputElement) => (box.validity.badInput ? Number.NaN : box.value.trim() === '' ? null : Number(box.value))
  function setWindow(rowId: string, which: 'ton' | 'toff', box: HTMLInputElement) {
    const e = inhibitionOf(rowId)
    if (!e) return
    const v = timeOf(box)
    const ton = which === 'ton' ? v : (e.ton ?? null)
    const toff = which === 'toff' ? v : (e.toff ?? null)
    const why = windowRefusal(ton, toff)
    refused = { ...refused, [rowId]: why }
    if (why) {
      // the box goes back to the window that holds
      box.value = String(e[which] ?? '')
      return
    }
    onscenario(withWindow(scenario, e.kinase, ton, toff), true)
  }
</script>

{#snippet options(r: KnobRow)}
  {#if r.id.startsWith('inhibit:') && !windowed(r.id)}
    <p class="fan">Time window: not in this model (the kinase has no t_on and t_off), so the inhibition holds from start to end.</p>
  {:else if r.id.startsWith('inhibit:')}
    {@const e = inhibitionOf(r.id)}
    <div class="orow">
      <span>Time window</span>
      <input class="num" type="number" min="0" max={end ?? undefined} step="any" placeholder="0" value={e?.ton ?? ''} disabled={!e} aria-label="{r.name}: from t" onchange={(ev) => setWindow(r.id, 'ton', ev.currentTarget)} />
      <span>to</span>
      <input class="num" type="number" min="0" max={end ?? undefined} step="any" placeholder={endText} value={e?.toff ?? ''} disabled={!e} aria-label="{r.name}: to t" onchange={(ev) => setWindow(r.id, 'toff', ev.currentTarget)} />
      <span>{unit.trim()}</span>
    </div>
    {#if refused[r.id]}<p class="refused" role="status" data-testid="window-refused">Not taken: {refused[r.id]}.</p>{/if}
    {#if !e}<p class="fan">Set how much first: the window is of the inhibition.</p>{/if}
  {/if}
  <div class="orow">
    <Toggle on={dosed(r.id)} label="Dose response" disabled={zen} onclick={() => onscenario(withDose(scenario, r.id, !dosed(r.id)), true)} />
    <span>Dose response</span>
    <!-- Δ: only while this row's dose response is on -->
    <label class="dd" title={DELTA}>
      <input type="checkbox" checked={delta && dosed(r.id)} disabled={zen || !dosed(r.id)} aria-label={DELTA} onchange={(ev) => ondelta(ev.currentTarget.checked)} />
      <span aria-hidden="true">Δ</span>
    </label>
  </div>
  {#if zen}
    <p class="fan" data-testid="dose-zen">Not in Zen mode: the dose response and its Δ are drawn on the Explorer's cards, so Zen neither changes nor simulates them.</p>
  {:else}
    <p class="fan">This row alone on the model as fitted at 25, 50, 75 and 100 % (0 % is the model as fitted), each drawn on the cards as a dotted line, light to full, labelled at its end; one dose response at a time.</p>
  {/if}
{/snippet}

<KnobRows
  {groups} label="experiments" {disabled} {options}
  hint="the model as fitted"
  onedit={(id, v, commit) => onscenario(editExperiment(scenario, knobs, id, v), commit)}
/>

<style>
  .orow { --tog-off: var(--atlas-surface); }
  .orow { display: flex; align-items: center; gap: 7px; white-space: nowrap; flex-wrap: wrap; }
  .dd { display: inline-flex; align-items: center; gap: 3px; margin-left: 6px; font-weight: 600; cursor: pointer; }
  .dd input { margin: 0; accent-color: var(--atlas-accent); }
  .dd:has(input:disabled) { color: var(--atlas-ink-3); cursor: default; }
  .num { width: 64px; background: var(--atlas-surface); color: var(--atlas-ink); border: 0; border-radius: 6px; box-shadow: inset 0 0 0 1px var(--atlas-border-strong); padding: 1px 7px; font: inherit; font-variant-numeric: tabular-nums; }
  .fan { margin: 0; color: var(--atlas-ink-3); font-size: 11.5px; line-height: 1.35; white-space: normal; }
  .refused { margin: 0; color: var(--atlas-ink); font-size: 11.5px; line-height: 1.35; white-space: normal; }
</style>
