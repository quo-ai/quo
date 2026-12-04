import compatWasm from '@wllama/wllama-compat/wasm/wllama.wasm?url';

/**
 * wllama's build for browsers without JSPI or relaxed SIMD (Safari, older browsers), hosted by the app: left to itself,
 * wllama fetches it from jsDelivr. Its worker code is inside the wasm file (wllama 4). Its own file so only those browsers
 * load it (localEngine.ts); the build names it wllama-compat-*, cached on first use (vite.config.ts), and the desktop app
 * leaves it out (it never needs it).
 */
export const WLLAMA_COMPAT = { wasm: compatWasm };
