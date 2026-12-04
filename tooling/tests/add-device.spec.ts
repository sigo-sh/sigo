import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, test } from "@playwright/test";

import { Access } from "../../contexts/access/src/application/access.ts";
import { addDeviceWithCode, AddDeviceRefused } from "../../contexts/access/src/client.ts";
import type { AddDeviceCode } from "../../contexts/access/src/contract.ts";
import { nodePhone } from "./add-device-phone.ts";
import { runDevices } from "./companion-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// Seam 2：「添加手机」二维码。真实 Companion（`sigo login` 挂到账号）+ 本地 Worker（不涉及终端，不起 core）。
// ticket 由环境本机签发（与桌面经 Companion 签发同一个本地存储），一次性登录交接凭据由账号服务按所有者会话签发；
// 扫码一方走 @sigo/access/client 的真实流程（手机 App 用同一份代码），设备钥是不可导出的 P-256。
// 覆盖：开着「需批准」也一步受信；ticket 只能用一次；5 分钟后失效；服务给的环境公钥与二维码不一致时不连接。

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

let root: string;
let linked: LinkedEnvironment;

test.beforeAll(async ({ browser }) => {
  root = mkdtempSync("/tmp/hb-ad-");
  // 不涉及终端：core socket 指向不存在的路径。
  linked = await startLinkedEnvironment({ browser, root, coreSocket: join(root, "no-core.sock") });
});

test.afterAll(async () => {
  await linked?.dispose();
  rmSync(root, { recursive: true, force: true });
});

/** 二维码里的环境公钥指纹：raw P-256 公钥的 SHA-256（base64url），按 SIGO-35 口径独立手写。 */
function fingerprint(pin: string) {
  return createHash("sha256").update(Buffer.from(pin, "base64url")).digest("base64url");
}

/** 环境本机签发 AddDeviceTicket（桌面经托管 Companion 调用的同一个 Access）。 */
function issueTicket() {
  const access = new Access(join(root, "state"));
  try {
    return access.issueTicket().ticket;
  } finally {
    access.close();
  }
}

/** 账号服务按所有者会话签发一次性登录交接凭据（桌面持有 Bearer 时的调用）。 */
async function issueLogin() {
  const response = await linked.site.service.fetch("/api/auth/add-device-login/issue", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${linked.owner.sessionToken}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

async function scanCode(ticket = issueTicket()): Promise<AddDeviceCode> {
  return {
    service: linked.site.service.origin.origin,
    environmentId: linked.target.environmentId,
    fingerprint: fingerprint(linked.target.pin),
    ticket,
    login: await issueLogin(),
    account: linked.owner.name,
    computer: "ada-mac",
  };
}

function phone(device: TestDevice, pinFromService?: string) {
  return nodePhone({
    service: linked.site.service,
    webOrigin: linked.target.webOrigin,
    environmentId: linked.target.environmentId,
    device,
    ...(pinFromService && { pinFromService }),
  });
}

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AddDeviceRefused) return error.reason;
    throw error;
  }
  return "accepted";
}

/** 设备此后凭自己的密钥直接连接（不需要 grant），能连上即为受信设备。 */
async function connects(device: TestDevice) {
  const proof = await proveDevice(linked.target, device, "connect");
  return (await environmentRequest(linked.target, "/api/connect", proof)).status;
}

function ticketRows() {
  const db = new DatabaseSync(join(root, "state", "access.sqlite"));
  return db;
}

test("scanning QR code signs in and trusts in one step even with new-device approval on", async () => {
  const on = runDevices(linked.env, "approval", "on");
  expect(on.code, on.output).toBe(0);
  const device = await createDevice();
  const { port } = phone(device);

  await addDeviceWithCode(await scanCode(), port, AbortSignal.timeout(30_000));

  expect(await connects(device)).toBe(200);
  const listed = runDevices(linked.env);
  expect(listed.output).toMatch(/iPhone 17 Pro\s+phone\s+QR code added/);
  expect(listed.output).not.toContain("Waiting for approval");
  expect(listed.output).not.toContain("New device, unconfirmed");
});

test("二维码只能用一次：第二台设备拿同一张 ticket 被拒，登录交接凭据也不能重放", async () => {
  const code = await scanCode();
  const first = await createDevice();
  await addDeviceWithCode(code, phone(first).port, AbortSignal.timeout(30_000));

  const second = await createDevice();
  // 登录凭据已被第一台用掉。
  expect(
    await refusal(addDeviceWithCode(code, phone(second).port, AbortSignal.timeout(30_000))),
  ).toBe("login_rejected");
  // 换一张新的登录凭据，ticket 仍是旧的。
  const reused = { ...code, login: await issueLogin() };
  expect(
    await refusal(addDeviceWithCode(reused, phone(second).port, AbortSignal.timeout(30_000))),
  ).toBe("invalid_ticket");
  expect(await connects(second)).toBe(401);
});

test("5 分钟后二维码失效", async () => {
  const code = await scanCode();
  const db = ticketRows();
  try {
    // Companion 的时钟不可控：把这张 ticket 的到期时间拨到过去。
    db.prepare("UPDATE add_device_tickets SET expires_at = ? WHERE redeemed_at IS NULL").run(
      Date.now() - 1,
    );
  } finally {
    db.close();
  }
  const device = await createDevice();
  expect(
    await refusal(addDeviceWithCode(code, phone(device).port, AbortSignal.timeout(30_000))),
  ).toBe("invalid_ticket");
  expect(await connects(device)).toBe(401);
});

test("服务给的环境公钥与二维码不一致时不连接环境，ticket 也不消耗", async () => {
  const code = await scanCode();
  const attacker = generateKeyPairSync("ec", { namedCurve: "P-256" })
    .publicKey.export({ format: "der", type: "spki" })
    .subarray(-65)
    .toString("base64url");
  const device = await createDevice();
  const tampered = phone(device, attacker);

  expect(await refusal(addDeviceWithCode(code, tampered.port, AbortSignal.timeout(30_000)))).toBe(
    "key_mismatch",
  );
  expect(tampered.opened).toEqual([]);
  expect(await connects(device)).toBe(401);

  // 同一张 ticket 配上新的登录凭据、诚实的服务：仍能兑换，说明刚才没有动到环境。
  await addDeviceWithCode(
    { ...code, login: await issueLogin() },
    phone(device).port,
    AbortSignal.timeout(30_000),
  );
  expect(await connects(device)).toBe(200);
});
