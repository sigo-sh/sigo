import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  terminalDirectorySchema,
  terminalObserveEventSchema,
  type TerminalControlEvent,
} from "../../contexts/terminals/src/contract.ts";
import { installApiProbe } from "./api-probe.ts";
import { startCore } from "./core-fixture.ts";
import {
  createDevice,
  environmentRequest,
  environmentStream,
  proveDevice,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// SIGO-72：另一方接管终端时，经中继查看的设备从控制事件里知道是谁接走的。
// 受信设备接管带它在环境里的显示名；本机主人（本机工作台页面，桌面窗口同一身份，ADR-0014）接管显示为「这台电脑」。
// 设备在 Node 侧直接走端到端加密隧道，探针字节从终端画面的 KEYS[...] 读（协议夹具与真实 hc 探针同形）。

test.setTimeout(120_000);

const GRID = { cols: 80, rows: 24 };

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

/** 经中继打开一条查看流，后台收集控制事件和画面里探针收到的字节。 */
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
  const state: { control?: TerminalControlEvent; keys?: string; ended: boolean } = {
    ended: false,
  };
  void (async () => {
    try {
      for await (const line of stream.lines) {
        const event = terminalObserveEventSchema.parse(line);
        if (event.kind === "control") state.control = event;
        else if (event.kind === "data") {
          const screen = Buffer.from(event.data, "base64").toString();
          const keys = [...screen.matchAll(/KEYS\[([0-9a-f]*)\]/g)].at(-1)?.[1];
          if (keys !== undefined) state.keys = keys;
        }
      }
    } catch {
      // 流被关闭或断开；由 ended 标出。
    } finally {
      state.ended = true;
    }
  })();
  await expect.poll(() => state.control).toBeDefined();
  return {
    state,
    async take() {
      const control = state.control!;
      const reply = await environmentRequest(
        target,
        "/api/terminal/control",
        { streamId: control.streamId, generation: control.generation, grid: GRID },
        session,
      );
      expect(reply.status).toBe(200);
      const receipt = reply.body as { generation: string; receipt: string };
      await expect.poll(() => state.control?.owner).toBe("self");
      return { streamId: control.streamId, ...receipt };
    },
    async send(receipt: { streamId: string; generation: string; receipt: string }, text: string) {
      const reply = await environmentRequest(
        target,
        "/api/terminal/input",
        { ...receipt, command: { kind: "data", data: Buffer.from(text).toString("base64") } },
        session,
      );
      return reply.status;
    },
    close: () => stream.close(),
  };
}

