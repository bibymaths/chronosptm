// The atlas's colour tokens: Slate (light) and Midnight (dark), from the spec's Look section
// (docs/superpowers/specs/2026-12-25-explore-the-model-design.md); the scrim behind a dialog or drawer is the v3
// mockup's --scrim (docs/superpowers/mockups/2026-12-25-explore-the-model-v3.html). atlas.css declares each as
// --atlas-<name>; tests/unit/theme.test.ts checks the two against each other. The pages read atlas.css alone, so this
// is the tests' copy (the e2e tests read it too).
export type TokenName =
  | 'bg' | 'surface' | 'surface-2' | 'border' | 'border-strong' | 'ink' | 'ink-2' | 'ink-3' | 'accent' | 'accent-ink' | 'accent-soft' | 'change' | 'change-soft' | 'up' | 'down' | 'net-bg' | 'glyph' | 'level-1' | 'level-2' | 'ring' | 'halo-up' | 'halo-down' | 'grid' | 'scrim'

export const SLATE: Record<TokenName, string> = {
  bg: '#eef1f5',
  surface: '#ffffff',
  'surface-2': '#f3f5f8',
  border: '#dfe4ea',
  'border-strong': '#c3cbd5',
  ink: '#0f172a',
  'ink-2': '#3d4a5c',
  'ink-3': '#606f86',
  accent: '#0f766e',
  'accent-ink': '#ffffff',
  'accent-soft': '#dcf2ef',
  change: '#be185d',
  'change-soft': '#fbe2ee',
  up: '#b45309',
  down: '#1d4ed8',
  'net-bg': '#ffffff',
  glyph: '#1e293b',
  'level-1': '#14b8a6',
  'level-2': '#99e6dc',
  ring: '#0d9488',
  'halo-up': '#f2a541',
  'halo-down': '#6ea8fe',
  grid: '#edf1f5',
  scrim: 'rgba(15, 23, 42, 0.3)',
}

export const MIDNIGHT: Record<TokenName, string> = {
  bg: '#0b0f1a',
  surface: '#121829',
  'surface-2': '#182036',
  border: '#232c45',
  'border-strong': '#33405f',
  ink: '#e7eaf6',
  'ink-2': '#b4bcd3',
  'ink-3': '#8e97b2',
  accent: '#9d99ff',
  'accent-ink': '#12113a',
  'accent-soft': '#25264d',
  change: '#ff9e57',
  'change-soft': '#3d2a1c',
  up: '#ffb45c',
  down: '#6cc4ff',
  'net-bg': '#080b14',
  glyph: '#c9d1e8',
  'level-1': '#7f7bff',
  'level-2': '#5ad1ff',
  ring: '#5ad1ff',
  'halo-up': '#ff9a3c',
  'halo-down': '#3cb4ff',
  grid: '#1a2236',
  scrim: 'rgba(0, 0, 0, 0.5)',
}
