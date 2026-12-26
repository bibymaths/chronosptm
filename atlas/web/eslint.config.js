import js from '@eslint/js'
import ts from 'typescript-eslint'
import svelte from 'eslint-plugin-svelte'
import globals from 'globals'

// After phoskintime-vis v0.6.0's eslint.config.js (same rules), with the atlas's own ignores.
export default ts.config(
  { ignores: ['src/vendor/pkv/lib/contracts/generated/', 'src/vendor/livegraph/viewer.js', 'dist/', 'node_modules/', 'public/', 'test-results/', 'playwright-report/', 'measurements/', 'tests/unit/fixtures/'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node, __BUILD_MODE__: 'readonly', __APP_VERSION__: 'readonly' } } },
  { files: ['**/*.svelte', '**/*.svelte.ts'], languageOptions: { parserOptions: { parser: ts.parser } } },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'svelte/require-each-key': 'off',
      'svelte/prefer-svelte-reactivity': 'off',
      // the site makes no request to another origin (CLAUDE rule 5): never fetch an absolute URL
      'no-restricted-syntax': ['error', { selector: "CallExpression[callee.name='fetch'] > Literal[value=/^(https?:)?\\/\\//]", message: 'The atlas never fetches from another origin.' }],
    },
  },
)
