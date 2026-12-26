<script lang="ts">
  // The top bar on every page: the atlas's name (a link to Home), search, and the theme toggle. No sidebar of pages.
  import { app } from '../../vendor/pkv/lib/ui/state.svelte'
</script>

<header class="top">
  <a class="brand" href="#/"><span class="mark" aria-hidden="true"></span>chronosptm atlas</a>
  <button class="ghost" onclick={() => (app.paletteOpen = true)} aria-keyshortcuts="Control+K Meta+K" data-testid="open-palette">Search or jump… <kbd>Ctrl K</kbd></button>
  <span class="grow"></span>
  <button class="ghost" onclick={() => app.setTheme(app.theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${app.theme === 'dark' ? 'light' : 'dark'} theme`}>{app.theme === 'dark' ? '☀' : '☾'}</button>
</header>

<style>
  .top { grid-area: top; display: flex; align-items: center; gap: var(--pkv-space-4); padding: 6px var(--pkv-space-4); border-bottom: 1px solid var(--pkv-border); background: var(--pkv-surface); min-height: 48px; }
  .brand { font-weight: 700; color: var(--pkv-ink); text-decoration: none; display: flex; gap: 8px; align-items: center; letter-spacing: -0.01em; }
  .mark { width: 18px; height: 18px; border-radius: 5px; background: linear-gradient(135deg, #e69f00 0 50%, #56b4e9 50% 100%); display: inline-block; }
  .grow { flex: 1; }
  kbd { font-size: var(--pkv-text-xs); border: 1px solid var(--pkv-border); border-radius: 4px; padding: 0 4px; margin-left: 4px; color: var(--pkv-ink-2); }
</style>
