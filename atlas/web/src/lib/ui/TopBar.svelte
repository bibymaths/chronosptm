<script lang="ts">
  import { app } from '../../vendor/pkv/lib/ui/state.svelte'
  import { site } from '../state.svelte'
  let { onhelp }: { onhelp: () => void } = $props()
</script>

<header class="top">
  <button class="ghost icon" aria-label={app.sidebarOpen ? 'Hide the navigation' : 'Show the navigation'} aria-expanded={app.sidebarOpen} aria-controls="side-nav" onclick={() => (app.sidebarOpen = !app.sidebarOpen)}>☰</button>
  <a class="brand" href="#/"><span class="mark" aria-hidden="true"></span>chronosptm atlas</a>
  {#if site.atlas}<span class="snap" title="the snapshot this site reads">snapshot <code>{site.atlas.json.snapshot}</code></span>{/if}
  <span class="grow"></span>
  <button class="ghost" onclick={() => (app.paletteOpen = true)} aria-keyshortcuts="Control+K Meta+K" data-testid="open-palette">Search or jump… <kbd>Ctrl K</kbd></button>
  <button class="ghost" onclick={() => app.setTheme(app.theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${app.theme === 'dark' ? 'light' : 'dark'} theme`}>{app.theme === 'dark' ? '☀' : '☾'}</button>
  <button class="ghost" onclick={onhelp} aria-label="Keyboard shortcuts" aria-keyshortcuts="?">?</button>
</header>

<style>
  .top { grid-area: top; display: flex; align-items: center; gap: var(--pkv-space-2); padding: 6px var(--pkv-space-4); border-bottom: 1px solid var(--pkv-border); background: var(--pkv-surface); min-height: 48px; }
  .brand { font-weight: 700; color: var(--pkv-ink); text-decoration: none; display: flex; gap: 8px; align-items: center; letter-spacing: -0.01em; }
  .mark { width: 18px; height: 18px; border-radius: 5px; background: linear-gradient(135deg, #e69f00 0 50%, #56b4e9 50% 100%); display: inline-block; }
  .snap { font-size: var(--pkv-text-xs); color: var(--pkv-ink-2); }
  .grow { flex: 1; }
  kbd { font-size: var(--pkv-text-xs); border: 1px solid var(--pkv-border); border-radius: 4px; padding: 0 4px; margin-left: 4px; color: var(--pkv-ink-2); }
  .icon { font-size: 1.1rem; }
</style>
