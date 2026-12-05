import type { OpenLivePreviewResponse } from "@sigo/bots/contract";
import { environmentPreviewPath } from "@sigo/cloud-environments/contract";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import type { Workbench } from "../workbench/workbench-context.ts";

/**
 * Resolve the reachable authenticated Live Preview redeem URL for either:
 * - Local computer (`via === "local"`): Companion's dedicated isolated loopback origin (`http://127.0.0.1:<previewPort>/preview/redeem?grant=...`).
 * - Remote/Cloud computer (`via === "relay"`): Relay's proxied preview endpoint (`<service>/v1/environments/<envId>/preview/redeem?grant=...`).
 */
export function resolveAuthenticatedPreviewRedeemUrl(options: {
  readonly grant: Extract<OpenLivePreviewResponse, { readonly ok: true }>;
  readonly environmentId?: string | undefined;
  readonly workbench?: Workbench | undefined;
}): string {
  const { grant, environmentId, workbench } = options;
  const isLocal = environmentId !== undefined && workbench?.localEnvironmentId === environmentId;

  if (!isLocal && environmentId && workbench?.service) {
    const path = environmentPreviewPath(environmentId, grant.redeemPath);
    return new URL(path, workbench.service.origin).href;
  }

  if (grant.previewOrigin) {
    return new URL(grant.redeemPath, grant.previewOrigin).href;
  }

  return grant.redeemPath;
}

/**
 * Open an authenticated Live Preview using the platform's credential handoff (Decision 0050):
 * - Desktop: opens a separate isolated BrowserWindow via the Electron host bridge.
 * - Web: opens a new browser tab to either Companion's isolated loopback origin (local) or
 *   Relay's proxied `/v1/environments/:id/preview/redeem?grant=...` endpoint (remote/cloud).
 */
export async function launchAuthenticatedPreview(options: {
  readonly bridge: DesktopWorkbench | undefined;
  readonly grant: Extract<OpenLivePreviewResponse, { readonly ok: true }>;
  readonly environmentId?: string | undefined;
  readonly workbench?: Workbench | undefined;
}): Promise<void> {
  const redeemUrl = resolveAuthenticatedPreviewRedeemUrl(options);
  if (options.bridge?.livePreview) {
    await options.bridge.livePreview.open({
      title: options.grant.title,
      grantToken: options.grant.grantToken,
      ...(redeemUrl.startsWith("http://") || redeemUrl.startsWith("https://") ? { redeemUrl } : {}),
    });
    return;
  }
  window.open(redeemUrl, "_blank", "noopener,noreferrer");
}
