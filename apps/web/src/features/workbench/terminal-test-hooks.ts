import { readTerminalRendererText } from "@sigo/terminal-renderer/client";

// Acceptance hook `window.sigoTerminalScreen.screenText`: reads text drawn by the renderer for a Pane on a canvas
// (rendering happens inside the renderer, so acceptance can no longer intercept fillText). Only present in dev server and test builds (`VITE_SIGO_TEST_HOOKS=1`, `pnpm build:test`);
// folded out in production builds so page scripts cannot read terminal screen text.

let exposed = false;

/** Call on first terminal mount; subsequent calls are no-ops. */
export function exposeTerminalScreenHooks(): void {
  if (exposed) return;
  exposed = true;
  if (!import.meta.env.DEV && import.meta.env.VITE_SIGO_TEST_HOOKS !== "1") return;
  Object.defineProperty(window, "sigoTerminalScreen", {
    value: { screenText: readTerminalRendererText },
    configurable: true,
  });
}

/**
 * Acceptance hook `window.sigoPanelCommits`: re-render commit count per Tab panel (`space:tab`, SIGO-298).
 * Mounted Tab panels are skipped via memo; switching tabs only increments counts for the outgoing and incoming Tabs.
 * Present only in dev server and test builds.
 */
const panelCommits = new Map<string, number>();

export function countPanelCommit(key: string): void {
  if (!import.meta.env.DEV && import.meta.env.VITE_SIGO_TEST_HOOKS !== "1") return;
  if (!Reflect.has(window, "sigoPanelCommits"))
    Reflect.set(window, "sigoPanelCommits", panelCommits);
  panelCommits.set(key, (panelCommits.get(key) ?? 0) + 1);
}
