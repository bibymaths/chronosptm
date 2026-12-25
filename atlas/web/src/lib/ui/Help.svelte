<script lang="ts">
  let { open = $bindable(false) }: { open?: boolean } = $props()
  let dlg: HTMLDialogElement | undefined = $state()
  $effect(() => {
    if (!dlg) return
    if (open && !dlg.open) dlg.showModal()
    else if (!open && dlg.open) dlg.close()
  })
</script>

<dialog bind:this={dlg} aria-labelledby="help-title" onclose={() => (open = false)}>
  <h2 id="help-title">Keyboard</h2>
  <dl class="kv">
    <dt><kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>K</kbd></dt><dd>search the snapshot, jump to a page, run an action</dd>
    <dt><kbd>/</kbd></dt><dd>focus the search box of the home page</dd>
    <dt><kbd>?</kbd></dt><dd>this help</dd>
    <dt><kbd>Tab</kbd></dt><dd>move through links, buttons and each panel’s ⋯ menu (export, data, link)</dd>
    <dt><kbd>Esc</kbd></dt><dd>close a dialog or menu</dd>
  </dl>
  <h2>Kinds of value</h2>
  <p>Every plot and table names the kind of each value in words: <b>measured</b> (a study’s values, as the public export holds them), <b>derived (ptmcurve)</b> (ptmcurve’s posterior curves), <b>model (&lt;run&gt;)</b> (a fitted PhosKinTime, KinOpt or TFOpt run), and <b>computed by the atlas</b> (a summary this site computes, with its method stated). They are never mixed in one series.</p>
  <button onclick={() => (open = false)}>Close</button>
</dialog>

<style>
  dialog { border: 1px solid var(--pkv-border-strong); border-radius: 12px; background: var(--pkv-surface); color: var(--pkv-ink); max-width: 560px; box-shadow: var(--pkv-shadow-pop); }
  dialog::backdrop { background: rgba(10, 14, 22, 0.4); }
  h2 { font-size: 1rem; margin: 0 0 8px; }
  p { font-size: var(--pkv-text-sm); }
  kbd { font-size: var(--pkv-text-xs); border: 1px solid var(--pkv-border); border-radius: 4px; padding: 0 4px; }
</style>
