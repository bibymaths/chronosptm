<script lang="ts">
  // The Explorer's header: where the model is (Home › its study › model, the page itself), its name, the model
  // switcher (ModelSwitcher.svelte), its provenance in one line, and its actions: Zen mode (lib/zen/Zen.svelte), the
  // Model card (ModelCard.svelte), the two external viewers (run/viewers.ts), Share (copies the link of this view) and
  // Export (the cards' curves as CSV).
  import type { Atlas } from '../data/atlas'
  import type { RunEntry } from '../data/types'
  import { href } from '../route.svelte'
  import { viewerButtons } from '../run/viewers'
  import ModelSwitcher from './ModelSwitcher.svelte'

  let { atlas, run, siblings, absolute, onshare, onexport, canExport, opensAt, linkOf, onchoose, oncard, cardOpen, onzen, zenButton = $bindable() }: {
    atlas: Atlas
    run: RunEntry
    /** the runs of the run's study */
    siblings: RunEntry[]
    /** a snapshot path as its absolute URL */
    absolute: (path: string) => string
    onshare: () => void
    onexport: () => void
    canExport: boolean
    /** where another model opens, in words (null: it cannot be said) */
    opensAt: (r: RunEntry) => Promise<string | null>
    /** another model's link, the view kept */
    linkOf: (runId: string) => string
    onchoose: (runId: string) => void
    oncard: () => void
    /** the Model card is open */
    cardOpen: boolean
    /** to Zen mode */
    onzen: () => void
    /** the Zen mode button, which has the focus again when Zen is left */
    zenButton?: HTMLButtonElement
  } = $props()

  const buttons = $derived(viewerButtons(run, absolute))
  const why = 'Opens on the published site; sbml4humans and petab.de fetch the file from there'
  const card = $derived(run.card ?? {})
  const version = $derived((run.producer?.phoskintime_version ?? card.producer?.phoskintime_version ?? null) as string | null)
  const converged = $derived(card.fit_status?.converged)
  const registered = $derived(typeof card.registered_utc === 'string' ? card.registered_utc.slice(0, 10) : null)
  const provenance = $derived([
    `Fitted by PhosKinTime ${version ?? '(version not stated)'}`,
    converged === true ? 'converged' : converged === false ? 'not converged' : 'convergence not stated',
    registered ? `registered ${registered}` : 'registration date not stated',
  ])
</script>

<header class="head">
  <nav aria-label="Breadcrumb" class="crumbs"><a href={href('home')}>Home</a> › <a href={href('study', run.study_key)}>{run.study_key}</a> › <span aria-current="page">model</span></nav>
  <div class="title">
    <h1>{run.run_id}</h1>
    <ModelSwitcher {atlas} {run} {siblings} {opensAt} {linkOf} {onchoose} />
    <span class="actions">
      <button type="button" class="tonal" title="The model's network alone, as livegraph draws it, with the knobs" data-testid="zen-mode" bind:this={zenButton} onclick={onzen}>Zen mode</button>
      <button type="button" class="tonal" class:primary={cardOpen} aria-haspopup="dialog" data-testid="model-card" onclick={oncard}>Model card</button>
      {#each buttons as b (b.id)}
        {#if b.url}
          <a class="button tonal" href={b.url} target="_blank" rel="noopener noreferrer" data-testid="open-{b.id}">{b.id === 'sbml4humans' ? 'sbml4humans' : 'petab.de'}</a>
        {:else}
          <button type="button" class="tonal" disabled title="{b.label}: {why}" aria-describedby="explore-viewers-why" data-testid="open-{b.id}">{b.id === 'sbml4humans' ? 'sbml4humans' : 'petab.de'}</button>
        {/if}
      {/each}
      <button type="button" class="tonal" data-testid="share" onclick={onshare}>Share</button>
      <button type="button" class="tonal" data-testid="export" disabled={!canExport} onclick={onexport}>Export</button>
    </span>
  </div>
  <p class="prov">
    {provenance.join(' · ')} · data: <a href={href('study', run.study_key)}>{run.study_key}</a>
    {#if buttons.some((b) => !b.url)}<span class="sr-only" id="explore-viewers-why">{why}</span>{/if}
  </p>
</header>

<style>
  .head { padding: 8px 16px 8px; border-bottom: 1px solid var(--atlas-border); background: var(--atlas-surface); }
  .crumbs { font-size: var(--pkv-text-sm); color: var(--atlas-ink-2); }
  .crumbs a { color: inherit; }
  .title { display: flex; align-items: center; gap: 10px; margin-top: 2px; }
  h1 { margin: 0; font-size: 1.3rem; }
  .tonal { padding: 4px 12px; }
  .actions { margin-left: auto; display: inline-flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .prov { margin: 2px 0 0; font-size: var(--pkv-text-sm); color: var(--atlas-ink-2); }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
