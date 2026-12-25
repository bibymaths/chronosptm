// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/export/fonts.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** The bundled UI/export font "PKV Sans" (OFL; see THIRD_PARTY.md), inlined as data URLs. */
import regular from '../../assets/fonts/PKVSans-Regular.ttf?inline'
import bold from '../../assets/fonts/PKVSans-Bold.ttf?inline'

export const FONT_FAMILY = 'PKV Sans'
export const fontDataUrl = { regular, bold }
export const fontBase64 = {
  regular: regular.slice(regular.indexOf(',') + 1),
  bold: bold.slice(bold.indexOf(',') + 1),
}

export function fontFaceCss(): string {
  return (
    `@font-face{font-family:'${FONT_FAMILY}';font-weight:400;src:url(${regular}) format('truetype');}` +
    `@font-face{font-family:'${FONT_FAMILY}';font-weight:700;src:url(${bold}) format('truetype');}`
  )
}
