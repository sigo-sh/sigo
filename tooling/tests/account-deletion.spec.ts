import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { createTestAccount } from "../../apps/relay/test/accounts.ts";
import { signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runDevices, runLogin, runStatus } from "./companion-fixture.ts";
import { createDevice, environmentRequest, proveGrant } from "./environment-client.ts";

// 删除账号：Web 上删号后云端解除全部 EnvironmentLink；环境本机 `sigo status` 显示「账号已解除」，
// 环境上已信任的设备不受云端影响，仍能凭自己的密钥建立 AccessSession。
// 服务是本地 Worker（Miniflare + 已提交迁移），账号由夹具直接写入；Companion 与 CLI 都是真实进程。

let site: AccountSite | undefined;
let root: string | undefined;
let core: Server | undefined;
let companion: ReturnType<typeof runCompanion> | undefined;
let login: ReturnType<typeof runLogin> | undefined;

test.afterEach(async () => {
  login?.stop();
  await companion?.stop();
  core?.close();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  site = undefined;
  root = undefined;
  core = undefined;
  companion = undefined;
  login = undefined;
});

/** 只应答 hello 与空目录的 core 夹具；本用例不涉及终端。 */
async function startCore(socketPath: string) {
  const server = createServer((socket) => {
    let pending = "";
    // Companion 断开连接（重连、停止）后夹具还可能回写：EPIPE 不是被测行为，忽略，免得整个测试进程报错。
    socket.on("error", () => undefined);
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      pending += chunk;
      for (let newline = pending.indexOf("\n"); newline >= 0; newline = pending.indexOf("\n")) {
        const { id, method } = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        const result =
          method === "hello" ? { core: { id: "fixture-core" }, generation: 1 } : { terminals: [] };
        if (socket.writable) socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
      }
    });
  });
  server.listen(socketPath);
  await once(server, "listening");
  return server;
}

test.setTimeout(60_000);

test("deleting account in Web unlinks environment while keeping trusted devices local", async ({
  page,
}) => {
  site = await startAccountSite();
  const account = await createTestAccount(await site.service.d1(), { name: "Ada Lovelace" });
  root = mkdtempSync("/tmp/hb-delete-");
  const socketPath = join(root, "core.sock");
  core = await startCore(socketPath);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: root,
    HC_SOCKET: socketPath,
    SIGO_PORT: "0",
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_SERVICE_ORIGIN: site.service.origin.origin,
  };

  expect(runStatus(env)).toEqual({
    code: 0,
    output: expect.stringContaining("This computer is not linked to an account"),
  });

  // `sigo login` links the environment to the account.
  await signInAs(page, site.service, account.sessionToken);
  login = runLogin(env);
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "Confirm sign-in" }).click();
  expect((await login.exit).code).toBe(0);
  expect(runStatus(env)).toEqual({
    code: 0,
    output: expect.stringContaining("This computer is linked to an account"),
  });

  // 一台设备经账号代签接入，成为环境本机的 TrustedDevice。
  companion = runCompanion(env);
  await companion.origin;
  const listed = async () => {
    const response = await site!.service.fetch("/v1/account/environments", {
      headers: { Authorization: `Bearer ${account.sessionToken}` },
    });
    return (
      (await response.json()) as {
        environments: { id: string; publicKey: string; online: boolean }[];
      }
    ).environments[0];
  };
  await expect.poll(async () => (await listed())?.online, { timeout: 20_000 }).toBe(true);
  const environment = await listed();
  if (!environment) throw new Error("Missing environment.");
  const tokenResponse = await site.service.fetch("/api/auth/token", {
    headers: { Authorization: `Bearer ${account.sessionToken}` },
  });
  const target = {
    service: site.service.origin,
    webOrigin: site.service.webOrigin,
    environmentId: environment.id,
    pin: environment.publicKey,
    accountToken: ((await tokenResponse.json()) as { token: string }).token,
  };
  const device = await createDevice();
  const grant = await site.service.fetch(`/v1/account/environments/${environment.id}/grant`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${account.sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ key: device.key }),
  });
  const proof = await proveGrant(target, device);
  const redeemed = await environmentRequest(target, "/api/grant", {
    ...proof,
    grant: ((await grant.json()) as { grant: string }).grant,
  });
  expect(redeemed.status).toBe(200);

  // Delete account from Web "My computers".
  await page.goto(site.entry);
  await expect(page.getByRole("list", { name: "Computers" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Delete account…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete account Ada Lovelace?" });
  await expect(dialog).toContainText("1 computer will be unlinked");
  await dialog.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Sigo" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Account deleted");

  const status = runStatus(env);
  expect(status.code, status.output).toBe(0);
  expect(status.output).toContain("Account unlinked");
  expect(status.output).toContain("1 trusted device can still access this computer");

  // Cloud never touches the environment's TrustedDevice list; it remains local and unrevoked.
  const devices = runDevices(env);
  expect(devices.code, devices.output).toBe(0);
  expect(devices.output).toContain("Devices that can access this computer (1):");
  expect(devices.output).not.toContain("Revoked or denied");
});
