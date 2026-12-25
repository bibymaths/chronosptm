<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/ui/RunHeader.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  // Header lines of the active bundle (schema 1.3–1.7, PhosKinTime docs/ecosystem/VIS_PROPOSAL.md): a schema newer
  // than this viewer knows, the study the run read, a model without data and a network stored by reference.
  import type { LoadedBundle } from '../model/bundle'
  import { adapterFor } from '../contracts/adapters/index'
  import { parseVersion } from '../contracts/version'
  import { newerSchemaNotice } from '../contracts/index'
  import { networkByReference, studyHeader } from '../model/study'

  let { bundle }: { bundle: LoadedBundle } = $props()
  const m = $derived(bundle.meta)
  const newer = $derived.by(() => {
    const v = parseVersion(m.schemaVersion)
    const a = v ? adapterFor(v.major) : undefined
    return v && a && v.minor > a.maxKnownMinor ? newerSchemaNotice(v.raw, `${v.major}.${a.maxKnownMinor}`) : null
  })
  const study = $derived(studyHeader(m))
  const reference = $derived(networkByReference(m))
</script>

{#if newer || study || m.fitted === false || reference}
  <div class="runhead" data-testid="run-header">
    {#if newer}<p class="warn" role="status" data-testid="newer-schema">{newer}</p>{/if}
    {#if study || m.fitted === false || reference}
      <p class="line">
        {#if study}<b data-testid="study-header">{study}</b>{/if}
        {#if m.fitted === false}<span class="badge" data-testid="unfitted-badge">Model without data: values given, not fitted</span>{/if}
        {#if reference}<span class="badge" data-testid="network-reference">Network stored by reference: not in this bundle</span>{/if}
      </p>
    {/if}
  </div>
{/if}

<style>
  .runhead { margin: 0 0 10px; font-size: var(--pkv-text-sm); }
  .warn { background: var(--pkv-warn-bg); border: 1px solid var(--pkv-warn-border); color: var(--pkv-warn-ink); border-radius: 8px; padding: 6px 10px; margin: 0 0 6px; }
  .line { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0; }
  .badge { border: 1px solid var(--pkv-warn-border); background: var(--pkv-warn-bg); color: var(--pkv-warn-ink); border-radius: 999px; padding: 1px 9px; }
</style>
