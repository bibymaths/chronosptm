<script lang="ts">
  // The top bar on every page: the atlas's name (a link to Home), and search. One theme (atlas.css), so no theme toggle. No sidebar of pages.
  import { app } from '../../vendor/pkv/lib/ui/state.svelte'
  import { site } from '../state.svelte'
</script>

<header class="top">
  <a class="brand" href="#/"><span class="mark" aria-hidden="true"></span>chronosptm atlas</a>
  {#if site.atlas?.json.invented}<span class="invented" data-testid="invented-chip" title="Every value in snapshot {site.atlas.json.snapshot} is invented, to show the atlas working">invented data</span>{/if}
  <button class="ghost" onclick={() => (app.paletteOpen = true)} aria-keyshortcuts="Control+K Meta+K" data-testid="open-palette">Search or jump… <kbd>Ctrl K</kbd></button>
  <span class="grow"></span>
</header>

<style>
  .top { grid-area: top; display: flex; align-items: center; gap: var(--pkv-space-4); padding: 6px var(--pkv-space-4); border-bottom: 1px solid var(--pkv-border); background: var(--pkv-surface); min-height: 48px; }
  .invented { font-size: var(--pkv-text-xs); font-weight: 600; color: var(--atlas-change); border: 1px solid var(--atlas-change); border-radius: 999px; padding: 0 8px; line-height: 1.5; }
  .brand { font-weight: 700; color: var(--pkv-ink); text-decoration: none; display: flex; gap: 8px; align-items: center; letter-spacing: -0.01em; }
  .mark { width: 18px; height: 18px; border-radius: 5px; background: linear-gradient(135deg, var(--atlas-fit) 0 50%, var(--atlas-meas) 50% 100%); display: inline-block; }
  .grow { flex: 1; }
  kbd { font-size: var(--pkv-text-xs); border: 1px solid var(--pkv-border); border-radius: 4px; padding: 0 4px; margin-left: 4px; color: var(--pkv-ink-2); }
</style>
