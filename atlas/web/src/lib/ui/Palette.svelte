<!-- chronosptm atlas: adapted from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/ui/CommandPalette.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- Changed: the commands are the atlas's pages, search.json entries and actions; same keyboard model and look. -->
<script lang="ts">
  import { app } from '../../vendor/pkv/lib/ui/state.svelte'
  import { site } from '../state.svelte'
  import { search } from '../search'
  import { hrefOf, href } from '../route.svelte'
  import type { SearchEntry } from '../data/types'

  let dlg: HTMLDialogElement | undefined = $state()
  let q = $state('')
  let sel = $state(0)
  let input: HTMLInputElement | undefined = $state()
  let entries = $state.raw<SearchEntry[]>([])
  $effect(() => {
    if (app.paletteOpen && site.atlas && !entries.length) site.atlas.search().then((e) => (entries = e), () => {})
  })

  interface Cmd {
    id: string
    label: string
    kind: string
    run: () => void
  }
  const go = (h: string) => () => (location.hash = h)
  const fixed = $derived<Cmd[]>([
    { id: 'p-home', label: 'Home', kind: 'Page', run: go('#/') },
    { id: 'p-about', label: 'About this snapshot', kind: 'Page', run: go(href('about')) },
    { id: 'p-files', label: 'Files', kind: 'Page', run: go(href('files')) },
    { id: 'p-sql', label: 'SQL', kind: 'Page', run: go(href('sql')) },
    { id: 'a-theme', label: `Switch to ${app.theme === 'dark' ? 'light' : 'dark'} theme`, kind: 'Action', run: () => app.setTheme(app.theme === 'dark' ? 'light' : 'dark') },
    { id: 'a-density', label: `Switch to ${app.density === 'compact' ? 'comfortable' : 'compact'} density`, kind: 'Action', run: () => app.setDensity(app.density === 'compact' ? 'comfortable' : 'compact') },
    { id: 'a-print', label: 'Print this page', kind: 'Action', run: () => window.print() },
  ])
  function score(label: string, query: string): number {
    if (!query) return 1
    const l = label.toLowerCase()
    const qq = query.toLowerCase()
    const at = l.indexOf(qq)
    return at >= 0 ? 1000 - at : -1
  }
  const results = $derived.by<Cmd[]>(() => {
    const a = fixed.map((c) => ({ c, s: score(c.label, q) })).filter((x) => x.s >= 0).sort((x, y) => y.s - x.s).map((x) => x.c)
    const b = search(entries, q, 40).map((h) => ({ id: `s-${h.page}`, label: h.label, kind: h.kind, run: go(hrefOf(h.page)) }))
    return q ? [...b, ...a].slice(0, 50) : a
  })

  $effect(() => {
    if (!dlg) return
    if (app.paletteOpen && !dlg.open) {
      q = ''
      sel = 0
      dlg.showModal()
      queueMicrotask(() => input?.focus())
    } else if (!app.paletteOpen && dlg.open) dlg.close()
  })
  function exec(c: Cmd | undefined) {
    if (!c) return
    app.paletteOpen = false
    c.run()
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      sel = Math.min(results.length - 1, sel + 1)
      e.preventDefault()
    } else if (e.key === 'ArrowUp') {
      sel = Math.max(0, sel - 1)
      e.preventDefault()
    } else if (e.key === 'Enter') {
      exec(results[sel])
      e.preventDefault()
    }
  }
  const optId = (c: Cmd) => `cmd-${c.id.replace(/[^A-Za-z0-9_-]/g, '_')}`
</script>

<dialog bind:this={dlg} class="palette" aria-label="Command palette" onclose={() => (app.paletteOpen = false)} data-testid="palette">
  <input bind:this={input} bind:value={q} oninput={() => (sel = 0)} onkeydown={onkey} type="search" placeholder="Gene, UniProt, site, study, DOI, kinase, TF, run, or an action…" aria-label="Command" aria-controls="palette-list" aria-activedescendant={results[sel] ? optId(results[sel]) : undefined} role="combobox" aria-expanded="true" data-testid="palette-input" />
  <ul id="palette-list" role="listbox" aria-label="Results">
    {#each results as c, i (c.id)}
      <li id={optId(c)} role="option" aria-selected={i === sel} class:sel={i === sel} onclick={() => exec(c)} onkeydown={() => {}} onmousemove={() => (sel = i)}>
        <span class="kind">{c.kind}</span> {c.label}
      </li>
    {:else}
      <li class="empty">No match</li>
    {/each}
  </ul>
  <p class="foot">↑ ↓ to move · Enter to open · Esc to close</p>
</dialog>

<style>
  dialog { border: 1px solid var(--pkv-border-strong); border-radius: 12px; padding: 0; width: min(620px, 92vw); background: var(--pkv-surface); color: var(--pkv-ink); box-shadow: var(--pkv-shadow-pop); margin-top: 12vh; }
  dialog::backdrop { background: rgba(10, 14, 22, 0.4); }
  input { width: 100%; border: none; border-bottom: 1px solid var(--pkv-border); padding: 14px 16px; font-size: 1rem; border-radius: 12px 12px 0 0; background: var(--pkv-surface); }
  input:focus-visible { outline: none; }
  ul { list-style: none; margin: 0; padding: 6px; max-height: 50vh; overflow: auto; }
  li { padding: 7px 10px; border-radius: 6px; cursor: pointer; font-size: var(--pkv-text-sm); }
  li.sel { background: var(--pkv-accent-soft); }
  .kind { display: inline-block; width: 64px; font-size: var(--pkv-text-xs); color: var(--pkv-ink-2); }
  .empty { color: var(--pkv-ink-2); cursor: default; }
  .foot { margin: 0; padding: 6px 14px 10px; font-size: var(--pkv-text-xs); color: var(--pkv-ink-2); }
</style>
