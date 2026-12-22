import type { NativeResult } from '../native';

/** Web search and page reading (apps/desktop/src/web). A search key can be saved or cleared but never read back. */
export interface WebBackendState {
  id: string;
  name: string;
  needsKey: boolean;
  needsUrl: boolean;
  keyUrl: string | null;
  /** Ready to use: a key is saved, an address is set, or it needs neither. */
  configured: boolean;
  last4: string | null;
}

export interface WebState {
  backend: string;
  searxngUrl: string | null;
  /** Models may open any public address, not only found ones (set only in a native dialog). Older apps lack it. */
  openAny?: boolean;
  /** Keys are kept encrypted by the system (otherwise only until Quo quits). */
  secure: boolean;
  backends: WebBackendState[];
}

export interface WebToolResult {
  text: string;
  display?: Record<string, unknown>;
}

export interface DesktopWeb {
  state: () => Promise<NativeResult<WebState>>;
  configure: (patch: { backend?: string; searxngUrl?: string | null }) => Promise<NativeResult<WebState>>;
  /** Any public address, or only found ones. Turning it on shows a native dialog; the answer comes back in the state. Older apps lack it. */
  openAny?: (on: boolean) => Promise<NativeResult<WebState>>;
  /** Sites the person allowed in the approval window ("Allow this site"). The page can list them and take them off, never add one. */
  sites?: () => Promise<NativeResult<string[]>>;
  /** Takes one site off the list, or all of them (no site). Returns what is left. */
  forgetSite?: (site?: string) => Promise<NativeResult<string[]>>;
  setKey: (backend: string, key: string) => Promise<NativeResult<WebState>>;
  clearKey: (backend: string) => Promise<NativeResult<WebState>>;
  allow: (sessionId: string, urls: string[]) => Promise<NativeResult<unknown>>;
  search: (sessionId: string, query: string, options?: { count?: number; compact?: boolean }) => Promise<NativeResult<WebToolResult>>;
  read: (sessionId: string, url: string, options?: { compact?: boolean }) => Promise<NativeResult<WebToolResult>>;
}

/** The web bridge, or null in the browser and in desktop builds from before it. */
export const webBridge = (): DesktopWeb | null => (typeof window === 'undefined' ? null : window.quoDesktop?.web ?? null);
