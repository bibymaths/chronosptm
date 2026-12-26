<script lang="ts">
  // The knobs' one row layout (knobrows.ts), shared by Experiments and Parameters and reused by Zen mode: a filter box,
  // foldable groups with a count (more than FOLD_AT rows: folded at first), and a row per target: its words, a slider
  // (◆ at the model as fitted, the profile band where it has one) or a toggle, its status in words, and a ⋯ menu where
  // it has options. A row the model has no knob for is disabled and says why. Tokens only: Zen remaps them.
  import type { Snippet } from 'svelte'
  import { filterGroups, startsFolded, type KnobGroup, type KnobRow } from './knobrows'

  import Toggle from './Toggle.svelte'
  const uid = $props.id()
  let { groups, label, disabled = null, hint = null, onedit, options }: {
    groups: KnobGroup[]
    /** the tab's name, for the filter's label */
    label: string
    /** every row disabled, and why (the model is opening) */
    disabled?: string | null
    /** one line under the filter */
    hint?: string | null
    /** a row moved (commit false: while dragging) or set (commit true) */
    onedit: (rowId: string, value: number | boolean, commit: boolean) => void
    /** the ⋯ menu's options of a row */
    options?: Snippet<[KnobRow]>
  } = $props()

  let query = $state('')
  /** each group's fold, once the user changed it; else startsFolded */
  let folds = $state<Record<string, boolean>>({})
  let open = $state<string | null>(null)
  const shown = $derived(filterGroups(groups, query))
  const filtering = $derived(query.trim() !== '')
  const isFolded = (g: KnobGroup) => !filtering && (folds[g.id] ?? startsFolded(g))

  const at = (v: number, min: number, max: number) => (max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0)
  /** the thumb's centre at a fraction of the native slider's travel (a 14 px thumb) */
  const pos = (f: number) => `calc(7px + (100% - 14px) * ${f})`
  /** the words' column of a group: as wide as its longest label, less where a slider needs the room */
  const namew = (g: KnobGroup) => {
    const cap = g.rows.some((r) => r.control.kind === 'slider') ? 124 : 180
    return `${Math.round(Math.min(cap, Math.max(56, Math.max(...g.rows.map((r) => r.label.length), 0) * 7.2 + 4)))}px`
  }
  const why = (r: KnobRow) => r.disabled ?? disabled
</script>

