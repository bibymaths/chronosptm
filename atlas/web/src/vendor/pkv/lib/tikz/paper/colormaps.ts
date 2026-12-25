// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/tikz/paper/colormaps.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** Colour-blind safe colour maps whose lightness rises steadily, so they survive greyscale printing. */
import type { ColorModel } from './model'
import type { Colormap } from './settings'

const STOPS: Record<'viridis' | 'cividis' | 'greys' | 'diverging', string[]> = {
  viridis: ['#440154', '#482475', '#414487', '#355f8d', '#2a788e', '#21918c', '#22a884', '#44bf70', '#7ad151', '#bddf26', '#fde725'],
  cividis: ['#00224e', '#123570', '#3b496c', '#575d6d', '#707173', '#8a8678', '#a59c74', '#c3b369', '#e1cc55', '#f0d949', '#fee838'],
  greys: ['#1a1a1a', '#333333', '#4a4a4a', '#626262', '#7a7a7a', '#929292', '#a9a9a9', '#bfbfbf', '#d4d4d4', '#e9e9e9', '#fafafa'],
  // blue (negative) → neutral grey (centre) → pale yellow (positive), lightness strictly rising
  diverging: ['#08246b', '#0b3f94', '#1f5fae', '#4d7cb8', '#7c94b3', '#a3a3a3', '#c4a77d', '#dfae55', '#f0bd45', '#f9d766', '#fff3b0'],
}

/** Eleven stops from low to high. */
export function stopsFor(choice: Colormap, color: ColorModel): string[] {
  if (choice === 'screen') return Array.from({ length: 11 }, (_, i) => color.at(i / 10))
  return STOPS[choice === 'auto' ? (color.diverging ? 'diverging' : 'viridis') : choice]
}

export const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

export function sample(stops: string[], t: number): string {
  const u = Math.min(1, Math.max(0, t)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(u))
  const a = rgb(stops[i])
  const b = rgb(stops[i + 1])
  return '#' + a.map((v, k) => Math.round(v + (b[k] - v) * (u - i)).toString(16).padStart(2, '0')).join('')
}
