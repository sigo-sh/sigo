import { markLocalEnvironment, WebAssets } from "@sigo/companion/web-assets";

import { workbenchHeaders } from "./workbench-headers.ts";

export interface WorkbenchAssetsOptions {
  /** Account service: page CSP allows its Relay WebSocket (SIGO-167). */
  service?: URL;
  /**
   * Local environment id: written into the SPA shell's local environment marker, matching the
   * Companion-hosted local page (ADR-0014), so Web knows a local Environment is connected without
   * reading from a Host API.
   */
  environmentId?: string;
}

/** Static assets for the desktop workbench (ADR-0011): protocol handler serves files directly from the web build output without going through a local listener. */
export class WorkbenchAssets extends WebAssets {
  constructor(directory: string, options: WorkbenchAssetsOptions = {}) {
    const { service, environmentId } = options;
    super(directory, {
      headers: workbenchHeaders(service),
      ...(environmentId !== undefined && {
        transformShell: (html: string) => markLocalEnvironment(html, environmentId),
      }),
    });
  }
}
