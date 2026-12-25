<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/plot/CustomMark.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<!-- GENERATED wrapper (see src/lib/plot/README in index.ts): records the mark for exports, then renders SveltePlot's mark. -->
<script lang="ts">
  import { CustomMark as Mark } from 'svelteplot'
  import { untrack } from 'svelte'
  import { registerMark } from './context'

  /** glyph: how exporters should draw this mark ('ring' | 'cross' | 'triangle'). */
  let { glyph, ...props }: Record<string, any> = $props()
  registerMark('CustomMark', () => props, untrack(() => glyph))
</script>

<Mark {...props as any} />
