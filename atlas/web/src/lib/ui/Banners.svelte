<script lang="ts">
  // What the visitor must know before reading anything: a file that was refused (its sha256 differs from atlas.json),
  // or that the snapshot was updated since the page read it (a tab left open across a deploy), or the site's own files
  // while the page loaded (wasm/load.ts), a file that could not
  // be read, limited mode (what this browser lacks and what is slower because of it), and, on
  // every page, that the snapshot's data are invented when atlas.json says so. And on Home after an old link landed
  // there, once, until dismissed: where its page went.
  import { router } from '../route.svelte'
  import { site } from '../state.svelte'
  import { SITE_UPDATED } from '../wasm/load'
  import Info from './Info.svelte'
  let limitedOpen = $state(false)
  const KEY = 'atlas.invented.dismissed'
  let inventedHidden = $state(((): boolean => { try { return sessionStorage.getItem(KEY) === '1' } catch { return false } })())
  function hideInvented() {
    inventedHidden = true
    try { sessionStorage.setItem(KEY, '1') } catch { /* storage refused: hidden for this page only */ }
  }
</script>

<div class="banners">
  {#if router.notice && router.route.page === 'home'}
    <div class="moved" role="status" data-testid="moved">
      <span data-testid="moved-text">{router.notice}</span>
      <button class="dismiss" onclick={() => (router.notice = null)}>Dismiss</button>
    </div>
  {/if}
  {#if site.atlas?.json.invented && !inventedHidden}
    <!-- one line, dismissed for the session; the top bar's "invented data" chip stays -->
    <div class="warn one" data-testid="invented" role="note">
      <span><b>Invented data.</b> Nothing in snapshot {site.atlas.json.snapshot} is measured or real.</span>
      <Info label="About the invented data" align="start" testid="invented-info">Every study, value, accession, citation and licence record in snapshot {site.atlas.json.snapshot} is invented, to show the atlas working. None is a measurement, a study or a model run.</Info>
      <button class="ghost dismiss" data-testid="invented-dismiss" onclick={hideInvented}>Dismiss</button>
    </div>
  {/if}
  {#if site.siteUpdated}
    <div class="warn" role="alert" data-testid="site-updated">{site.siteUpdated === 'open' ? 'This site was updated since this page was opened. Reload the page.' : SITE_UPDATED}</div>
  {/if}
  {#if site.updated}
    <div class="warn" role="alert" data-testid="updated">This snapshot was updated. Reload the page to see the new one.</div>
  {/if}
  {#each site.refused as r (r.path)}
    <div class="alert" role="alert" data-testid="refused"><b>Refused: {r.path}.</b> {r.message} Nothing from this file is shown.</div>
  {/each}
  {#each site.failed as f, i (i)}
    <div class="alert" role="alert" data-testid="failed"><b>Could not read {f.path}.</b> {f.message}</div>
  {/each}
  {#if site.caps?.limited}
    <div class="warn" data-testid="limited" role="status">
      <b>Limited mode.</b> This browser lacks {site.caps.missing.map((m) => m.what).join('; ')}.
      <button class="ghost dismiss" aria-expanded={limitedOpen} onclick={() => (limitedOpen = !limitedOpen)}>{limitedOpen ? 'Hide' : 'What is slower'}</button>
      {#if limitedOpen}
        <ul>{#each site.caps.missing as m}<li><b>No {m.what}:</b> {m.slower}</li>{/each}</ul>
      {/if}
    </div>
  {/if}
</div>

<style>
  ul { margin: 6px 0 0; padding-left: 1.2em; }
  .one { display: flex; align-items: center; gap: 8px; padding-top: 4px; padding-bottom: 4px; }
  .one .dismiss { margin-left: auto; }
  .dismiss { padding: 0 6px; font-size: var(--pkv-text-xs); }
  .moved { display: flex; align-items: baseline; gap: var(--pkv-space-3); background: var(--atlas-accent-soft); color: var(--atlas-accent); border-radius: 8px; padding: 8px 12px; margin: 0 0 12px; font-size: var(--pkv-text-sm); font-weight: 600; }
  .moved .dismiss { background: transparent; color: inherit; text-decoration: underline; text-underline-offset: 2px; }
</style>