<div class="krows">
  <label class="kfilter">
    <span aria-hidden="true">⌕</span>
    <input type="search" bind:value={query} placeholder="Filter: kinase, gene, site, parameter" aria-label="Filter the {label}" data-testid="knob-filter" />
  </label>
  {#if disabled}<p class="khint busy" role="status">{disabled}</p>{/if}
  {#if hint}<p class="khint"><i aria-hidden="true"></i>{hint}</p>{/if}
  {#each shown as g (g.id)}
    {@const folded = isFolded(g)}
    {@const changed = g.rows.filter((r) => r.changed).length}
    <section class="grp" class:toggles={!g.rows.some((r) => r.control.kind === 'slider')} data-group={g.id} style:--namew={namew(g)}>
      <button type="button" class="grp-h" aria-expanded={!folded} aria-controls={folded ? undefined : `${uid}-${g.id}`} onclick={() => (folds = { ...folds, [g.id]: !folded })}>
        <span class="chev" aria-hidden="true">{folded ? '▸' : '▾'}</span>
        <span>{g.label}</span>
        <span class="n" title="{g.rows.length} row{g.rows.length === 1 ? '' : 's'}">{g.rows.length}</span>
        {#if changed}<span class="chgn">{changed} changed</span>{/if}
      </button>
      {#if !folded}
       <div id="{uid}-{g.id}">
        {#each g.rows as r (r.id)}
          {@const off = why(r)}
          {@const c = r.control}
          <div class="krow" class:sub={r.sub} class:apply={c.kind === 'apply'} class:dim={off !== null} data-row={r.id} title={[r.title, off].filter(Boolean).join('. ') || undefined}>
            <span class="nm" class:sub={r.sub} title={r.title ?? r.label}>{r.label}</span>
            {#if c.kind === 'slider'}
              {@const f = at(c.value, c.min, c.max)}
              {@const ref = at(c.ref, c.min, c.max)}
              <span class="ms" class:changed={r.changed}>
                <span class="track" aria-hidden="true"></span>
                {#if c.band}<span class="band" aria-hidden="true" style:left={pos(at(c.band[0], c.min, c.max))} style:width="calc((100% - 14px) * {Math.max(0, at(c.band[1], c.min, c.max) - at(c.band[0], c.min, c.max))})"></span>{/if}
                {#if r.changed}<span class="fill" aria-hidden="true" style:left={pos(Math.min(f, ref))} style:width="calc((100% - 14px) * {Math.abs(f - ref)})"></span>{/if}
                <span class="dia" aria-hidden="true" style:left={pos(ref)}></span>
                <input
                  type="range" min={c.min} max={c.max} step={c.step} value={c.value} aria-label={r.name} aria-valuetext={r.valueText ?? r.status} disabled={off !== null}
                  oninput={(e) => onedit(r.id, Number(e.currentTarget.value), false)}
                  onchange={(e) => onedit(r.id, Number(e.currentTarget.value), true)}
                />
              </span>
            {:else if c.kind === 'toggle'}
              <span class="tcell">
                <Toggle on={c.on} label={r.name} disabled={off !== null} onclick={() => onedit(r.id, !c.on, true)} />
              </span>
            {:else}
              <span class="tcell">
                <button type="button" class="tonal applyb" aria-pressed={c.on} aria-label="{c.on ? 'Applied' : 'Apply'}: {r.name}" disabled={off !== null} onclick={() => onedit(r.id, !c.on, true)}>{c.on ? 'Applied' : 'Apply'}</button>
              </span>
            {/if}
            <span class="st" class:on={r.changed} data-testid="knob-status" title={r.status}>{r.status}</span>
            {#if r.more && options}
              <button type="button" class="more" class:open={open === r.id} aria-expanded={open === r.id} aria-controls={open === r.id && off === null ? `${uid}-options` : undefined} aria-label="Options of {r.name}" title="Options" disabled={off !== null} onclick={() => (open = open === r.id ? null : r.id)}>⋯</button>
            {:else}
              <span></span>
            {/if}
          </div>
          {#if open === r.id && r.more && options && off === null}
            <div class="kopt" id="{uid}-options" data-testid="knob-options">{@render options(r)}</div>
          {/if}
        {/each}
        {#if g.note}<p class="gnote">{g.note}</p>{/if}
       </div>
      {/if}
    </section>
  {:else}
    <p class="khint">Nothing here matches “{query}”.</p>
  {/each}
</div>

<style>
  .krows { display: flex; flex-direction: column; gap: 6px; }
  .kfilter { display: flex; align-items: center; gap: 8px; background: var(--atlas-surface-2); border-radius: 9px; padding: 4px 10px; color: var(--atlas-ink-3); font-size: 12.5px; }
  .kfilter input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--atlas-ink); font: inherit; padding: 3px 0; outline: none; box-shadow: none; }
  .kfilter:focus-within { box-shadow: inset 0 0 0 1.5px var(--atlas-accent); }
  .khint { margin: 0; font-size: 11px; line-height: 1.35; color: var(--atlas-ink-3); display: flex; gap: 6px; align-items: flex-start; padding: 0 2px 2px; }
  .khint i { flex: none; width: 7px; height: 7px; margin-top: 4px; background: var(--atlas-ink); transform: rotate(45deg); display: inline-block; }
  .khint.busy { color: var(--atlas-ink-2); }
  .grp { border-top: 1px solid var(--atlas-border); }
  .grp-h { display: flex; align-items: center; gap: 7px; width: 100%; padding: 7px 0 4px; border: 0; background: none; font: inherit; font-size: 12.5px; font-weight: 700; color: var(--atlas-ink); text-align: left; cursor: pointer; }
  .grp-h .chev { width: 12px; color: var(--atlas-ink-3); font-size: 10px; text-align: center; }
  .grp-h .n { font-size: 10.5px; color: var(--atlas-ink-3); background: var(--atlas-surface-2); border-radius: 999px; padding: 0 7px; font-weight: 700; }
  .grp-h .chgn { font-size: 11px; color: var(--atlas-change); font-weight: 700; margin-left: auto; }
  /* the words give way before the slider (at least 64 px, so it stays usable at the panel's 280 px); a long name or
     status wraps to a second line, never cut */
  .krow { display: grid; grid-template-columns: minmax(0, var(--namew, 56px)) minmax(64px, 1fr) 74px 20px; align-items: center; gap: 8px; min-height: 29px; font-size: 12.5px; }
  /* a group of toggles: the words keep the room a slider would need */
  .grp.toggles .krow { grid-template-columns: minmax(0, var(--namew, 56px)) minmax(30px, 1fr) 74px 20px; }
  .krow.apply { grid-template-columns: minmax(0, 1fr) auto minmax(0, auto) 20px; padding: 3px 0; }
  .krow.apply .nm { white-space: normal; }
  .krow.apply .st { white-space: normal; }
  /* a name is never cut: at the panel's 280 px a long one wraps (within a word only where it has to) */
  .krow .nm { white-space: normal; overflow-wrap: break-word; line-height: 1.2; color: var(--atlas-ink); }
  .krow .nm.sub { color: var(--atlas-ink-3); font-size: 11.5px; padding-left: 10px; }
  .krow .st { text-align: right; font-size: 11.5px; line-height: 1.15; color: var(--atlas-ink-3); overflow-wrap: anywhere; }
  .krow .st.on { color: var(--atlas-change); font-weight: 700; }
  /* a disabled row: its slider faded, its words kept readable */
  .krow.dim .ms { opacity: 0.55; }
  .krow.dim .nm { color: var(--atlas-ink-2); }
  .more { color: var(--atlas-ink-3); text-align: center; border: 0; background: none; border-radius: 6px; height: 20px; width: 20px; padding: 0; line-height: 18px; font-size: 13px; cursor: pointer; }
  .more.open, .more:hover:not(:disabled) { background: var(--atlas-accent-soft); color: var(--atlas-accent); }
  .ms { position: relative; height: 18px; display: block; }
  .ms .track { position: absolute; left: 7px; right: 7px; top: 8px; height: 2.5px; background: var(--atlas-border-strong); border-radius: 2px; pointer-events: none; }
  .ms .band { position: absolute; top: 6px; height: 6.5px; background: var(--atlas-accent-soft); border-radius: 3px; pointer-events: none; }
  .ms .fill { position: absolute; top: 8px; height: 2.5px; background: var(--atlas-change); border-radius: 2px; pointer-events: none; }
  .ms .dia { position: absolute; top: 4.5px; width: 9px; height: 9px; transform: translateX(-50%) rotate(45deg); background: var(--atlas-ink); border-radius: 1.5px; pointer-events: none; }
  .ms input { position: absolute; inset: 0; width: 100%; height: 18px; margin: 0; padding: 0; background: transparent; appearance: none; -webkit-appearance: none; cursor: pointer; box-shadow: none; border: 0; }
  .ms input:disabled { cursor: not-allowed; }
  .ms input::-webkit-slider-runnable-track { height: 18px; background: transparent; border: 0; }
  .ms input::-moz-range-track { height: 18px; background: transparent; border: 0; }
  .ms input::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 14px; height: 14px; margin-top: 2px; border-radius: 50%; background: transparent; border: 2px solid var(--atlas-border-strong); box-sizing: border-box; }
  .ms input::-moz-range-thumb { width: 14px; height: 14px; border-radius: 50%; background: transparent; border: 2px solid var(--atlas-border-strong); box-sizing: border-box; }
  .ms.changed input::-webkit-slider-thumb { background: var(--atlas-surface); border-color: var(--atlas-change); }
  .ms.changed input::-moz-range-thumb { background: var(--atlas-surface); border-color: var(--atlas-change); }
  .ms input:focus-visible { outline: none; }
  .ms input:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px var(--atlas-accent-soft); border-color: var(--atlas-accent); }
  .ms input:focus-visible::-moz-range-thumb { box-shadow: 0 0 0 3px var(--atlas-accent-soft); border-color: var(--atlas-accent); }
  .tcell { display: flex; align-items: center; }
  .applyb { padding: 2px 10px; font-size: 12px; }
  .kopt { margin: 1px 0 6px 10px; background: var(--atlas-surface-2); border-radius: 9px; padding: 8px 10px; font-size: 12px; display: grid; gap: 7px; color: var(--atlas-ink-2); }
  .gnote { margin: 2px 0 6px; font-size: 11px; line-height: 1.35; color: var(--atlas-ink-3); }
</style>
