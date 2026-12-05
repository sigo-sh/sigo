import type { OpenLivePreviewResponse } from "@sigo/bots/contract";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";

/**
 * Open an authenticated Live Preview using the platform's credential handoff (Decision 0050):
 * - Desktop: opens a separate isolated BrowserWindow via the Electron host bridge.
 * - Web: opens a new browser tab to Companion's one-time `/preview/redeem?grant=...` endpoint,
 *   which exchanges the single-use token for a scoped HttpOnly preview cookie and redirects.
 */
export async function launchAuthenticatedPreview(options: {
  readonly bridge: DesktopWorkbench | undefined;
  readonly grant: Extract<OpenLivePreviewResponse, { readonly ok: true }>;
}): Promise<void> {
  if (options.bridge?.livePreview) {
    await options.bridge.livePreview.open({
      title: options.grant.title,
      grantToken: options.grant.grantToken,
    });
    return;
  }
  window.open(options.grant.redeemPath, "_blank", "noopener,noreferrer");
}
