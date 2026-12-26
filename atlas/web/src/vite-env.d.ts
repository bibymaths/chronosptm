/// <reference types="svelte" />
/// <reference types="vite/client" />
declare const __BUILD_MODE__: 'single' | 'pages'
declare const __APP_VERSION__: string
/** the sha256 of the wasm/manifest.json the build ships (vite.config.ts); null where there was none */
declare const __WASM_MANIFEST_SHA256__: string | null
