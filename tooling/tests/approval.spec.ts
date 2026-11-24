import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, test, type Page } from "@playwright/test";

import { createTestAccount, type TestAccount } from "../../apps/relay/test/accounts.ts";
import { signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runDevices, runLogin } from "./companion-fixture.ts";
import { startCore } from "./core-fixture.ts";
import {
  commitGrant,
  createDevice,
  environmentRequest,
  proveDevice,
  proveGrant,
  randomToken,
  verificationCode,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";

// Seam 2：真实 Companion（`herdbeat login` 挂到账号）+ 隔离 core（HERDBEAT_TEST_HC 时为真实 core，否则协议夹具）
// + 本地 Worker。环境开启「新设备需批准」后，账号代签的 grant 只换来 PendingApproval：
// 新设备与批准方（环境本机 CLI、受信 Web）各自算出同一个核对码，批准同事务建立 TrustedDevice 与 AccessSession；
// 过期与拒绝都让该设备无法访问；开关只能在本机或受信设备上改，云端代签的凭据改不了。

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

const TEN_MINUTES = 10 * 60 * 1000;

let root: string;
let site: AccountSite;
let core: Awaited<ReturnType<typeof startCore>>;
let companion: ReturnType<typeof runCompanion>;
let env: NodeJS.ProcessEnv;
let owner: TestAccount;
let target: EnvironmentTarget;
let environmentName: string;
let remoteHref: string;
let trusted: Page;

async function accountToken(account: TestAccount) {
  const response = await site.service.fetch("/api/auth/token", {
    headers: { Authorization: `Bearer ${account.sessionToken}` },
  });
  return ((await response.json()) as { token: string }).token;
}

/** 新设备请中继代签 grant 并在隧道里出示；返回环境的回复与设备签过的 grant 挑战（核对码的握手记录）。 */
async function requestAccess(device: TestDevice, label: { name: string; kind: string }) {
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
  const reply = await environmentRequest(target, "/api/grant", { ...proof, grant, device: label });
  return { reply, challenge: proof.challenge, nonce: proof.nonce };
}

function approvalStatus(session: string | null) {
  return environmentRequest(target, "/api/approval", {}, session);
}

/** 把某台设备的 PendingApproval 到期时间拨到过去，模拟 10 分钟已过（Companion 的时钟不可控）。 */
function expireApprovals() {
  const db = new DatabaseSync(join(root, "state", "access.sqlite"));
  try {
    db.prepare("UPDATE pending_approvals SET expires_at = ?").run(Date.now() - 1);
  } finally {
    db.close();
  }
}

function requestBanner(page: Page, name: string) {
  return page.getByRole("status").filter({ hasText: `${name} 请求访问` });
}

function shortId(output: string, name: string) {
  const match = new RegExp(`^\\s*([0-9a-f]{12})\\s+${name}\\s`, "m").exec(output);
  if (!match?.[1]) throw new Error(output);
  return match[1];
}

test.beforeAll(async ({ browser }) => {
  root = mkdtempSync("/tmp/hb-ap-");
  core = await startCore(join(root, "core"), "approval-probe");
  site = await startAccountSite({ persistRoot: join(root, "service") });
  owner = await createTestAccount(await site.service.d1(), { name: "ada" });
  env = {
    ...process.env,
    HOME: root,
    HERDBEAT_STATE_DIR: join(root, "state"),
    HERDBEAT_SERVICE_ORIGIN: site.service.origin.origin,
  };
  delete env.HERDBEAT_RELAY_ORIGIN;
  trusted = await browser.newPage();
  await signInAs(trusted, site.service, owner.sessionToken);
  const login = runLogin(env);
  await trusted.goto((await login.verification).href);
  await trusted.getByRole("button", { name: "确认登录" }).click();
  const linked = await login.exit;
  expect(linked.code, linked.output).toBe(0);

  companion = runCompanion({ ...env, HC_SOCKET: core.socketPath, HERDBEAT_PORT: "0" });
  await companion.origin;
  let environment: { id: string; name: string; publicKey: string } | undefined;
  await expect(async () => {
    const response = await site.service.fetch("/v1/account/environments", {
      headers: { Authorization: `Bearer ${owner.sessionToken}` },
    });
    const body = (await response.json()) as {
      environments: { id: string; name: string; publicKey: string; online: boolean }[];
    };
    expect(body.environments[0]?.online).toBe(true);
    environment = body.environments[0];
  }).toPass({ timeout: 20_000 });
  if (!environment) throw new Error("Missing environment.");
  environmentName = environment.name;
  target = {
    service: site.service.origin,
    webOrigin: site.service.webOrigin,
    environmentId: environment.id,
    pin: environment.publicKey,
    accountToken: await accountToken(owner),
  };
  const href = new URL(site.entry);
  href.searchParams.set("remote", environment.id);
  remoteHref = href.href;

  // 开关默认关闭：第一台设备（受信 Web）直接经 grant 接入。
  await trusted.goto(remoteHref);
  await expect(trusted.getByRole("link", { name: "approval-probe" })).toBeVisible();
});

test.afterAll(async () => {
  await Promise.all([companion?.stop(), site?.dispose(), core?.stop()]);
  if (root) rmSync(root, { recursive: true, force: true });
});

test("受信 Web 开启「新设备需批准」；云端代签的 grant 只得到待批准，改不了开关", async () => {
  expect(runDevices(env).output).toContain("新设备需批准：关闭");
  await trusted.getByRole("link", { name: "设备", exact: true }).click();
  const toggle = trusted.getByRole("switch", { name: "新设备需批准" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(runDevices(env).output).toContain("新设备需批准：开启");

  // 服务（云端）为账号里任意一把设备钥代签 grant：环境只建 PendingApproval，不下发可用的 AccessSession。
  const intruder = await createDevice();
  const { reply } = await requestAccess(intruder, { name: "Intruder", kind: "computer" });
  expect(reply.status).toBe(202);
  const pending = reply.session ?? null;
  expect(pending).toEqual(expect.any(String));
  const challenge = await environmentRequest(
    target,
    "/api/challenge",
    { purpose: "policy" },
    pending,
  );
  expect(challenge.status).toBe(401);
  const forged = await intruder.prove("policy", "A".repeat(43));
  for (const session of [pending, null]) {
    const change = await environmentRequest(
      target,
      "/api/policy",
      { ...forged, policy: "trust" },
      session,
    );
    expect(change.status).toBe(401);
  }
  expect(
    (
      await environmentRequest(
        target,
        "/api/connect",
        await proveDevice(target, intruder, "connect"),
      )
    ).status,
  ).toBe(401);
  expect(runDevices(env).output).toContain("新设备需批准：开启");
  await trusted.reload();
  await expect(trusted.getByRole("switch", { name: "新设备需批准" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  // 清掉这条请求，后面的用例按设备名找请求。
  const denied = runDevices(env, "deny", shortId(runDevices(env).output, "Intruder"));
  expect(denied.code, denied.output).toBe(0);
});

test("两侧核对码一致；herdbeat devices approve 同事务建立 TrustedDevice 与 AccessSession", async () => {
  const phone = await createDevice();
  const { reply, challenge, nonce } = await requestAccess(phone, {
    name: "Pixel 8",
    kind: "phone",
  });
  expect(reply.status).toBe(202);
  const session = reply.session ?? null;
  const code = await verificationCode(target.pin, phone.key, challenge, nonce);

  const waiting = await approvalStatus(session);
  expect(waiting.status).toBe(200);
  const { state, expiresAt } = waiting.body as { state: string; expiresAt: number };
  expect(state).toBe("pending");
  expect(expiresAt - Date.now()).toBeGreaterThan(TEN_MINUTES - 60_000);
  expect(expiresAt - Date.now()).toBeLessThanOrEqual(TEN_MINUTES);

  // 环境本机：守护进程提示请求，CLI 列出同一个核对码。
  await expect
    .poll(() => companion.output())
    .toContain(`Pixel 8（手机）请求访问这台电脑，核对码 ${code}`);
  const listed = runDevices(env);
  expect(listed.output).toMatch(new RegExp(`Pixel 8\\s+手机\\s+核对码 ${code}`));
  // 受信 Web：横幅显示同一个核对码。
  const banner = requestBanner(trusted, "Pixel 8");
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await expect(banner).toContainText(code);

  // 批准前，这台设备既没有可用会话也不能凭密钥直连。
  const before = await environmentRequest(
    target,
    "/api/challenge",
    { purpose: "devices" },
    session,
  );
  expect(before.status).toBe(401);
  expect(
    (await environmentRequest(target, "/api/connect", await proveDevice(target, phone, "connect")))
      .status,
  ).toBe(401);

  const approved = runDevices(env, "approve", shortId(listed.output, "Pixel 8").slice(0, 8));
  expect(approved.code, approved.output).toBe(0);
  expect(approved.output).toContain("已批准 Pixel 8");

  expect((await approvalStatus(session)).body).toEqual({ state: "approved" });
  const devices = await environmentRequest(
    target,
    "/api/devices",
    await proveDevice(target, phone, "devices", session),
    session,
  );
  expect(devices.status).toBe(200);
  const body = devices.body as {
    currentDeviceId: string;
    devices: { id: string; name: string; confirmed: boolean }[];
  };
  expect(body.devices.find(({ id }) => id === body.currentDeviceId)).toMatchObject({
    name: "Pixel 8",
    confirmed: true,
  });
  expect(
    (await environmentRequest(target, "/api/connect", await proveDevice(target, phone, "connect")))
      .status,
  ).toBe(200);
  await expect(banner).toHaveCount(0, { timeout: 15_000 });
  // 批准过的设备不再出现在请求列表里，也不能再被批准一次。
  expect(runDevices(env, "approve", shortId(listed.output, "Pixel 8")).code).toBe(1);
});

test("攻击者无法预先撞码：grant 挑战要先交设备承诺，看到挑战后换设备钥或随机数都被拒", async () => {
  // 旧口径下挑战接口不鉴权，被攻破的服务先拿到真挑战，再离线换设备钥去碰 40 位码。
  // 新口径要求设备在锁定 pin 后先交承诺（设备钥 + 随机数），挑战发出后能变的输入就都被承诺钉死了。
  const bare = await environmentRequest(target, "/api/challenge", { purpose: "grant" });
  expect.soft(bare.status).toBe(400);

  async function grantFor(device: TestDevice) {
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
    return ((await response.json()) as { grant: string }).grant;
  }

  // 中间人：先为一把钥交承诺拿到真挑战，再离线换钥，直到环境一侧的码首字符碰上受害设备的码。
  const victimCode = await verificationCode(
    randomToken(),
    (await createDevice()).key,
    randomToken(),
    randomToken(),
  );
  const committed = await createDevice();
  const handshake = await commitGrant(committed);
  const issued = await environmentRequest(target, "/api/challenge", {
    purpose: "grant",
    commitment: handshake.commitment,
  });
  const { challenge } = issued.body as { challenge: string };
  let forged: TestDevice | undefined;
  for (let attempt = 0; attempt < 1024 && !forged; attempt += 1) {
    const candidate = await createDevice();
    const code = await verificationCode(target.pin, candidate.key, challenge, handshake.nonce);
    if (code[0] === victimCode[0]) forged = candidate;
  }
  if (!forged) throw new Error("Grinding found no candidate.");
  const swapped = await environmentRequest(target, "/api/grant", {
    ...(await forged.prove("grant", challenge)),
    nonce: handshake.nonce,
    grant: await grantFor(forged),
    device: { name: "Grinder", kind: "computer" },
  });
  expect.soft(swapped.status).toBe(403);
  expect.soft(swapped.body).toEqual({ error: "invalid_grant" });

  // 同一把钥，揭示的随机数对不上承诺：同样拒绝。
  const honest = await createDevice();
  const proof = await proveGrant(target, honest);
  const reroll = await environmentRequest(target, "/api/grant", {
    ...proof,
    nonce: randomToken(),
    grant: await grantFor(honest),
    device: { name: "Reroller", kind: "computer" },
  });
  expect.soft(reroll.status).toBe(403);
  expect.soft(reroll.body).toEqual({ error: "invalid_grant" });

  const listed = runDevices(env).output;
  expect(listed).not.toContain("Grinder");
  expect(listed).not.toContain("Reroller");
});

test("核对码 10 分钟过期：过期后无法批准，重新请求换新码", async () => {
  const tablet = await createDevice();
  const first = await requestAccess(tablet, { name: "iPad Air", kind: "tablet" });
  expect(first.reply.status).toBe(202);
  const firstCode = await verificationCode(target.pin, tablet.key, first.challenge, first.nonce);
  const id = shortId(runDevices(env).output, "iPad Air");

  expireApprovals();
  expect((await approvalStatus(first.reply.session ?? null)).body).toEqual({ state: "expired" });
  expect(runDevices(env).output).not.toContain("iPad Air");
  const late = runDevices(env, "approve", id);
  expect(late.code).toBe(1);
  expect(
    (await environmentRequest(target, "/api/connect", await proveDevice(target, tablet, "connect")))
      .status,
  ).toBe(401);

  const second = await requestAccess(tablet, { name: "iPad Air", kind: "tablet" });
  expect(second.reply.status).toBe(202);
  const secondCode = await verificationCode(target.pin, tablet.key, second.challenge, second.nonce);
  expect(secondCode).not.toBe(firstCode);
  expect(runDevices(env).output).toMatch(new RegExp(`iPad Air\\s+平板\\s+核对码 ${secondCode}`));
  // 旧请求的会话在新请求被批准后也不会生效。
  expect(runDevices(env, "approve", id).code).toBe(0);
  expect((await approvalStatus(first.reply.session ?? null)).body).toEqual({ state: "expired" });
  expect((await approvalStatus(second.reply.session ?? null)).body).toEqual({ state: "approved" });
});

test("等待批准页显示核对码；受信 Web 上拒绝后显示「已拒绝」且无法访问", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await signInAs(other, site.service, owner.sessionToken);
    await other.goto(remoteHref);
    await expect(
      other.getByRole("heading", { name: `等待 ${environmentName} 批准` }),
    ).toBeVisible();
    const code = (await other.getByLabel("核对码").textContent())?.trim() ?? "";
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    await expect(other.getByText("分钟后失效，过期会自动换一个")).toBeVisible();

    const banner = trusted.getByRole("status").filter({ hasText: code });
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toContainText("请求访问");
    expect(runDevices(env).output).toContain(`核对码 ${code}`);
    await banner.getByRole("button", { name: "拒绝", exact: true }).click();
    await expect(banner).toHaveCount(0);

    await expect(other.getByRole("heading", { name: "已拒绝" })).toBeVisible({ timeout: 10_000 });
    await other.reload();
    await expect(other.getByRole("heading", { name: "已拒绝" })).toBeVisible();
    await expect(other.getByRole("link", { name: "approval-probe" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("等待中过期自动换码；受信 Web 批准后新设备自动打开电脑", async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await signInAs(other, site.service, owner.sessionToken);
    await other.goto(remoteHref);
    const shown = other.getByLabel("核对码");
    await expect(shown).toHaveText(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    const first = (await shown.textContent())?.trim() ?? "";

    expireApprovals();
    await expect(shown).not.toHaveText(first, { timeout: 15_000 });
    const second = (await shown.textContent())?.trim() ?? "";
    expect(second).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(runDevices(env).output).not.toContain(`核对码 ${first}`);

    const banner = trusted.getByRole("status").filter({ hasText: second });
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await banner.getByRole("button", { name: "批准", exact: true }).click();
    await expect(other.getByRole("link", { name: "approval-probe" })).toBeVisible({
      timeout: 15_000,
    });
    // 批准即视为本人确认，不再弹「新设备已连接」。
    await expect(trusted.getByRole("status").filter({ hasText: "刚通过你的账号连上" })).toHaveCount(
      0,
    );
  } finally {
    await context.close();
  }
});
