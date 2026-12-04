import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  applyInboxEvent,
  HANDOFF_DWELL_MS,
  HANDOFF_TTL_MS,
  inboxEventSchema,
  terminalDirectorySchema,
  type TerminalInbox,
} from "../../contexts/terminals/src/contract.ts";
import { startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import {
  createDevice,
  environmentRequest,
  environmentStream,
  proveDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { openDeviceRecords } from "./records-channel.ts";

// 接力（SIGO-79）：桌面托管的 Companion 收到工作台的焦点与电脑离开状态，在经中继的 Inbox 流里带上接力条目。
// 锁屏用 powerMonitor 的 lock-screen / unlock-screen 事件注入（不锁真实屏幕）。手机一侧用 Node 侧受信设备
// 订阅 Inbox 流、打开查看流，与手机 App 走同一条隧道和同一组 API。

test.setTimeout(150_000);

test("desktop handoff: brief glance emits nothing; focusing over 30s then locking surfaces the same terminal; unlocking or opening on phone clears it @desktop", async ({
  browser,
}) => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1",
    "Requires a graphical session able to run Electron.",
  );
  const root = mkdtempSync("/tmp/sigo-handoff-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    core = await startCore(
      join(root, "core"),
      "handoff-probe",
      join(root, "herdr-core", "default.sock"),
    );
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const phone = await createDevice();
    const session = await linked.trust(phone, { name: "Ada 的 iPhone", kind: "phone" });

    // 换成桌面托管的 Companion（同一状态目录，已挂到账号）：只有它会收到工作台焦点。
    await linked.companion.stop();
    app = await launchDesktop(root, linked.site.service.origin);
    const desktop = app;
    const target = linked.target;
    await expect(async () => {
      const reply = await environmentRequest(target, "/api/challenge", { purpose: "connect" });
      expect(reply.status).toBe(200);
    }).toPass({ timeout: 30_000 });

    let coreId = "";
    await expect(async () => {
      const proof = await proveDevice(target, phone, "directory", session);
      const reply = await environmentRequest(target, "/api/terminals", proof, session);
      expect(reply.status).toBe(200);
      const { cores } = terminalDirectorySchema.parse(reply.body);
      coreId =
        cores.find(({ terminals }) => terminals.some(({ address }) => address === "t7"))?.coreId ??
        "";
      expect(coreId).not.toBe("");
    }).toPass({ timeout: 20_000 });
    const reference = { environmentId: target.environmentId, coreId, address: "t7" };

    // 手机的 Inbox 流：后台按事件更新本地 Inbox。
    const inboxProof = await proveDevice(target, phone, "inbox", session);
    const stream = await environmentStream(target, "/api/inbox/stream", inboxProof, session);
    expect(stream.status).toBe(200);
    const phoneInbox: { inbox?: TerminalInbox } = {};
    void (async () => {
      try {
        for await (const line of stream.lines)
          phoneInbox.inbox = applyInboxEvent(phoneInbox.inbox, inboxEventSchema.parse(line));
      } catch {
        // 测试结束关隧道时流以错误结束；断言只看收到的事件。
      }
    })();
    await expect.poll(() => phoneInbox.inbox).toBeDefined();
    const handoff = () => phoneInbox.inbox?.handoff;
    const power = (event: "lock-screen" | "unlock-screen") =>
      desktop.evaluate(({ powerMonitor }, name) => powerMonitor.emit(name), event);

    const window = await app.firstWindow({ timeout: 10_000 });
    const openProbe = () =>
      window
        .getByRole("complementary", { name: "Sidebar" })
        .getByRole("link", { name: "handoff-probe", exact: true })
        .press("Enter");
    try {
      // 只扫一眼：打开终端几秒就锁屏，没有接力。
      await openProbe();
      await expect(window.getByRole("heading", { name: "handoff-probe" })).toBeVisible();
      await power("lock-screen");
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      expect(handoff()).toBeUndefined();
      await power("unlock-screen");

      // 回到终端列表（不再聚焦），再打开并停留超过 30 秒后锁屏：接力指向同一终端。
      await window.getByRole("link", { name: "All terminals" }).press("Enter");
      await expect(window.getByRole("heading", { name: "handoff-probe" })).toBeHidden();
      await openProbe();
      const focusedAt = Date.now();
      await expect(window.getByRole("heading", { name: "handoff-probe" })).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, HANDOFF_DWELL_MS + 1_500));
      await power("lock-screen");
      const lockedAt = Date.now();
      await expect.poll(handoff, { timeout: 10_000 }).toBeDefined();
      expect(handoff()).toMatchObject({ reference, title: "handoff-probe" });
      const { leftAt, expiresAt } = handoff()!;
      expect(leftAt).toBeGreaterThanOrEqual(focusedAt + HANDOFF_DWELL_MS);
      expect(leftAt).toBeLessThanOrEqual(lockedAt);
      expect(expiresAt - leftAt).toBe(HANDOFF_TTL_MS);

      // 回到电脑（解锁）：消失。
      await power("unlock-screen");
      await expect.poll(handoff, { timeout: 10_000 }).toBeUndefined();

      // 焦点没变、仍停留够久：再锁屏又出现；手机打开这个终端后消失。
      await power("lock-screen");
      await expect.poll(handoff, { timeout: 10_000 }).toMatchObject({ reference });
      const { status, channel: viewer } = await openDeviceRecords(target, phone, session);
      try {
        expect(status).toBe(200);
        viewer!.send({ kind: "mount", mountId: 1, visible: true, reference: handoff()!.reference });
        await expect.poll(handoff, { timeout: 10_000 }).toBeUndefined();
      } finally {
        viewer?.close();
      }
      await power("unlock-screen");
    } finally {
      stream.close();
    }
  } finally {
    await app?.close();
    await linked?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
