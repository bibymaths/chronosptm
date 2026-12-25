<!-- chronosptm atlas: adapted from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/ui/SectionView.svelte and src/App.svelte (context options); BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- Changed: the panels of every section of one bundle on the Run page, chosen by a tab list instead of the viewer's
     route; the viewer's own PanelCard draws each panel from the bundle's own tables. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import type { LoadedBundle } from '../../vendor/pkv/lib/model/bundle'
  import { app, SECTIONS } from '../../vendor/pkv/lib/ui/state.svelte'
  import { PANELS } from '../../vendor/pkv/lib/panels/registry'
  import { availability } from '../../vendor/pkv/lib/panels/availability'
  import PanelCard from '../../vendor/pkv/lib/panels/PanelCard.svelte'
  import ContextBar from '../../vendor/pkv/lib/ui/ContextBar.svelte'
  import Overview from '../../vendor/pkv/lib/ui/Overview.svelte'
  import { NETWORK_BY_REFERENCE, networkByReference, removedLines } from '../../vendor/pkv/lib/model/study'
  import { str } from '../../vendor/pkv/lib/transforms/table'

  let { bundle, topic = $bindable('fit') }: { bundle: LoadedBundle; topic?: string } = $props()
  untrack(() => bundle.setCondition(app.ctx.condition))
  const topics = SECTIONS.filter((s) => s.id !== 'compare')
  const panels = $derived(PANELS.filter((p) => p.topic === topic && (p.workflow === 'any' || bundle.meta.workflows.includes(p.workflow))))
  const counts = $derived(Object.fromEntries(topics.map((s) => [s.id, PANELS.filter((p) => p.topic === s.id && (p.workflow === 'any' || bundle.meta.workflows.includes(p.workflow)) && availability(p, bundle).ok).length])))
  const notes = $derived.by(() => {
    const m = bundle.meta
    const out: { id: string; text: string }[] = []
    if (topic === 'network' && networkByReference(m)) out.push({ id: 'network-reference', text: NETWORK_BY_REFERENCE })
    if (topic === 'parameters') for (const line of removedLines(m)) out.push({ id: 'removed-parameter', text: `${line}. Not estimated, and not counted as fitted.` })
    if ((topic === 'network' || topic === 'dynamics') && m.latentTfs?.tfs.length) out.push({ id: 'latent-tfs', text: `${m.latentTfs.tfs.map((t) => t.tf).join(', ')}: ${m.latentTfs.label}. No data; the activity is a fitted curve, informed by ${m.latentTfs.tfs.length === 1 ? 'its' : 'their'} targets.` })
    return out
  })
  let ctxOpts = $state.raw<{ proteins: string[]; sites: Record<string, string[]>; layers: string[] }>({ proteins: [], sites: {}, layers: [] })
  $effect(() => {
    if (!bundle.hasTable('state_index')) return
    bundle.table('state_index').then((t) => {
      const P = str(t, 'protein'),
        S = str(t, 'psite'),
        L = str(t, 'layer')
      const sites: Record<string, string[]> = {}
      for (let i = 0; i < t.rows; i++) if (S[i]) (sites[P[i]!] ??= []).push(S[i]!)
      ctxOpts = { proteins: [...new Set(P.filter(Boolean) as string[])].sort(), sites, layers: [...new Set(L.filter(Boolean) as string[])] }
    })
  })
</script>

<div class="tabs" role="tablist" aria-label="Sections of the viewer’s panels">
  {#each topics as s (s.id)}
    <button role="tab" aria-selected={topic === s.id} class:on={topic === s.id} onclick={() => (topic = s.id)} title={s.hint} data-testid={`run-tab-${s.id}`}>{s.label}{s.id !== 'overview' ? ` (${counts[s.id] ?? 0})` : ''}</button>
  {/each}
</div>
<ContextBar proteins={ctxOpts.proteins} sites={ctxOpts.sites} layers={ctxOpts.layers} />
<div role="tabpanel">
  {#if topic === 'overview'}
    {#key app.ctx.condition}<Overview {bundle} />{/key}
  {:else}
    {#each notes as n}<p class="note" data-testid={`section-note-${n.id}`}>{n.text}</p>{/each}
    {#if !panels.length}<p class="empty">No panels in this section for a {bundle.meta.workflows.join('/')} bundle.</p>{/if}
    {#key `${bundle.meta.bundleId}\u0000${app.ctx.condition}\u0000${topic}`}
      {#each panels as def (def.id)}<PanelCard {def} {bundle} />{/each}
    {/key}
  {/if}
</div>

<style>
  .tabs { display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 1px solid var(--pkv-border); margin: 0 0 var(--pkv-space-3); }
  .tabs button { border: 1px solid transparent; border-bottom: none; background: transparent; border-radius: 6px 6px 0 0; padding: 6px 12px; }
  .tabs button.on { background: var(--pkv-surface); border-color: var(--pkv-border); font-weight: 600; }
  .note { background: var(--pkv-warn-bg); border: 1px solid var(--pkv-warn-border); color: var(--pkv-warn-ink); border-radius: 8px; padding: 6px 10px; margin: 0 0 var(--pkv-space-3); font-size: var(--pkv-text-sm); }
</style>
