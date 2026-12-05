import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { createTestAccount } from "../../apps/relay/test/accounts.ts";
import { normalizeComputerName } from "../../contexts/environment/src/contract.ts";
import { signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runLogin } from "./companion-fixture.ts";

// Real Companion: after `sigo login` links to an Account, the daemon connects to the local Worker's EnvironmentRelay
// using its Environment key without any shared secret. "My computers" shows online status and latency; stopping Companion
// shows offline; Companion reconnects automatically after the Relay restarts.

let site: AccountSite | undefined;
let root: string | undefined;
let companion: ReturnType<typeof runCompanion> | undefined;
let login: ReturnType<typeof runLogin> | undefined;

test.afterEach(async () => {
  login?.stop();
  await companion?.stop();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  site = undefined;
  root = undefined;
  companion = undefined;
  login = undefined;
});

test.setTimeout(90_000);

test("挂到账号的电脑用环境密钥连中继：在线带延迟、停掉后离线、中继重启后自动重连", async ({
  page,
}) => {
  root = mkdtempSync("/tmp/hb-relay-");
  site = await startAccountSite({ persistRoot: join(root, "service") });
  const { service } = site;
  const account = await createTestAccount(await service.d1(), { name: "ada" });
  await signInAs(page, service, account.sessionToken);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_SERVICE_ORIGIN: service.origin.origin,
  };
  // Ensure legacy explicit Relay configuration is not used.
  delete env.SIGO_RELAY_ORIGIN;

  login = runLogin(env);
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "Confirm sign-in" }).click();
  const result = await login.exit;
  expect(result.code, result.output).toBe(0);

  const row = page.getByRole("listitem", { name: normalizeComputerName(hostname()) });
  await page.goto(site.entry);
  await expect(row).toContainText("Offline");

  // Relay URL comes from the Service recorded by login; HC_SOCKET pointing to a non-existent core does not affect Relay connection.
  companion = runCompanion({
    ...env,
    HC_SOCKET: join(root, "missing-core.sock"),
    SIGO_PORT: "0",
  });
  await companion.origin;
  await expect(row).toContainText(/Online · \d+ ms/, { timeout: 20_000 });

  await service.restart();
  // After restart the DO has no connections; returning to online means Companion reconnected on its own and re-answered the challenge.
  await expect(async () => {
    const response = await fetch(new URL("/v1/account/environments", service.origin), {
      headers: { Authorization: `Bearer ${account.sessionToken}` },
    });
    const body = (await response.json()) as { environments: { online: boolean }[] };
    expect(body.environments[0]?.online).toBe(true);
  }).toPass({ timeout: 20_000 });
  await expect(row).toContainText(/Online · \d+ ms/, { timeout: 20_000 });

  await companion.stop();
  companion = undefined;
  await expect(row).toContainText("Offline", { timeout: 20_000 });
  await expect(row).toContainText("last online");
});
