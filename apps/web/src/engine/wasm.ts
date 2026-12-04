/**
 * Which wllama build runs in this browser, by wllama 4's own rule (Wllama.getWorkerResources): its main build needs JSPI
 * (it reads model files in pieces as it goes) and relaxed SIMD; without them it runs its compatibility build
 * (engine/compat.ts), except in Firefox, which keeps the main build unless it lacks relaxed SIMD. Both read files in
 * pieces, so a file of any size loads; only the main build without JSPI (Firefox) copies the whole file into its 4 GB of
 * memory, so a file of 2 GiB or more isn't offered there.
 */
export const hasJspi = (): boolean => typeof WebAssembly !== 'undefined' && 'Suspending' in WebAssembly;

// (func (result v128) (i8x16.relaxed_swizzle (i8x16.splat (i32.const 0)) (i8x16.splat (i32.const 0)))), as wllama checks it.
const RELAXED_SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11]);

export function hasRelaxedSimd(): boolean {
  try {
    return typeof WebAssembly !== 'undefined' && WebAssembly.validate(RELAXED_SIMD);
  } catch {
    return false;
  }
}

export interface Browser {
  firefox: boolean;
  jspi: boolean;
  relaxedSimd: boolean;
}

const thisBrowser = (): Browser => ({
  firefox: typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent),
  jspi: hasJspi(),
  relaxedSimd: hasRelaxedSimd(),
});

/** wllama runs its compatibility build here (which Quo hosts: engine/compat.ts). */
export const usesCompatBuild = (browser: Browser = thisBrowser()): boolean => (browser.firefox ? !browser.relaxedSimd : !(browser.jspi && browser.relaxedSimd));

/** Files of 2 GiB or more load here: the build reads the model in pieces (JSPI, or the compatibility build). */
export const loadsBigFiles = (browser: Browser = thisBrowser()): boolean => browser.jspi || usesCompatBuild(browser);
