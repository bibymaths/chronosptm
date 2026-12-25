<!-- chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/panels/Loading.svelte; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md. -->
<script lang="ts"></script>

<div class="loading skeleton" role="status" aria-label="Loading"></div>
<style>
  .skeleton { height: 220px; border-radius: 5px; background: linear-gradient(90deg, var(--pkv-surface-2) 0%, var(--pkv-border) 50%, var(--pkv-surface-2) 100%); background-size: 200% 100%; animation: shimmer 1.4s ease-in-out infinite; }
  @keyframes shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  @media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
</style>
