import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  terminalDirectorySchema,
  terminalObserveEventSchema,
  type TerminalControlEvent,
} from "../../contexts/terminals/src/contract.ts";
import { layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import {
  createDevice,
  environmentRequest,
  environmentStream,
  proveDevice,
  randomToken,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// G7（SIGO-115）：查看者在场。环境（Companion）按打开着的查看流汇总「终端地址 → 谁在看」，
// 随受信查看流的控制事件下发，每条流看到的是除自己以外的查看者。本机工作台（本机主人，桌面窗口同一身份）
// 在设备那边显示为「这台电脑」（ADR-0014）。
// 设备在 Node 侧直接走端到端加密隧道（与 control-holder.spec 同一写法），界面断言标签栏的「<设备名> 正在查看」。

test.setTimeout(120_000);

/** 从环境的终端目录找到探针 t7 所在 core（真实 core 的 id 不是名字）。 */
async function probeCore(target: EnvironmentTarget, device: TestDevice, session: string) {
  let coreId: string | undefined;
  await expect(async () => {
    const proof = await proveDevice(target, device, "directory", session);
    const reply = await environmentRequest(target, "/api/terminals", proof, session);
    expect(reply.status).toBe(200);
    const { cores } = terminalDirectorySchema.parse(reply.body);
    coreId = cores.find(({ terminals }) =>
      terminals.some(({ address }) => address === "t7"),
    )?.coreId;
    expect(coreId).toBeDefined();
  }).toPass({ timeout: 20_000 });
  return coreId!;
}

/** 读完一条（被拒的）流，留下其中的控制事件。 */
async function controlEvents(stream: { lines: AsyncGenerator; close(): void }) {
  const events: unknown[] = [];
  try {
    for await (const line of stream.lines)
      if ((line as { kind?: string }).kind === "control") events.push(line);
  } finally {
    stream.close();
  }
  return events;
}

/** 经中继打开 t7 的查看流，后台记下最近一次控制事件。 */
async function observe(
  target: EnvironmentTarget,
  device: TestDevice,
  session: string,
  coreId: string,
) {
  const reference = { environmentId: target.environmentId, coreId, address: "t7" };
  const proof = await proveDevice(target, device, "observe", session);
  const stream = await environmentStream(target, "/api/observe", { reference, ...proof }, session);
  expect(stream.status).toBe(200);
  const events: TerminalControlEvent[] = [];
  const state: { control?: TerminalControlEvent } = {};
  void (async () => {
    try {
      for await (const line of stream.lines) {
        const event = terminalObserveEventSchema.parse(line);
        if (event.kind === "control") {
          state.control = event;
          events.push(event);
        }
      }
    } catch {
      // 流被关闭或断开。
    }
  })();
  await expect.poll(() => state.control).toBeDefined();
  return { state, events, close: () => stream.close() };
}

test("受信设备在控制事件里看到别的受信设备在看，关掉后消失；未受信设备打不开查看流", async ({
  browser,
}) => {
  const root = mkdtempSync("/tmp/sigo-presence-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "presence-probe");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const { target } = linked;
    const [phone, laptop, tablet, stranger] = await Promise.all([
      createDevice(),
      createDevice(),
      createDevice(),
      createDevice(),
    ]);
    const phoneSession = await linked.trust(phone, { name: "Ada 的 iPhone", kind: "phone" });
    const laptopSession = await linked.trust(laptop, { name: "MacBook Pro", kind: "computer" });
    const tabletSession = await linked.trust(tablet, { name: "iPad", kind: "phone" });
    const coreId = await probeCore(target, phone, phoneSession);

    const a = await observe(target, phone, phoneSession, coreId);
    expect(a.state.control).not.toHaveProperty("viewers");
    const b = await observe(target, laptop, laptopSession, coreId);
    // 同一台设备再开一条流（两个窗格看同一个终端）：别人看到的仍只有它一项。
    const b2 = await observe(target, laptop, laptopSession, coreId);
    try {
      await expect
        .poll(() => a.state.control?.viewers)
        .toEqual([{ kind: "device", name: "MacBook Pro" }]);
      expect(b.state.control?.viewers).toEqual([{ kind: "device", name: "Ada 的 iPhone" }]);
      expect(b2.state.control?.viewers).toEqual([{ kind: "device", name: "Ada 的 iPhone" }]);

      // 未受信设备没有会话：连查看流的挑战都拿不到，自签证明打开查看流被拒，收不到任何控制事件。
      const reference = { environmentId: target.environmentId, coreId, address: "t7" };
      const challenged = await environmentRequest(target, "/api/challenge", { purpose: "observe" });
      expect(challenged.status).toBe(401);
      const refused = await environmentStream(target, "/api/observe", {
        reference,
        ...(await stranger.prove("observe", randomToken())),
      });
      expect(refused.status).toBe(401);
      expect(await controlEvents(refused)).toEqual([]);
      // 借用受信设备的会话、用自己的钥签名：证明对不上，同样打不开。
      const borrowed = await environmentStream(
        target,
        "/api/observe",
        { reference, ...(await proveDevice(target, stranger, "observe", phoneSession)) },
        phoneSession,
      );
      expect(borrowed.status).toBe(403);
      expect(await controlEvents(borrowed)).toEqual([]);
      // 被拒的请求没有进在场投影。有序屏障：被拒请求之后再开一条受信流（iPad），手机流上的控制事件按序到达；
      // 手机看到 iPad 时，被拒请求若改过投影也早已下发过，所以此刻名单里只能有笔记本和 iPad。
      const c = await observe(target, tablet, tabletSession, coreId);
      const names = () =>
        a.state.control?.viewers
          ?.map((viewer) => ("name" in viewer ? viewer.name : viewer.kind))
          .toSorted();
      await expect.poll(names).toEqual(["MacBook Pro", "iPad"]);
      expect(a.state.control?.viewers).toHaveLength(2);
      c.close();
      await expect.poll(names).toEqual(["MacBook Pro"]);

      // 笔记本关掉两条流：手机收到的投影里不再有它。
      b.close();
      b2.close();
      await expect.poll(() => a.state.control?.viewers).toBeUndefined();
    } finally {
      a.close();
      b.close();
      b2.close();
    }
  } finally {
    await linked?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("本机工作台：手机打开 Space 里的终端后标签栏写「Ada 的 iPhone 正在查看」，手机看到「这台电脑」在看，关掉或离开后消失", async ({
  page,
  browser,
}) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要隔离的真实 hc（写布局文档）。");
  const root = mkdtempSync("/tmp/sigo-presence-web-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "presence-web");
    // 一个 Space、一个标签、左右两个窗格都放 t7：标签栏把两个窗格的查看者合成一项。
    const { version } = (await layoutRpc(core.socketPath, "doc.get")).result as { version: number };
    const pane = (id: string) => ({ id, type: "block", content: { terminal: "t7" } });
    await layoutRpc(core.socketPath, "doc.set", {
      version,
      value: {
        spaces: [
          {
            id: "sp-presence",
            name: "presence",
            folder: "",
            tabs: [
              {
                id: "tb-presence",
                name: "Main",
                root: { type: "row", id: "tb-presence", children: [pane("p-a"), pane("p-b")] },
              },
            ],
          },
        ],
      },
    });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const phone = await createDevice();
    const session = await linked.trust(phone, { name: "Ada 的 iPhone", kind: "phone" });
    await page.setViewportSize({ width: 1440, height: 900 });
    // 本机工作台：同一个 Companion 的本机页面，本机主人身份。
    const workbench = await linked.signInLocal(page);
    await page.goto(workbench);
    await expect(page.locator('[data-slot="pane-card"]')).toHaveCount(2, { timeout: 20_000 });
    await expect(page.locator('[data-slot="pane-grid"]').first()).toBeVisible({ timeout: 20_000 });
    const tabs = page.getByRole("region", { name: "标签栏" });
    const chip = tabs.locator('[data-slot="viewer-presence"]');
    await expect(chip).toHaveCount(0);
    // 状态栏：一页只开一台电脑，写「1 台电脑在线」和 ⌘J / ⌘K 提示。
    const status = page.getByRole("contentinfo", { name: "状态栏" });
    await expect(status.locator('[data-slot="status-online"]')).toHaveText("1 台电脑在线");
    await expect(status).toContainText("下一个等你处理");
    await expect(status).toContainText("命令");

    const a = await observe(
      linked.target,
      phone,
      session,
      await probeCore(linked.target, phone, session),
    );
    try {
      await expect(chip).toHaveText("Ada 的 iPhone 正在查看", { timeout: 15_000 });
      // 手机这边看到「这台电脑」在看（本机主人的查看流）。
      await expect
        .poll(() => a.state.control?.viewers, { timeout: 15_000 })
        .toEqual([{ kind: "computer" }]);
      await page.screenshot({
        path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "web-viewer-presence.png"),
      });
      a.close();
      await expect(chip).toHaveCount(0, { timeout: 15_000 });
    } finally {
      a.close();
    }

    // 页面放弃查看流（离开这个 Space）时查看者随即释放，手机看到的在场名单里不再有「这台电脑」。
    const b = await observe(
      linked.target,
      phone,
      session,
      await probeCore(linked.target, phone, session),
    );
    try {
      await expect
        .poll(() => b.state.control?.viewers, { timeout: 15_000 })
        .toEqual([{ kind: "computer" }]);
      await page.goto(new URL("/no-such-page", workbench).href);
      await expect(page.getByRole("heading", { name: "找不到这个页面" })).toBeVisible();
      // 没有别的查看者时控制事件不带 viewers。
      await expect.poll(() => b.state.control?.viewers ?? [], { timeout: 15_000 }).toEqual([]);
    } finally {
      b.close();
    }
  } finally {
    await linked?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

// 与本机工作台用例重复的在场断言已并入上面；桌面只留 sigo-local:// 协议转发下的查看流释放（桌面特有路径）。
test("桌面：渲染进程离开终端页后协议释放查看流，手机看到的在场名单不再有「这台电脑」 @desktop", async ({
  browser,
}) => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  const root = mkdtempSync("/tmp/sigo-presence-desk-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    // 桌面按 XDG_RUNTIME_DIR 扫描本机 core：把 core 放在 `<root>/herdr-core/` 下。
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    core = await startCore(
      join(root, "core"),
      "desk-presence",
      join(root, "herdr-core", "default.sock"),
    );
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const phone = await createDevice();
    const session = await linked.trust(phone, { name: "Ada 的 iPhone", kind: "phone" });

    // 换成桌面托管的 Companion（同一状态目录、同一账号链接），等它重新接入中继。
    await linked.companion.stop();
    app = await launchDesktop(root, linked.site.service.origin);
    const target = linked.target;
    await expect(async () => {
      const reply = await environmentRequest(target, "/api/challenge", { purpose: "connect" });
      expect(reply.status).toBe(200);
    }).toPass({ timeout: 30_000 });

    const window = await app.firstWindow({ timeout: 10_000 });
    await window
      .getByRole("complementary", { name: "侧栏" })
      .getByRole("link", { name: "desk-presence", exact: true })
      .press("Enter");
    await expect(window.locator('[data-slot="pane-grid"]')).toBeVisible({ timeout: 20_000 });
    // SIGO-118 B1：渲染进程放弃查看流（离开终端页）时，桌面的查看者随即释放，手机看到的在场名单里不再有「这台电脑」。
    // Electron 45 的 protocol.handle 不会中止 request.signal，释放靠渲染进程取消后协议对回复流体的 cancel。
    const b = await observe(target, phone, session, await probeCore(target, phone, session));
    try {
      await expect
        .poll(() => b.state.control?.viewers, { timeout: 15_000 })
        .toEqual([{ kind: "computer" }]);
      await window.goto(new URL("/", window.url()).href);
      await expect(window).toHaveURL(/\/computers\/[0-9a-f-]{36}$/, { timeout: 20_000 });
      // 没有别的查看者时控制事件不带 viewers。
      await expect.poll(() => b.state.control?.viewers ?? [], { timeout: 15_000 }).toEqual([]);
    } finally {
      b.close();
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

test("Inbox 在空闲时准备未读目标，后台网格、控制权与在场保持不变，真实点击后才已读", async ({
  page,
  browser,
}) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要真实隔离 core。");
  const root = mkdtempSync("/tmp/sigo-inbox-warm-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  let witness: Awaited<ReturnType<typeof observe>> | undefined;
  try {
    core = await startCore(join(root, "core"), "attention-probe", undefined, {
      mode: "blocked",
      extraTerminals: ["foreground-probe"],
    });
    const probe = core.probe;
    await expect(async () => expect((await probe()).grid).toHaveLength(2)).toPass();
    const initial = await probe();
    const front = core.extraAddresses[0]!;
    const tabs = Array.from({ length: 12 }, (_, i) => ({
      id: "tab-" + i,
      name: "标签" + i,
      root: { type: "block", id: "pane-" + i, content: { terminal: i === 11 ? "t7" : front } },
    }));
    const { version } = (await layoutRpc(core.socketPath, "doc.get")).result as { version: number };
    await layoutRpc(core.socketPath, "doc.set", {
      version,
      value: { spaces: [{ id: "work", name: "工作", folder: "", tabs }] },
    });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const phone = await createDevice();
    const session = await linked.trust(phone, { name: "观察者", kind: "phone" });
    witness = await observe(
      linked.target,
      phone,
      session,
      await probeCore(linked.target, phone, session),
    );
    await page.addInitScript(() =>
      document.addEventListener("sigo:test:scene-timing", (event) => {
        if (event instanceof CustomEvent && event.detail?.phase?.startsWith("prewarm"))
          console.info("预热探针", JSON.stringify(event.detail));
      }),
    );
    page.on("console", (message) => {
      if (message.text().startsWith("预热探针")) console.info(message.text());
    });
    await linked.signIn(page);
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    const entry = page
      .locator("[data-slot=inbox-row][data-group=attention]")
      .filter({ hasText: "attention-probe" });
    await expect(entry).toHaveAttribute("data-unread", "true");
    await expect(
      page.locator('[data-scene-tab="tab-11"][hidden]:not([data-scene-prewarm])'),
    ).toHaveCount(1, { timeout: 25000 });
    const prepared = await core.probe();
    expect(prepared.grid).toEqual(initial.grid);
    expect(prepared.keys).toBe(initial.keys);
    expect(witness.events.every((event) => !event.holder && !event.viewers?.length)).toBe(true);
    await expect(entry).toHaveAttribute("data-unread", "true");
    const published = page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const listener = (event: Event) => {
            if (
              !(event instanceof CustomEvent) ||
              event.detail?.phase !== "published" ||
              event.detail.tabId !== "tab-11"
            )
              return;
            document.removeEventListener("sigo:test:scene-timing", listener);
            resolve(event.detail.tabId);
          };
          document.addEventListener("sigo:test:scene-timing", listener);
        }),
    );
    await entry.click();
    await expect(page.getByRole("tab", { name: "标签11", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await published).toBe("tab-11");
    await expect(entry).toHaveAttribute("data-unread", "false");
    await expect.poll(() => witness?.state.control?.viewers?.length).toBe(1);
    await expect.poll(() => witness?.state.control?.holder).toBeDefined();
  } finally {
    witness?.close();
    await linked?.dispose();
    await core?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