test("受信设备接管带显示名；被接走后旧回执不再送达，接回来后草稿字节只送达一次", async ({
  browser,
}) => {
  const root = mkdtempSync("/tmp/sigo-holder-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "holder-probe");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const [phone, laptop] = await Promise.all([createDevice(), createDevice()]);
    const phoneSession = await linked.trust(phone, { name: "Ada 的 iPhone", kind: "phone" });
    const laptopSession = await linked.trust(laptop, { name: "MacBook Pro", kind: "computer" });
    const coreId = await probeCore(linked.target, phone, phoneSession);
    const a = await observe(linked.target, phone, phoneSession, coreId);
    const b = await observe(linked.target, laptop, laptopSession, coreId);
    try {
      expect(a.state.control).toMatchObject({ owner: "none" });
      expect(a.state.control).not.toHaveProperty("holder");

      // A 接管并发出一段输入。
      const first = await a.take();
      await expect
        .poll(() => b.state.control)
        .toMatchObject({
          owner: "other",
          holder: { kind: "device", name: "Ada 的 iPhone" },
        });
      expect(await a.send(first, "a")).toBe(200);
      await expect.poll(() => a.state.keys).toBe("61");

      // B 接管：A 收到带 B 显示名的控制事件，A 的旧回执不再送达（「继续只读」）。
      await b.take();
      await expect
        .poll(() => a.state.control)
        .toMatchObject({
          owner: "other",
          holder: { kind: "device", name: "MacBook Pro" },
        });
      expect(await a.send(first, "lost\r")).toBe(409);

      // A「接回来并发送」：接管后发一次草稿，探针收到的字节正好是这段文本。
      const again = await a.take();
      await expect
        .poll(() => b.state.control)
        .toMatchObject({
          owner: "other",
          holder: { kind: "device", name: "Ada 的 iPhone" },
        });
      expect(await a.send(again, "继续\r")).toBe(200);
      const draft = Buffer.from("继续\r").toString("hex");
      await expect.poll(() => a.state.keys).toBe("61" + draft);
      // 有序屏障：同一条控制代次再发一个字节。PTY 按序收到输入，屏障字节出现时，草稿若重复送达必然排在它前面，
      // 所以两边画面上的字节必须正好是「草稿一次 + 屏障」。
      expect(await a.send(again, ".")).toBe(200);
      await expect.poll(() => a.state.keys).toBe("61" + draft + "2e");
      await expect.poll(() => b.state.keys).toBe("61" + draft + "2e");
    } finally {
      a.close();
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

test("本机工作台标题栏写出刚输入设备的显示名和行列，继续输入即接回；设备看到「这台电脑」接管", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/sigo-holder-web-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "pill-probe");
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const phone = await createDevice();
    const session = await linked.trust(phone, { name: "Ada 的 iPhone", kind: "phone" });
    // addInitScript 只对之后的导航生效，要在打开页面前装上。
    const tunnel = await installApiProbe(page);
    const sentInput = async () =>
      (await tunnel.requests("/api/terminal/input")).filter(
        ({ body }) =>
          typeof body === "object" &&
          body !== null &&
          "command" in body &&
          JSON.stringify(body.command) === JSON.stringify({ kind: "data", data: "eA==" }),
      ).length;
    // 本机工作台：同一个 Companion 的本机页面，本机主人身份（与桌面窗口一样，持有者是「这台电脑」）。
    await page.goto(await linked.signInLocal(page));
    await page.getByRole("link", { name: "pill-probe" }).click();
    await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "接管", exact: true })).toHaveCount(0);

    const a = await observe(
      linked.target,
      phone,
      session,
      await probeCore(linked.target, phone, session),
    );
    try {
      // 手机输入：标题栏写「Ada 的 iPhone 刚输入过」，尺寸跟着手机定下的行列。
      const receipt = await a.take();
      await expect(page.locator('[data-slot="pane-other-input"]')).toHaveText(
        "Ada 的 iPhone 刚输入过",
      );
      await expect(page.locator('[data-slot="pane-grid"]')).toHaveText(`${GRID.cols}×${GRID.rows}`);

      // 本机第一次按键即接回：手机看到被「这台电脑」接走，旧回执不再送达。
      const output = page.getByRole("region", { name: "终端画面" });
      await output.press("Enter");
      await page.keyboard.type("x");
      await expect(page.locator('[data-slot="pane-other-input"]')).toHaveCount(0);
      await expect
        .poll(() => a.state.control, { timeout: 15_000 })
        .toMatchObject({ owner: "other", holder: { kind: "computer" } });
      expect(await a.send(receipt, "x")).toBe(409);
      // 等浏览器真的拿到回执并送出这一键，再让手机接走。
      await expect.poll(sentInput, { timeout: 15_000 }).toBe(1);

      // G6a（SIGO-110）：浏览器在输入时被手机接走，标题栏下出现提示；没有「接回来」按钮。
      const banner = page.locator('[data-slot="pane-takeover"]');
      await expect(banner).toHaveCount(0);
      const phoneAgain = await a.take();
      await expect(banner).toContainText("Ada 的 iPhone 刚在这个终端输入");
      await expect(banner).toContainText(
        "画面现在按对方的尺寸排版，在这里继续输入就切回本机尺寸。",
      );
      await expect(banner.getByRole("button")).toHaveCount(0);
      // 在这里继续输入就切回本机尺寸，提示收起。
      await output.press("Enter");
      await page.keyboard.type("y");
      await expect(banner).toHaveCount(0);
      await expect
        .poll(() => a.state.control, { timeout: 15_000 })
        .toMatchObject({ owner: "other", holder: { kind: "computer" } });
      expect(await a.send(phoneAgain, "x")).toBe(409);
      // 手机再输入：字节送达，本机标题栏又写出手机的显示名与它定下的行列。
      const third = await a.take();
      expect(await a.send(third, "y")).toBe(200);
      await expect.poll(() => a.state.keys).toContain("79");
      await expect(page.locator('[data-slot="pane-other-input"]')).toHaveText(
        "Ada 的 iPhone 刚输入过",
      );
      await expect(page.locator('[data-slot="pane-grid"]')).toHaveText(`${GRID.cols}×${GRID.rows}`);
    } finally {
      a.close();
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
