<script lang="ts">
  // The Explorer's header: where the model is (Home › its study › model, the page itself), its name, the model
  // switcher (ModelSwitcher.svelte), its provenance in one line, and its actions: Zen mode (lib/zen/Zen.svelte), the
  // Model card (ModelCard.svelte), the two external viewers (run/viewers.ts), Share (copies the link of this view) and
  // Export (the cards' curves as CSV).
  import type { Atlas } from '../data/atlas'
  import type { RunEntry } from '../data/types'
  import { headerProvenance } from '../data/words'
  import { href } from '../route.svelte'
  import { viewerButtons } from '../run/viewers'
  import ModelSwitcher from './ModelSwitcher.svelte'
  import Info from '../ui/Info.svelte'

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
  /** who fitted it, its fit in the words the switcher, the Model card and Study use (fitWords), when it was registered */
  const provenance = $derived(headerProvenance(run))
  let more = $state(false)
  let moreBox: HTMLElement | undefined = $state()
  $effect(() => {
    if (!more) return
    const away = (e: PointerEvent) => { if (moreBox && !moreBox.contains(e.target as Node)) more = false }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') more = false }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc) }
  })
</script>

<header class="head">
  <!-- one row: where it is, the run and its switcher, who fitted it (ⓘ), and the actions; the external viewers in ⋯ -->
  <div class="title">
    <nav aria-label="Breadcrumb" class="crumbs"><a href={href('home')}>Home</a> › <a href={href('study', run.study_key)}>{run.study_key}</a> › <span aria-current="page" class="here">model</span></nav>
    <h1>{run.run_id}</h1>
    <ModelSwitcher {atlas} {run} {siblings} {opensAt} {linkOf} {onchoose} />
    <Info label="About this run" align="start" testid="run-info">
      <span data-testid="header-provenance">{provenance.join(' · ')} · data: <a href={href('study', run.study_key)}>{run.study_key}</a></span>
    </Info>
    <span class="actions">
      <button type="button" class="tonal" title="The model's network alone, as livegraph draws it, with the knobs" data-testid="zen-mode" bind:this={zenButton} onclick={onzen}>Zen mode</button>
      <button type="button" class="tonal" class:primary={cardOpen} aria-haspopup="dialog" data-testid="model-card" onclick={oncard}>Model card</button>
      <button type="button" class="tonal" data-testid="share" onclick={onshare}>Share</button>
      <button type="button" class="tonal" data-testid="export" disabled={!canExport} onclick={onexport}>Export</button>
      <span class="more" bind:this={moreBox}>
        <button type="button" class="ghost icon" aria-label="More: open the model in an external viewer" title="Open the model in an external viewer" aria-expanded={more} data-testid="header-more" onclick={() => (more = !more)}>⋯</button>
        <span class="menu" class:open={more} data-testid="header-menu">
          {#each buttons as b (b.id)}
            {#if b.url}
              <a class="button tonal" href={b.url} target="_blank" rel="noopener noreferrer" data-testid="open-{b.id}" onclick={() => (more = false)}>{b.id === 'sbml4humans' ? 'sbml4humans' : 'petab.de'}</a>
            {:else}
              <button type="button" class="tonal" disabled title="{b.label}: {why}" aria-describedby="explore-viewers-why" data-testid="open-{b.id}">{b.id === 'sbml4humans' ? 'sbml4humans' : 'petab.de'}</button>
            {/if}
          {/each}
          {#if buttons.some((b) => !b.url)}<span class="why" id="explore-viewers-why">{why}</span>{/if}
        </span>
      </span>
    </span>
  </div>
</header>

<style>
  .head { padding: 6px 16px; border-bottom: 1px solid var(--atlas-border); background: var(--atlas-surface); }
  .title { display: flex; align-items: center; gap: 8px 10px; flex-wrap: wrap; min-width: 0; }
  .crumbs { font-size: var(--pkv-text-sm); color: var(--atlas-ink-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 32ch; }
  .crumbs a { color: inherit; }
  /* the run's id is the page's title, beside it: the crumb's last word is for a reader */
  .crumbs .here { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  h1 { margin: 0; font-size: 1.15rem; }
  .tonal { padding: 3px 10px; }
  .actions { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .more { position: relative; display: inline-flex; }
  .icon { padding: 2px 8px; font-size: 1rem; line-height: 1; }
  .menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 40; display: none; flex-direction: column; align-items: stretch; gap: 6px; padding: 8px; min-width: 200px; border-radius: 8px; background: var(--atlas-surface-2); border: 1px solid var(--atlas-border-strong); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); }
  .menu.open { display: flex; }
  .why { font-size: var(--pkv-text-xs); color: var(--atlas-ink-3); max-width: 240px; }
</style>
