<script lang="ts">
  import type { Atlas } from '../lib/data/atlas'
  let { atlas }: { atlas: Atlas } = $props()
  const files = $derived(atlas.json.files)
  let filter = $state('')
  const shown = $derived(filter ? files.filter((f) => f.path.includes(filter) || f.kind.includes(filter)) : files)
</script>

<header class="page-head"><h1>Files</h1><span class="sub">{files.length} files listed in atlas.json, plus atlas.json and SHA256SUMS</span></header>
<p class="lede">Every file of the snapshot with its size, sha256, kind and licence. A download is the file as stored; check it with <code>sha256sum</code> against the value here (or SHA256SUMS). The atlas reads a file only after it has matched its sha256.</p>
<label>Filter <input type="search" bind:value={filter} placeholder="path or kind" /></label>
<!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrollable region must take keyboard focus: axe scrollable-region-focusable) -->
<div class="scroll" role="region" aria-label="Snapshot files" tabindex="0">
  <table class="data" data-testid="files">
    <thead><tr><th scope="col">path</th><th scope="col">kind</th><th scope="col">bytes</th><th scope="col">sha256</th><th scope="col">licence</th></tr></thead>
    <tbody>
      <tr><td><a href={atlas.snap.url('atlas.json')} download="atlas.json">atlas.json</a></td><td>manifest</td><td class="num">–</td><td class="muted">the list itself (not listed in it)</td><td>–</td></tr>
      <tr><td><a href={atlas.snap.url('SHA256SUMS')} download="SHA256SUMS">SHA256SUMS</a></td><td>checksums</td><td class="num">–</td><td class="muted">sha256 of every file below</td><td>–</td></tr>
      {#each shown as f (f.path)}
        <tr data-path={f.path}>
          <td><a href={atlas.snap.url(f.path)} download={f.path.split('/').pop()}>{f.path}</a></td>
          <td>{f.kind}</td>
          <td class="num">{f.bytes.toLocaleString('en')}</td>
          <td class="sha">{f.sha256}</td>
          <td>{atlas.fileLicence(f.path)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
