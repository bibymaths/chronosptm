// chronosptm atlas: copied from phoskintime-vis v0.6.0 (e6263a3b8163899a9e857c7a75c7bf3b79773404), src/lib/derive/kinase.ts; BSD-3-Clause, © 2026 BioVisForge. See COPIED.md.
/**
 * Which kinase_activity representation the model's right-hand side integrates.
 * - rhs_pchip: dense samples of the PCHIP drive c_k·K(t) (PhosKinTime ≥ 0.7.0, N17 fixed);
 * - rhs_step: right-continuous step on the kinase grid (earlier bundles);
 * - export_linear: only the linearly interpolated export, which the RHS does not use.
 */
export type KinaseRepresentation = 'rhs_pchip' | 'rhs_step' | 'export_linear'

export function kinaseRepresentation(present: ReadonlySet<string>): KinaseRepresentation {
  return present.has('rhs_pchip') ? 'rhs_pchip' : present.has('rhs_step') ? 'rhs_step' : 'export_linear'
}

export function kinaseNote(main: KinaseRepresentation, missingReason: string | null): string {
  if (main === 'rhs_pchip') return 'Drawn as the RHS uses it: dense samples of the monotone PCHIP drive c_k·K(t) (representation “rhs_pchip”).'
  if (main === 'rhs_step') return 'Drawn as the RHS uses it: a right-continuous step on the kinase grid (backend.py:293-299, searchsorted(side="right") − 1, clamped to the first and last value). Toggle to overlay the linearly interpolated export (dashed), which differs between knots (KNOWN_ISSUES N17).'
  return `This bundle only has the linearly interpolated export (“export_linear”): ${missingReason ?? 'no rhs_step representation present.'} The model’s RHS uses a right-continuous step on the kinase grid instead (KNOWN_ISSUES N17), so the shape between knots shown here is not what the model integrates.`
}
