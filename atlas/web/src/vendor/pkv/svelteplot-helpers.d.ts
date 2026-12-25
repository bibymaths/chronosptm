// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/svelteplot-helpers.d.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
declare module 'svelteplot/helpers/math.js' {
  export function confidenceInterval(
    data: { x: number; y: number }[],
    predict: (x: number) => number,
    confidenceLevel: number,
  ): (x: number) => { x: number; left: number; right: number }
}
declare module '*.ttf?inline' {
  const url: string
  export default url
}
