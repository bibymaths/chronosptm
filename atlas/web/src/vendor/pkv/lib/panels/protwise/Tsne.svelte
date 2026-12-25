<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/protwise/Tsne.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts">
  import Embedding from './Embedding.svelte'
  import type { PanelProps } from '../types'
  let { bundle, report }: PanelProps = $props()
</script>
<Embedding {bundle} {report} method="tsne" />
