import { join } from "node:path";

import { expect, type Browser, type Page } from "@playwright/test";

import { createTestAccount, type TestAccount } from "../../apps/relay/test/accounts.ts";
import type { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runDevices, runLogin, skipLocalOnboarding } from "./companion-fixture.ts";
import { cleanUp } from "./core-fixture.ts";
import {
  environmentRequest,
  proveGrant,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";
import { signInLocalOwner } from "./local-environment.ts";
import { seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

// 账号夹具上的环境：本地 Worker（账号 + 中继）+ `sigo login` 挂到账号的真实 Companion。
// 浏览器和 Node 侧设备都只经中继的端到端加密隧道访问环境，与线上一致；没有本机配对入口。

export interface LinkedEnvironmentOptions {
  browser: Browser;
  /** 测试根目录：Companion 状态放在 `<root>/state`，服务数据放在 `<root>/service`。 */
  root: string;
  /** Companion 的 HC_SOCKET；不涉及终端的协议测试可指向不存在的 socket。 */
  coreSocket: string;
  /** 额外的 core socket（SIGO_CORE_SOCKETS）。 */
  coreSockets?: string[];
  /** 透传给 Companion 的额外环境变量（例如推送网关）。 */
  env?: NodeJS.ProcessEnv;
  /** 账号显示名。 */
  accountName?: string;
  accountEmail?: string;
  github?: ReturnType<typeof fakeGitHub>;
}

export interface LinkedEnvironment {
  site: AccountSite;
  owner: TestAccount;
  /** Companion 与 CLI 共用的环境变量（含状态目录与服务地址）。 */
  env: NodeJS.ProcessEnv;
  companion: ReturnType<typeof runCompanion>;
  target: EnvironmentTarget;
  /** Web 上经中继打开这台电脑的地址（`/computers/<环境 id>?service=…`）。 */
  remoteHref: string;
  /** 让页面以账号所有者登录（打开 remoteHref 前调用）。 */
  signIn(page: Page): Promise<void>;
  /**
   * 让页面以本机主人身份进入同一个 Companion 的本机工作台（ADR-0014），返回本机工作台地址
   * `<本机监听>/computers/<环境 id>`。用于「本机页面 + 经中继的受信设备」同时在场的场景。
   */
  signInLocal(page: Page): Promise<string>;
  /** Node 侧设备：请中继代签 grant 并在隧道里兑换，返回 AccessSession。 */
  trust(device: TestDevice, label?: { name: string; kind: string }): Promise<string>;
  /**
   * 在环境本机对所有「新设备已连接」选「是我」（`sigo devices confirm`），并等这些页面收起提示，
   * 让只关心终端的测试不被提示横幅打扰。
   */
  confirmDevices(...pages: Page[]): Promise<void>;
  /** 重启 Companion（同一状态目录），等它重新接入中继。 */
  restartCompanion(): Promise<void>;
  dispose(): Promise<void>;
}

async function readEnvironments(site: AccountSite, owner: TestAccount) {
  const response = await site.service.fetch("/v1/account/environments", {
    headers: { Authorization: `Bearer ${owner.sessionToken}` },
  });
  const body = (await response.json()) as {
    environments: { id: string; publicKey: string; online: boolean }[];
  };
  return body.environments;
}

async function readAccountToken(site: AccountSite, owner: TestAccount) {
  const response = await site.service.fetch("/api/auth/token", {
    headers: { Authorization: `Bearer ${owner.sessionToken}` },
  });
  return ((await response.json()) as { token: string }).token;
}

export async function startLinkedEnvironment(
  options: LinkedEnvironmentOptions,
): Promise<LinkedEnvironment> {
  const { browser, root } = options;
  // 本机页面（signInLocal）直接进工作台；首次启动引导由 local-environment.spec 验。
  skipLocalOnboarding(join(root, "state"));
  const site = await startAccountSite({
    persistRoot: join(root, "service"),
    ...(options.github && { github: options.github }),
  });
  let stopCompanion: (() => Promise<void>) | undefined;
  try {
    const owner = await createTestAccount(await site.service.d1(), {
      name: options.accountName ?? "ada",
      ...(options.accountEmail && { email: options.accountEmail }),
    });
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...options.env,
      HOME: root,
      SIGO_STATE_DIR: join(root, "state"),
      SIGO_SERVICE_ORIGIN: site.service.origin.origin,
      HC_SOCKET: options.coreSocket,
      SIGO_CORE_SOCKETS: JSON.stringify(options.coreSockets ?? []),
      SIGO_PORT: "0",
    };
    delete env.SIGO_RELAY_ORIGIN;

    const confirm = await browser.newPage();
    try {
      await signInAs(confirm, site.service, owner.sessionToken);
      const login = runLogin(env);
      await confirm.goto((await login.verification).href);
      await confirm.getByRole("button", { name: "Confirm sign-in" }).click();
      const linked = await login.exit;
      expect(linked.code, linked.output).toBe(0);
    } finally {
      await confirm.close();
    }

    let companion = runCompanion(env);
    stopCompanion = companion.stop;
    await companion.origin;
    let environment: { id: string; publicKey: string } | undefined;
    await expect(async () => {
      const [first] = await readEnvironments(site, owner);
      expect(first?.online).toBe(true);
      environment = first;
    }).toPass({ timeout: 20_000 });
    if (!environment) throw new Error("Missing environment.");
    const target: EnvironmentTarget = {
      service: site.service.origin,
      webOrigin: site.service.webOrigin,
      environmentId: environment.id,
      pin: environment.publicKey,
      accountToken: await readAccountToken(site, owner),
    };
    // 这台电脑的环境工作台：`/computers/<环境 id>?service=…`（ADR-0011）。
    const remote = new URL(site.entry);
    remote.pathname = `/computers/${environment.id}`;

    return {
      site,
      owner,
      env,
      get companion() {
        return companion;
      },
      target,
      remoteHref: remote.href,
      async signIn(page) {
        await seedTerminalKeyboardCalibration(page, site.webOrigin);
        await signInAs(page, site.service, owner.sessionToken);
      },
      async signInLocal(page) {
        const origin = await companion.origin;
        await seedTerminalKeyboardCalibration(page, origin);
        await signInLocalOwner(page.context(), join(root, "state"), origin);
        return new URL(`/computers/${target.environmentId}`, origin).href;
      },
      async trust(device, label) {
        const response = await site.service.fetch(
          `/v1/account/environments/${target.environmentId}/grant`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${owner.sessionToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ key: device.key }),
          },
        );
        expect(response.status).toBe(200);
        const { grant } = (await response.json()) as { grant: string };
        const proof = await proveGrant(target, device);
        const reply = await environmentRequest(target, "/api/grant", {
          ...proof,
          grant,
          ...(label && { device: label }),
        });
        expect(reply.status).toBe(200);
        if (!reply.session) throw new Error("Missing access session.");
        return reply.session;
      },
      async confirmDevices(...pages) {
        // 侧栏只在本页经账号受信、读到目录后出现；先等每页都登记成设备再列，免得漏掉后登记的那台，
        // 它的「新设备已连接」会一直留在其他页上。
        for (const page of pages)
          await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeAttached({
            timeout: 15_000,
          });
        const listed = runDevices(env);
        expect(listed.code, listed.output).toBe(0);
        for (const [, id] of listed.output.matchAll(
          /^\s*([0-9a-f]{12})\s.*New device, unconfirmed$/gm,
        )) {
          if (!id) continue;
          const confirmed = runDevices(env, "confirm", id);
          expect(confirmed.code, confirmed.output).toBe(0);
        }
        for (const page of pages)
          await expect(
            page.getByText("just connected to this computer through your account."),
          ).toHaveCount(0, {
            timeout: 15_000,
          });
      },
      async restartCompanion() {
        await companion.stop();
        companion = runCompanion(env);
        await companion.origin;
        // 中继的在线状态可能还停在上一条连接上：以隧道里能拿到挑战为准。
        await expect(async () => {
          const reply = await environmentRequest(target, "/api/challenge", { purpose: "connect" });
          expect(reply.status).toBe(200);
        }).toPass({ timeout: 20_000 });
      },
      async dispose() {
        await cleanUp(() => companion.stop(), site.dispose);
      },
    };
  } catch (error) {
    // 保留启动错误，同时回收已启动的 Companion 和账号站。
    await cleanUp(() => stopCompanion?.(), site.dispose).catch(() => undefined);
    throw error;
  }
}
