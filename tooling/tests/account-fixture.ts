import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import { expect, type Page } from "@playwright/test";
import { Miniflare } from "miniflare";

import { fakeGitHub, GITHUB_AUTHORIZE_URL } from "../../apps/relay/test/fake-github.ts";
import { startService, type TestService } from "../../apps/relay/test/service.ts";
import { webAssetConfig } from "./web-assets-config.ts";

// Browser fixture for account routes: standalone hosted Web site + local Worker (Account Service), with a fake GitHub instead of real OAuth.

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (!address || typeof address === "string") throw new Error("No free port.");
  return address.port;
}

/**
 * Simulate the user clicking "Authorize" or "Cancel" on GitHub's consent page. Playwright does not intercept
 * subsequent requests in a redirect chain, so this intercepts the Service's sign-in entrypoint, captures its
 * response (including the OAuth state cookie), and rewrites the GitHub redirect directly to the callback.
 */
export async function routeGitHub(
  page: Page,
  github: ReturnType<typeof fakeGitHub>,
  approve = true,
) {
  // Local workbench sign-in carries `?origin=` (to return to the local page); intercept that too.
  await page.route(/\/v1\/web\/sign-in\/github(?:\?.*)?$/, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const authorize = new URL(response.headers()["location"] ?? "");
    expect(authorize.origin + authorize.pathname).toBe(GITHUB_AUTHORIZE_URL);
    const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
    callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
    if (approve) callback.searchParams.set("code", github.authorize());
    else callback.searchParams.set("error", "access_denied");
    await route.fulfill({ response, headers: { ...response.headers(), location: callback.href } });
  });
  // Fallback: treat any real request to GitHub as a test bug.
  await page.route("https://github.com/**", (route) => route.abort());
}

/**
 * Start an Account Service ("self-hosted service") on a free port on 127.0.0.1. `declaredOrigin` simulates
 * configuring SIGO_SERVICE_ORIGIN to a different address; returns the actual reachable `address`.
 */
export async function startLocalService(options: {
  webOrigin: string;
  github?: ReturnType<typeof fakeGitHub>;
  bindings?: Record<string, string>;
  persistRoot?: string;
  declaredOrigin?: string;
}): Promise<{ service: TestService; address: URL }> {
  const port = await freePort();
  const address = new URL(`http://127.0.0.1:${port}`);
  const service = await startService({
    origin: options.declaredOrigin ?? address.origin,
    port,
    webOrigin: options.webOrigin,
    ...(options.github && { outbound: options.github.outbound }),
    ...(options.bindings && { bindings: options.bindings }),
    ...(options.persistRoot && { persistRoot: options.persistRoot }),
  });
  return { service, address };
}

export interface AccountSite {
  service: TestService;
  /** Static hosted Web origin. */
  webOrigin: string;
  /** Web entry ("My computers", or sign-in when unauthenticated): `${Web}/?service=<service origin>`. */
  entry: string;
  dispose(): Promise<void>;
}

export async function startAccountSite(
  options: {
    github?: ReturnType<typeof fakeGitHub>;
    bindings?: Record<string, string>;
    persistRoot?: string;
  } = {},
): Promise<AccountSite> {
  const webHost = new Miniflare({
    modules: true,
    script: "export default { fetch(request, env) { return env.ASSETS.fetch(request); } };",
    assets: {
      directory: fileURLToPath(new URL("../../apps/web/dist", import.meta.url)),
      binding: "ASSETS",
      // Same config as the official site (reads apps/web/wrangler.jsonc): fall back to SPA shell when a path matches no asset.
      assetConfig: webAssetConfig(),
    },
    host: "127.0.0.1",
  });
  const webOrigin = (await webHost.ready).origin;
  const { service } = await startLocalService({ webOrigin, ...options });
  const entry = new URL("/", webOrigin);
  entry.searchParams.set("service", service.origin.origin);
  return {
    service,
    webOrigin,
    entry: entry.href,
    async dispose() {
      await service.dispose();
      await webHost.dispose();
    },
  };
}

/** Open pages signed into the given account session by seeding the Bearer token into localStorage (same key as Web sign-in). */
export async function signInAs(page: Page, service: TestService, sessionToken: string) {
  await page.addInitScript(([key, token]) => localStorage.setItem(key, token), [
    `sigo-account:${service.origin.origin}`,
    sessionToken,
  ] as const);
}
