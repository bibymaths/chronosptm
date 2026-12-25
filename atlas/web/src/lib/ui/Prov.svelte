<script lang="ts">
  // The provenance footer of every atlas plot and table: the study, its citation (the curator's text; when none was
  // given, the DOI and the source and the words "no citation was given"), licence, the snapshot name and the sha256 of each snapshot file the values come from.
  import type { AtlasProvenance } from '../../vendor/pkv/lib/export/settings'
  let { prov, method = null }: { prov: AtlasProvenance | null; method?: string | null } = $props()
</script>

{#if prov}
  <footer class="prov" data-testid="provenance">
    <p><b>Values:</b> {prov.kinds.join('; ')}. <b>Snapshot</b> {prov.snapshot}.</p>
    {#if method}<p><b>Method:</b> {method}</p>{/if}
    {#each prov.studies as s (s.key)}
      <p><b>Study</b> <a href={`#/study/${encodeURIComponent(s.key)}`}>{s.key}</a>:
        {#if s.citation}<span data-testid="citation">{s.citation}</span>; DOI {#if s.doi}<code>{s.doi}</code>{:else}not stated{/if};
        {:else}<span class="muted">no citation was given</span>; DOI {#if s.doi}<code>{s.doi}</code>{:else}not stated{/if}; source {s.source ?? 'not stated'};
        {/if} licence {s.licence ?? 'not stated'}.</p>
    {/each}
    {#each prov.licences as l}<p>{l}</p>{/each}
    <ul>
      {#each prov.files as f (f.path)}<li><code>{f.path}</code> sha256 <code class="sha">{f.sha256}</code></li>{/each}
    </ul>
  </footer>
{/if}

<style>
  .prov { border-top: 1px solid var(--pkv-border); margin-top: var(--pkv-space-2); padding-top: 4px; font-size: var(--pkv-text-xs); color: var(--pkv-ink-2); }
  .prov p { margin: 2px 0; }
  ul { margin: 2px 0; padding-left: 1.2em; }
  .sha { word-break: break-all; }
  .muted { color: var(--pkv-ink-3); }
</style>
