import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { createTestAccount } from "../../apps/relay/test/accounts.ts";
import { signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runLogin, runStatus } from "./companion-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  type TestDevice,
} from "./environment-client.ts";

// 删除账号：Web 上删号后云端解除全部 EnvironmentLink；环境本机 `herdbeat status` 显示「账号已解除」，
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
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      pending += chunk;
      for (let newline = pending.indexOf("\n"); newline >= 0; newline = pending.indexOf("\n")) {
        const { id, method } = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        const result =
          method === "hello" ? { core: { id: "fixture-core" }, generation: 1 } : { terminals: [] };
        socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
      }
    });
  });
  server.listen(socketPath);
  await once(server, "listening");
  return server;
}

/**
 * 账号解除后中继不再为这台电脑转发；已受信设备仍凭自己的密钥向 Access 证明身份。
 * 这里直接打 Companion 的本机监听（中继隧道最终转入的同一个 API）验证 Access 的判断。
 */
async function connectLocally(origin: string, device: TestDevice) {
  const post = (path: string, body: object) =>
    fetch(origin + path, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const { challenge } = (await (await post("/api/challenge", { purpose: "connect" })).json()) as {
    challenge: string;
  };
  return post("/api/connect", await device.prove("connect", challenge));
}

test.setTimeout(60_000);

test("Web 删除账号后环境显示「账号已解除」，已信任的设备仍能连接", async ({ page }) => {
  site = await startAccountSite();
  const account = await createTestAccount(await site.service.d1(), { name: "Ada Lovelace" });
  root = mkdtempSync("/tmp/hb-delete-");
  const socketPath = join(root, "core.sock");
  core = await startCore(socketPath);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: root,
    HC_SOCKET: socketPath,
    HERDBEAT_PORT: "0",
    HERDBEAT_STATE_DIR: join(root, "state"),
    HERDBEAT_SERVICE_ORIGIN: site.service.origin.origin,
  };

  expect(runStatus(env)).toEqual({
    code: 0,
    output: expect.stringContaining("这台电脑还没有挂到账号"),
  });

  // `herdbeat login` 把环境挂到账号。
  await signInAs(page, site.service, account.sessionToken);
  login = runLogin(env);
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "确认登录" }).click();
  expect((await login.exit).code).toBe(0);
  expect(runStatus(env)).toEqual({
    code: 0,
    output: expect.stringContaining("这台电脑挂在账号上"),
  });

  // 一台设备经账号代签接入，成为环境本机的 TrustedDevice。
  companion = runCompanion(env);
  const origin = await companion.origin;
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
  const proof = await proveDevice(target, device, "grant");
  const redeemed = await environmentRequest(target, "/api/grant", {
    ...proof,
    grant: ((await grant.json()) as { grant: string }).grant,
  });
  expect(redeemed.status).toBe(200);

  // Web「我的电脑」里删号。
  await page.goto(site.entry);
  await expect(page.getByRole("list", { name: "电脑列表" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "删除账号…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "删除账号 Ada Lovelace？" });
  await expect(dialog).toContainText("1 台电脑会解除链接");
  await dialog.getByRole("button", { name: "删除账号" }).click();
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("账号已删除");

  const status = runStatus(env);
  expect(status.code, status.output).toBe(0);
  expect(status.output).toContain("账号已解除");
  expect(status.output).toContain("已信任的 1 台设备仍能访问这台电脑");

  // 云端没有碰环境上的 TrustedDevice：设备仍凭自己的密钥建立会话。
  expect((await connectLocally(origin, device)).status).toBe(200);
});
