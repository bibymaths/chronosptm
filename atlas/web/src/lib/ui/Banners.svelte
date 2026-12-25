<script lang="ts">
  // What the visitor must know before reading anything: a file that was refused (its sha256 differs from atlas.json),
  // a file that could not be read, and limited mode (what this browser lacks and what is slower because of it).
  import { site } from '../state.svelte'
  let limitedOpen = $state(false)
</script>

<div class="banners">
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
  .dismiss { padding: 0 6px; font-size: var(--pkv-text-xs); }
</style>
