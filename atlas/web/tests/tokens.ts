// The atlas's one colour theme, Muted Pastels on dark grey (the user's choice, 2026-12-26; atlas.css). atlas.css
// declares each as --atlas-<name>; tests/unit/theme.test.ts checks the two against each other. The pages read atlas.css
// alone, so this is the tests' copy (the e2e tests read it too).
export type TokenName =
  | 'bg' | 'surface' | 'surface-2' | 'border' | 'border-strong' | 'ink' | 'ink-2' | 'ink-3' | 'accent' | 'accent-ink' | 'accent-soft' | 'change' | 'change-soft' | 'up' | 'down' | 'net-bg' | 'glyph' | 'level-1' | 'level-2' | 'ring' | 'halo-up' | 'halo-down' | 'grid' | 'scrim' | 'meas' | 'fit' | 'axis' | 'mint'

export const PASTEL: Record<TokenName, string> = {
  bg: '#2c2c2c',
  surface: '#333333',
  'surface-2': '#393939',
  border: '#444444',
  'border-strong': '#5a5a5a',
  ink: '#e4e4e4',
  'ink-2': '#c4c4c4',
  'ink-3': '#a8a8a8',
  accent: '#b39cd0',
  'accent-ink': '#2c2c2c',
  'accent-soft': '#3d3745',
  change: '#ffd6a5',
  'change-soft': '#4a3f31',
  up: '#ffadad',
  down: '#a0c4ff',
  'net-bg': '#292929',
  glyph: '#b39cd0',
  'level-1': '#a8dadc',
  'level-2': '#b39cd0',
  ring: '#a8dadc',
  'halo-up': '#ffadad',
  'halo-down': '#a0c4ff',
  grid: '#3a3a3a',
  scrim: 'rgba(0, 0, 0, 0.55)',
  meas: '#a8dadc',
  fit: '#ffc1cc',
  axis: '#888888',
  mint: '#b9e4c9',
}
