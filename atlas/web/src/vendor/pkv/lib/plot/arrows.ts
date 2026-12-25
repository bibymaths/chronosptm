// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/plot/arrows.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/** A finite-difference segment and its anchor (the segment midpoint), in data units. */
export interface ArrowSegment {
  x0: number
  y0: number
  x1: number
  y1: number
  x: number
  y: number
}

/**
 * Clockwise rotation from north, in degrees, of the segment as DRAWN: the direction comes from
 * the pixel positions fx(x), fy(y), not from data units. With unequal x and y scales a data-space
 * atan2(dx, dy) points the wrong way. Screen y grows downwards.
 */
export function pixelAngle(fx: (v: number) => number, fy: (v: number) => number, d: ArrowSegment): number {
  return (Math.atan2(fx(d.x1) - fx(d.x0), -(fy(d.y1) - fy(d.y0))) * 180) / Math.PI
}
