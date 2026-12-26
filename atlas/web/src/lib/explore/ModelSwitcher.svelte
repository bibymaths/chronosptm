<script lang="ts">
  // The Explorer's model switcher: "Model <i> of <n> ▾" opens the list of the study's models (runs.json's runs of the
  // study, in its order), each with its distance to the measured data as atlas-build computed it (runs/distances.json,
  // read through the snapshot, so checked against its sha256; null is "no distance", never 0). Each model is a link
  // to its Explorer, and says where it opens (`opensAt`: what that model's page makes of the link's entity); choosing one
  // goes there through the page (`onchoose`), which keeps the entity and the view and leaves the change behind. A
  // disclosure: Escape, a click outside or the focus leaving it closes the list.
  import type { Atlas } from '../data/atlas'
  import type { RunDistances, RunEntry } from '../data/types'
  import { SEP } from '../data/sources'
  import { DISTANCE_WORDS, distanceLine, fitWords } from '../data/words'
  import type { Parity } from '../engine/types'
  import { exploreChoice } from './runnable'

  let { atlas, run, siblings, opensAt, linkOf, onchoose }: {
    atlas: Atlas
    run: RunEntry
    /** the runs of the run's study, in runs.json's order (the run among them) */
    siblings: RunEntry[]
    /** where another model opens, in words; null where that cannot be said */
    opensAt: (r: RunEntry) => Promise<string | null>
    /** a model's link with the view kept (the page's) */
    linkOf: (runId: string) => string
    onchoose: (runId: string) => void
  } = $props()

  let open = $state(false)
  let root: HTMLElement | undefined = $state()
  let button: HTMLButtonElement | undefined = $state()
  const id = $props.id()
  const nth = $derived(siblings.findIndex((r) => r.run_id === run.run_id) + 1)

  /** runs/distances.json: undefined while it is read, null where the snapshot has none, an Error where it was refused */
  let file = $state.raw<RunDistances | null | Error | undefined>(undefined)
  $effect(() => {
    if (!open || file !== undefined) return
    atlas.distances().then((d) => (file = d), (e) => (file = e instanceof Error ? e : new Error(String(e))))
  })
  /** where each other model opens, worked out each time the list opens (the entity may have changed) */
  let opens = $state.raw<Record<string, string | null>>({})
  $effect(() => {
    if (!open) return
    let gone = false
    opens = {}
    for (const r of siblings)
      if (r.run_id !== run.run_id)
        opensAt(r).then(
          (w) => !gone && (opens = { ...opens, [r.run_id]: w }),
          () => !gone && (opens = { ...opens, [r.run_id]: null }),
        )
    return () => (gone = true)
  })
  /** whether each model runs in the Explorer or only its stored curves are drawn, and why, by Study's rule (runnable.ts):
   *  its engine's files listed, and its engine/parity.json read and reproducing; worked out once, when the list opens */
  let runs = $state.raw<Record<string, { runs: true } | { runs: false; why: string }>>({})
  $effect(() => {
    if (!open) return
    for (const r of siblings) {
      if (r.run_id in runs) continue
      const has = (p: string) => atlas.snap.has(p)
      const parity: Promise<Parity | null | Error> = r.engine && has(`${r.engine}/parity.json`) ? atlas.snap.json<Parity>(`${r.engine}/parity.json`).catch((e) => (e instanceof Error ? e : new Error(String(e)))) : Promise.resolve(null)
      parity.then((p) => (runs = { ...runs, [r.run_id]: exploreChoice(r, has, p) }))
    }
  })
  const distanceWords = (runId: string) => (file === undefined ? 'the distance is being read…' : distanceLine(file, runId))
  /** what tells the models apart, from runs.json */
  function about(r: RunEntry): string {
    const version = (r.producer?.phoskintime_version ?? r.card?.producer?.phoskintime_version ?? null) as string | null
    return [r.mechanism?.file ?? 'mechanism not stated', `PhosKinTime ${version ?? '(version not stated)'}`, fitWords(r.card?.fit_status)].join(' · ')
  }

  function close(focus: boolean) {
    open = false
    if (focus) button?.focus()
  }
  function choose(e: MouseEvent, runId: string) {
    // a click that opens a new tab or window is the browser's
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    close(false)
    if (runId !== run.run_id) onchoose(runId)
  }
  const outside = (e: PointerEvent) => open && root && !root.contains(e.target as Node) && close(false)
  function keys(e: KeyboardEvent) {
    if (!open || e.key !== 'Escape') return
    e.preventDefault()
    close(true)
  }
  const leave = (e: FocusEvent) => open && root && e.relatedTarget instanceof Node && !root.contains(e.relatedTarget) && close(false)
