// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/ui/renderQueue.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Mount visible panels one at a time, yielding a frame between them, so the first panel paints
 * quickly and heavy panels do not block each other's first paint.
 */
const queue: (() => void)[] = []
let running = false

function nextFrame(): Promise<void> {
  return new Promise((res) => (typeof requestAnimationFrame === 'undefined' ? setTimeout(res, 0) : requestAnimationFrame(() => setTimeout(res, 0))))
}

export function enqueueRender(fn: () => void) {
  queue.push(fn)
  if (running) return
  running = true
  ;(async () => {
    while (queue.length) {
      queue.shift()!()
      await nextFrame()
    }
    running = false
  })()
}

/** True when no panel mount or table hand-off is waiting in the queue. */
export function renderQueueIdle(): boolean {
  return !running && !queue.length
}
