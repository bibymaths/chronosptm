// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/metrics.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
// Advance widths (1/1000 em) of PKV Sans Regular for ASCII 32..126, read from the bundled TTF.
// pdfLaTeX's Helvetica is narrower for almost every glyph, so these bound both engines.
const ASCII = [260,269,408,646,572,831,732,225,300,300,551,572,268,322,268,372,572,572,572,572,572,572,572,572,572,572,268,268,572,572,572,434,899,639,650,632,730,556,519,728,741,339,273,619,524,907,760,781,605,781,622,549,556,731,600,930,586,566,572,329,372,329,572,444,281,561,615,480,615,564,344,615,618,258,258,534,258,935,618,605,615,615,413,479,361,618,508,786,529,510,470,380,551,380,572]

/** Width of a string at `pt`, in mm. Non-ASCII glyphs (Greek, operators) count as 0.7 em. */
export function textWidth(s: string, pt: number): number {
  let u = 0
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    u += c >= 32 && c < 127 ? ASCII[c - 32] : 700
  }
  return (u / 1000) * pt * PT_MM
}
export const PT_MM = 25.4 / 72.27
/** Height of one line of text at `pt` (ascender to descender, with a little air), mm. */
export const lineHeight = (pt: number) => 1.2 * pt * PT_MM
