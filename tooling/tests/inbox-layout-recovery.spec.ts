import { createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { startCoreFaultProxy, type CoreFaultProxy } from "./core-fault-fixture.ts";
import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-261 端到端验收：
// 1. Inbox 和布局共用唯一共享事件源（零独立 watchCoreDocument 订阅），missed 与重连后本机和机器目标布局与 Inbox 均收敛。
// 2. 初始快照、missed 与重连快照恢复同步基线但不重复触发推送提醒；恢复后确认属于新变化的 Agent 事件正常触发提醒。
// 3. 用两个工作台页面验证 core 文档版本 CAS 检查：较早版本的写入返回 409 且绝不覆盖另一端已经完成的新布局。

type Loose = Record<string, any>;

function basicSpace(id: string, name: string, terminal: string, tabName: string): Loose {
  return {
    id,
    name,
    folder: "",
    tabs: [
      {
        id: `tb-${id}`,
        name: tabName,
        root: {
          id: `g-${id}`,
          type: "row",
          children: [{ id: `p-${id}`, type: "block", content: { terminal } }],
        },
      },
    ],
  };
}

const rowNamed = (page: Page, name: string) =>
  page
    .locator('[data-slot="sidebar-spaces"]')
    .locator('[data-slot="space-row"]')
    .filter({ hasText: name });

async function waitLive(page: Page, coreId: string) {
  await expect(page.locator(`[data-slot="layout-live"][data-core="${coreId}"]`)).toHaveAttribute(
    "data-live",
    "true",
    { timeout: 15_000 },
  );
}

async function readDocument(socketPath: string) {
  return (await layoutRpc(socketPath, "doc.get")).result as {
    version: number;
    value: Loose;
  };
}

async function writeDocument(socketPath: string, version: number, value: Loose) {
  const reply = await layoutRpc(socketPath, "doc.set", { version, value });
  expect(reply.result).toEqual({ version: version + 1 });
}

function decryptPush(key: Buffer, registration: string, rawBody: string) {
  const parsed = JSON.parse(rawBody) as { data: { registration: string; sealed: string } };
  expect(parsed.data.registration).toBe(registration);
  const packet = Buffer.from(parsed.data.sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12));
  decipher.setAAD(Buffer.from(`Sigo push v1\n${registration}`));
  decipher.setAuthTag(packet.subarray(-16));
  return JSON.parse(
    Buffer.concat([decipher.update(packet.subarray(12, -16)), decipher.final()]).toString(),
  ) as { state: string; title: string; message: string | null };
}

function deviceOn(linked: LinkedEnvironment, device: TestDevice, session: string) {
  return async function proved(path: string, purpose: string, data: object = {}) {
    const proof = await proveDevice(linked.target, device, purpose, session);
    const reply = await environmentRequest(linked.target, path, { ...data, ...proof }, session);
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      body: reply.body as any,
    };
  };
}

