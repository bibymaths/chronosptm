<script lang="ts">
  // A drawer at the right edge of the window, over the page (a modal <dialog>: the page behind is inert, Escape or a
  // click beside it closes it, and the focus goes back to what opened it, also where the click moved no focus). The Model card and Data sources are drawers;
  // a page holds each once, and opens one at a time.
  import type { Snippet } from 'svelte'

  let { open = $bindable(false), title, sub = null, close, testid, children }: {
    open?: boolean
    title: string
    /** a line beside the title (the model's id) */
    sub?: string | null
    /** the close button's name in words ("Close the model card") */
    close: string
    testid: string
    children: Snippet
  } = $props()

  let dlg: HTMLDialogElement | undefined = $state()
  /** the button clicked, or what had the focus, when the drawer opened, to give the focus back */
  let opener: HTMLElement | null = null
  /** the control being clicked now: Safari does not focus a button it clicks, so the focus alone does not name it */
  let clicked: HTMLElement | null = null
  function note(e: MouseEvent) {
    clicked = e.target instanceof Element ? e.target.closest<HTMLElement>('button, a[href]') : null
    setTimeout(() => (clicked = null))
  }
  const id = $props.id()
  $effect(() => {
    if (!dlg) return
    if (open && !dlg.open) {
      opener = clicked ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
      dlg.showModal()
    } else if (!open && dlg.open) dlg.close()
  })
  function closed() {
    open = false
    if (opener?.isConnected) opener.focus()
    opener = null
  }
  // a click on the backdrop lands on the dialog itself (its content fills it)
  const beside = (e: MouseEvent) => e.target === dlg && (open = false)
</script>

<svelte:window onclickcapture={note} />

<dialog bind:this={dlg} class="drawer" aria-labelledby="{id}-title" data-testid={testid} onclose={closed} onclick={beside}>
  {#if open}
    <div class="inner">
      <div class="head">
        <h2 id="{id}-title">{title}</h2>
        {#if sub}<span class="sub">{sub}</span>{/if}
        <button type="button" class="ghost x" aria-label={close} title={close} onclick={() => (open = false)}>✕</button>
      </div>
      <div class="body" data-scroll-panel>
        {@render children()}
      </div>
    </div>
  {/if}
</dialog>

<style>
  .drawer {
    position: fixed; inset: 0 0 0 auto; margin: 0; width: min(520px, 100vw); max-width: 100vw; height: 100%; max-height: 100%; box-sizing: border-box; padding: 0;
    border: 0; border-left: 1px solid var(--atlas-border); background: var(--atlas-surface); color: var(--atlas-ink); box-shadow: -8px 0 28px color-mix(in srgb, var(--atlas-ink) 16%, transparent);
  }
  .drawer::backdrop { background: var(--atlas-scrim); }
  .inner { display: flex; flex-direction: column; height: 100%; }
  .head { display: flex; align-items: baseline; gap: 10px; padding: 14px 20px 10px; border-bottom: 1px solid var(--atlas-border); }
  h2 { margin: 0; font-size: 1.1rem; }
  .sub { color: var(--atlas-ink-3); font-size: var(--pkv-text-sm); overflow-wrap: anywhere; }
  .x { margin-left: auto; padding: 2px 9px; font-size: 1rem; }
  .body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 20px 24px; font-size: var(--pkv-text-sm); display: flex; flex-direction: column; gap: 14px; }
</style>
