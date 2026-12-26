// dist/shell.json, the files the service worker keeps for offline use (vite.config.ts writes it after the build):
// `files`, cached when the worker installs; `variants`, the instruction-set builds of atlas-core, cached
// only when the page names them: the ones this browser validated (src/lib/platform/caps.ts validatedVariants), never
// the others.
export const VARIANT = /^wasm\/atlas\/atlas-core-[a-z0-9]+\.wasm$/

export function shellManifest(files: string[], version: string): { version: string; files: string[]; variants: string[] } {
  return { version, files: ['./', ...files.filter((f) => !VARIANT.test(f))], variants: files.filter((f) => VARIANT.test(f)) }
}