</script>

<svelte:window onpointerdown={outside} onkeydown={keys} />

<div class="switcher" bind:this={root} onfocusout={leave}>
  <button type="button" class="tonal" bind:this={button} aria-expanded={open} aria-controls="{id}-menu" title="The models of this study, with their distance to the measured data" data-testid="model-switcher" onclick={() => (open = !open)}>Model {nth} of {siblings.length} <span aria-hidden="true">▾</span></button>
  {#if open}
    <div class="menu" id="{id}-menu" data-testid="model-menu">
      <p class="mh" id="{id}-head">Models of {run.study_key}</p>
      <p class="how">{DISTANCE_WORDS}, from the run’s stored trajectories (runs/distances.json); the points compared in brackets</p>
      <ul aria-labelledby="{id}-head">
        {#each siblings as r (r.run_id)}
          {@const cur = r.run_id === run.run_id}
          <li>
            <a class="mi" class:cur href={linkOf(r.run_id)} aria-current={cur ? 'page' : undefined} data-testid="model-item" onclick={(e) => choose(e, r.run_id)}>
              <span class="dot" aria-hidden="true">{cur ? '●' : ''}</span>
              <span class="name"><b>{r.run_id}</b>{#if cur}<span class="this">{SEP}this one</span>{/if}</span>
              {#if runs[r.run_id] && 'why' in runs[r.run_id]}<span class="badge" title={(runs[r.run_id] as { why: string }).why}>stored curves only</span>{/if}
              <small class="dist" data-testid="model-distance">{distanceWords(r.run_id)}</small>
              <small>{about(r)}</small>
              {#if !cur && opens[r.run_id]}<small data-testid="model-opens">{opens[r.run_id]}</small>{/if}
            </a>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>

<style>
  .switcher { position: relative; display: inline-block; }
  .tonal { padding: 4px 12px; white-space: nowrap; }
  .menu { position: absolute; z-index: 30; top: calc(100% + 6px); left: 0; width: 470px; box-sizing: border-box; padding: 8px; background: var(--atlas-surface); color: var(--atlas-ink); border: 1px solid var(--atlas-border-strong); border-radius: 12px; box-shadow: 0 10px 30px color-mix(in srgb, var(--atlas-ink) 20%, transparent); }
  .mh { margin: 0; padding: 4px 8px 2px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--atlas-ink-3); overflow-wrap: anywhere; }
  .how { margin: 0; padding: 0 8px 6px; font-size: var(--pkv-text-xs); line-height: 1.35; color: var(--atlas-ink-3); }
  ul { margin: 0; padding: 0; list-style: none; }
  .mi { display: grid; grid-template-columns: 16px 1fr auto; gap: 2px 8px; align-items: center; padding: 7px 8px; border-radius: 8px; font-size: 12.5px; color: var(--atlas-ink); text-decoration: none; }
  .mi:hover, .mi:focus-visible { background: var(--atlas-surface-2); }
  .mi.cur { background: var(--atlas-accent-soft); }
  .dot { color: var(--atlas-accent); }
  .name { min-width: 0; overflow-wrap: anywhere; }
  .this { color: var(--atlas-ink-2); font-weight: 400; }
  .badge { font-size: 11px; font-weight: 700; border-radius: 999px; padding: 1px 8px; white-space: nowrap; background: var(--atlas-change-soft); color: var(--atlas-ink); }
  small { grid-column: 2 / 4; color: var(--atlas-ink-2); font-size: 11.5px; overflow-wrap: anywhere; }
  .dist { color: var(--atlas-ink); }
</style>