test("共享事件源恢复：missed 与重连后本机及机器布局与 Inbox 收敛、零独立文档订阅、历史快照不重发通知且新事件正常触发", async ({
  browser,
}) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "需要协议夹具的机器目标与故障代理注入。");
  test.setTimeout(120_000);

  const root = mkdtempSync("/tmp/sigo-inbox-layout-recovery-");
  const pushBodies: string[] = [];
  const pushServer = createServer(async (incoming, outgoing) => {
    let body = "";
    for await (const chunk of incoming.setEncoding("utf8")) body += chunk;
    outgoing.setHeader("Content-Type", "application/json");
    if (incoming.url?.endsWith("/send")) {
      pushBodies.push(body);
      outgoing.end(JSON.stringify({ data: { status: "ok", id: randomUUID() } }));
    } else {
      outgoing.end(JSON.stringify({ data: {} }));
    }
  });
  pushServer.listen(0, "127.0.0.1");
  await once(pushServer, "listening");
  const pushAddress = pushServer.address();
  if (!pushAddress || typeof pushAddress === "string") throw new Error("Missing push server.");

  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let linked: LinkedEnvironment | undefined;
  const pageContext = await browser.newContext();
  const page = await pageContext.newPage();

  try {
    core = await startCore(join(root, "core"), "local-probe", join(root, "upstream.sock"), {
      agent: { state: "blocked", createdMs: 1_000, statusMs: 2_000, turn: 1 },
      extraTerminals: ["agent-two", "agent-three"],
      machines: [
        {
          name: "tx",
          id: "machine-tx",
          document: {
            version: 1,
            value: { spaces: [basicSpace("sp-remote", "机器初始布局", "t1", "远端标签")] },
          },
          terminals: [{ address: "t1", name: "tx-shell", cwd: "/srv/app" }],
        },
      ],
    });
    await writeDocument(core.socketPath, 0, {
      spaces: [basicSpace("sp-local", "本机初始布局", "t7", "本地标签")],
    });
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));

    linked = await startLinkedEnvironment({
      browser,
      root,
      coreSocket: proxy.socketPath,
      env: {
        SIGO_EXPO_PUSH_ORIGIN: `http://127.0.0.1:${pushAddress.port}`,
        SIGO_CORE_RECONNECT_BASE_MS: "50",
        SIGO_CORE_RECONNECT_MAX_MS: "120",
      },
    });

    // 注册受信设备推送：初始快照里已有的 t7(blocked) 不应被当成新通知推送。
    const device = await createDevice();
    const proved = deviceOn(linked, device, await linked.trust(device));
    const pushKey = randomBytes(32);
    const registration = randomUUID();
    const regReply = await proved("/api/push/register", "push-register", {
      registration,
      encryptionKey: pushKey.toString("base64"),
      token: "ExpoPushToken[recovery-phone]",
      platform: "ios",
    });
    expect(regReply.ok).toBe(true);

    const localHref = await linked.signInLocal(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(localHref);

    await expect(rowNamed(page, "本机初始布局")).toBeVisible({ timeout: 20_000 });
    await expect(rowNamed(page, "机器初始布局")).toBeVisible({ timeout: 20_000 });
    await waitLive(page, "local-probe");

    // 掐掉本机 core 的 /api/layout 轮询，证明本机布局收敛完全由共享事件源推送驱动；
    // 机器目标不额外占用浏览器 HTTP/1.1 长连接，放行其 /api/layout 读取以验证恢复后双目标收敛。
    await page.route(/\/api\/layout$/, async (route) => {
      const body = route.request().postDataJSON() as { coreId?: string } | undefined;
      if (body?.coreId === "local-probe") await route.abort();
      else await route.continue();
    });

    // 1. 验证共享事件源：零独立 watchCoreDocument 连接，仅 1 条共享事件订阅。
    expect(core.dedicatedDocumentSubscribers?.()).toBe(0);
    expect(core.documentSubscribers?.()).toBe(1);

    // 初始快照里的历史 blocked Agent 在 Inbox 可见，但推送为 0。
    await expect
      .poll(async () => {
        const res = await proved("/api/inbox", "inbox");
        return res.body.entries?.map((entry: Loose) => entry.reference.address);
      })
      .toEqual(["t7"]);
    await page.waitForTimeout(300);
    expect(pushBodies).toHaveLength(0);

    // 2. 触发 missed：先改本机与机器文档并静默更新 t8 为历史 blocked，再注入 missed。
    //    验证：本机与机器目标布局不靠轮询即时收敛；Inbox 出现 t8；推送仍为 0（历史快照不触发提醒）。
    core.writeMachineDocument?.("tx", {
      spaces: [basicSpace("sp-remote", "机器 missed 收敛", "t1", "远端标签")],
    });
    core.reportAgent?.(
      "t8",
      { state: "blocked", app: "codex", kind: "question", msg: "missed期间历史等待" },
      { createdMs: 1_500, statusMs: 3_000, turn: 1, notify: false },
    );
    const beforeMissed = await readDocument(core.socketPath);
    // 写入本机文档后，再经 proxy 注入 missed 快照触发全量重同步。
    await writeDocument(core.socketPath, beforeMissed.version, {
      spaces: [basicSpace("sp-local", "本机 missed 收敛", "t7", "本地标签")],
    });
    const missedDelivered = proxy.injectMissedSnapshot({
      seq: 500,
      terminals: [
        {
          address: "t7",
          name: "local-probe",
          state: "live",
          foreground: { cwd: "/" },
          reported: true,
          status: { state: "blocked", app: "fixture", title: "local-probe" },
          created_ms: 1_000,
          status_ms: 2_000,
          turn: 1,
        },
        {
          address: "t8",
          name: "agent-two",
          state: "live",
          foreground: { cwd: "/" },
          reported: true,
          status: { state: "blocked", app: "codex", kind: "question", msg: "missed期间历史等待" },
          created_ms: 1_500,
          status_ms: 3_000,
          turn: 1,
        },
        {
          address: "t9",
          name: "agent-three",
          state: "live",
          foreground: { cwd: "/" },
        },
        {
          address: "tx/t1",
          name: "tx-shell",
          state: "live",
          foreground: { cwd: "/srv/app" },
        },
      ],
    });
    expect(missedDelivered).toBe(1);

    await expect(rowNamed(page, "本机 missed 收敛")).toBeVisible({ timeout: 10_000 });
    await expect(rowNamed(page, "机器 missed 收敛")).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(async () => {
        const res = await proved("/api/inbox", "inbox");
        return res.body.entries?.map((entry: Loose) => entry.reference.address).sort();
      })
      .toEqual(["t7", "t8"]);
    await page.waitForTimeout(300);
    expect(pushBodies).toHaveLength(0);

    // 3. 切断全部核心连接触发自动重连：断线期间改本机与机器布局并静默增加 t9 历史 blocked。
    //    重连后本机/机器布局与 Inbox 自动收敛，仍零独立文档订阅，且历史快照不发提醒。
    core.writeMachineDocument?.("tx", {
      spaces: [basicSpace("sp-remote", "机器重连收敛", "t1", "远端标签")],
    });
    core.reportAgent?.(
      "t9",
      { state: "blocked", app: "codex", kind: "question", msg: "断线期间历史等待" },
      { createdMs: 2_000, statusMs: 4_000, turn: 1, notify: false },
    );
    const beforeDrop = await readDocument(core.socketPath);
    proxy.setFreezeControl(true);
    proxy.closeAllConnections();
    await writeDocument(core.socketPath, beforeDrop.version, {
      spaces: [basicSpace("sp-local", "本机重连收敛", "t7", "本地标签")],
    });
    proxy.setFreezeControl(false);

    await expect(rowNamed(page, "本机重连收敛")).toBeVisible({ timeout: 15_000 });
    await expect(rowNamed(page, "机器重连收敛")).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(
        async () => {
          const res = await proved("/api/inbox", "inbox");
          return res.body.entries?.map((entry: Loose) => entry.reference.address).sort();
        },
        { timeout: 15_000 },
      )
      .toEqual(["t7", "t8", "t9"]);
    expect(core.dedicatedDocumentSubscribers?.()).toBe(0);
    await page.waitForTimeout(300);
    expect(pushBodies).toHaveLength(0);

    // 4. 恢复后发送确认属于新状态变化的 Agent 事件：只为这条新变化发送恰好 1 条加密提醒。
    core.reportAgent?.(
      "t8",
      { state: "blocked", app: "codex", kind: "question", msg: "恢复后的新问题" },
      { createdMs: 1_500, statusMs: Date.now() + 1_000, turn: 2, notify: true },
    );
    await expect.poll(() => pushBodies.length, { timeout: 10_000 }).toBe(1);
    await page.waitForTimeout(300);
    expect(pushBodies).toHaveLength(1);
    expect(decryptPush(pushKey, registration, pushBodies[0]!)).toMatchObject({
      state: "blocked",
      message: "恢复后的新问题",
    });
  } finally {
    await cleanUp(
      () => pageContext.close(),
      () => linked?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => {
        pushServer.closeAllConnections();
        pushServer.close();
      },
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("两个工作台页面验证 core 文档版本 CAS：较早版本的写入被 409 拒绝，不覆盖另一端新布局", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-layout-cas-two-pages-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    core = await startCore(join(root, "core"), "cas-probe", join(root, "core.sock"));
    await writeDocument(core.socketPath, 0, {
      spaces: [basicSpace("sp-cas", "初始空间", "t7", "主标签")],
    });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });

    await local.signIn(pageA);
    await local.signIn(pageB);
    await pageA.goto(local.href);
    await pageB.goto(local.href);

    await expect(rowNamed(pageA, "初始空间")).toBeVisible({ timeout: 20_000 });
    await expect(rowNamed(pageB, "初始空间")).toBeVisible({ timeout: 20_000 });

    const { coreId, version: initialVersion } = await pageA.evaluate(async () => {
      const dirRes = await fetch("/api/terminals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const dir = (await dirRes.json()) as { cores: { coreId: string }[] };
      const id = dir.cores[0]!.coreId;
      const layoutRes = await fetch("/api/layout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coreId: id }),
      });
      const layout = (await layoutRes.json()) as { version: number };
      return { coreId: id, version: layout.version };
    });
    await waitLive(pageA, coreId);
    await waitLive(pageB, coreId);

    // 两个工作台各自持有初始版本；先由工作台 B 写入新布局推进版本。
    const editB = await pageB.evaluate(
      async ({ id, version }) => {
        const res = await fetch("/api/layout/edit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            coreId: id,
            version,
            intent: { kind: "rename", spaceId: "sp-cas", name: "工作台B新布局" },
          }),
        });
        return { status: res.status, body: await res.json() };
      },
      { id: coreId, version: initialVersion },
    );
    expect(editB.status).toBe(200);
    await expect(rowNamed(pageB, "工作台B新布局")).toBeVisible({ timeout: 10_000 });
    await expect(rowNamed(pageA, "工作台B新布局")).toBeVisible({ timeout: 10_000 });

    // 工作台 A 使用较早版本发起写入：必须被 core 版本检查拒绝（409），返回工作台 B 的最新快照且不覆盖。
    const staleEditA = await pageA.evaluate(
      async ({ id, version }) => {
        const res = await fetch("/api/layout/edit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            coreId: id,
            version,
            intent: { kind: "rename", spaceId: "sp-cas", name: "工作台A过期写入" },
          }),
        });
        return { status: res.status, body: await res.json() };
      },
      { id: coreId, version: initialVersion },
    );
    expect(staleEditA.status).toBe(409);
    expect(staleEditA.body).toMatchObject({
      version: initialVersion + 1,
      value: {
        spaces: [expect.objectContaining({ id: "sp-cas", name: "工作台B新布局" })],
      },
    });

    // 核对 core 文档与两个工作台页面均保持工作台 B 的新布局，未被旧版本覆盖。
    const doc = await readDocument(core.socketPath);
    expect(doc.version).toBe(initialVersion + 1);
    expect(doc.value.spaces[0]?.name).toBe("工作台B新布局");
    await expect(rowNamed(pageA, "工作台B新布局")).toBeVisible();
    await expect(rowNamed(pageB, "工作台B新布局")).toBeVisible();
    await expect(rowNamed(pageA, "工作台A过期写入")).toHaveCount(0);
    await expect(rowNamed(pageB, "工作台A过期写入")).toHaveCount(0);
  } finally {
    await cleanUp(
      () => contextA.close(),
      () => contextB.close(),
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
