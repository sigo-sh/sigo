import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  terminalDirectorySchema,
  type ControlRecord,
} from "../../contexts/terminals/src/contract.ts";
import { startCore } from "./core-fixture.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { openDeviceRecords } from "./records-channel.ts";
import { openTerminalScene } from "./scene-fixture.ts";

// SIGO-72：另一方接管终端时，经中继查看的设备从控制记录里知道是谁接走的。
// 受信设备接管带它在环境里的显示名；本机主人（本机工作台页面，桌面窗口同一身份，ADR-0014）接管显示为「这台电脑」。
// 设备在 Node 侧经端到端加密隧道打开数据通道（ADR-0028），探针字节从终端输出的 KEYS[...] 读（协议夹具与真实 hc 探针同形）。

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

/** 经中继打开数据通道挂上探针，后台读控制记录和画面里探针收到的字节。 */
async function observe(
  target: EnvironmentTarget,
  device: TestDevice,
  session: string,
  coreId: string,
) {
  const reference = { environmentId: target.environmentId, coreId, address: "t7" };
  const { status, channel } = await openDeviceRecords(target, device, session);
  expect(status).toBe(200);
  const records = channel!;
  const mountId = 1;
  records.send({ kind: "mount", mountId, visible: true, reference });
  const latestControl = () =>
    records.records.findLast(
      (record): record is ControlRecord => record.kind === "control" && record.mountId === mountId,
    );
  const state = {
    get control() {
      return latestControl();
    },
    get keys() {
      const screen = records.output(mountId).toString();
      return [...screen.matchAll(/KEYS\[([0-9a-f]*)\]/g)].at(-1)?.[1];
    },
  };
  await expect.poll(() => state.control).toBeDefined();
  let takeId = 0;
  let nextSeq = 1;
  return {
    state,
    /** 按 GRID 接管，等回执；返回这次接管的代次（输入要带上）。 */
    async take() {
      takeId += 1;
      records.send({ kind: "take", mountId, takeId, ...GRID });
      const control = await records.control(mountId, takeId);
      expect(control).toMatchObject({ take: "taken", owner: "self" });
      return control.epoch;
    },
    /** 带某个接管代次发输入；代次已过期时 Companion 不写并回执被拒（PTY 收不到）。 */
    send(epoch: number, text: string) {
      records.send({ kind: "input", mountId, epoch, seq: nextSeq++, data: Buffer.from(text) });
    },
    close: () => records.close(),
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
      a.send(first, "a");
      await expect.poll(() => a.state.keys).toBe("61");

      // B 接管：A 收到带 B 显示名的控制事件，A 的旧回执不再送达（「继续只读」）。
      await b.take();
      await expect
        .poll(() => a.state.control)
        .toMatchObject({
          owner: "other",
          holder: { kind: "device", name: "MacBook Pro" },
        });
      // 旧代次的输入被丢掉：下面的有序屏障确认这几个字节没进 PTY。
      a.send(first, "lost\r");

      // A「接回来并发送」：接管后发一次草稿，探针收到的字节正好是这段文本。
      const again = await a.take();
      await expect
        .poll(() => b.state.control)
        .toMatchObject({
          owner: "other",
          holder: { kind: "device", name: "Ada 的 iPhone" },
        });
      a.send(again, "继续\r");
      const draft = Buffer.from("继续\r").toString("hex");
      await expect.poll(() => a.state.keys).toBe("61" + draft);
      // 有序屏障：同一条控制代次再发一个字节。PTY 按序收到输入，屏障字节出现时，草稿若重复送达必然排在它前面，
      // 所以两边画面上的字节必须正好是「草稿一次 + 屏障」。
      a.send(again, ".");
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
    // 本机浏览器的按键经数据通道交给 Companion（ADR-0028），送到 core 的字节以夹具 / 探针为准。
    const probe = core;
    // 本机工作台：同一个 Companion 的本机页面，本机主人身份（与桌面窗口一样，持有者是「这台电脑」）。
    await page.goto(await linked.signInLocal(page));
    await openTerminalScene(page, page.getByRole("link", { name: "pill-probe" }));
    await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "Take control", exact: true })).toHaveCount(0);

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
        "Ada 的 iPhone just typed",
      );
      await expect(page.locator('[data-slot="pane-grid"]')).toHaveText(`${GRID.cols}×${GRID.rows}`);

      // 本机第一次按键即接回：手机看到被「这台电脑」接走，旧回执不再送达。
      const output = page.getByRole("region", { name: "Terminal screen" });
      await output.press("Enter");
      await page.keyboard.type("x");
      await expect(page.locator('[data-slot="pane-other-input"]')).toHaveCount(0);
      await expect
        .poll(() => a.state.control, { timeout: 15_000 })
        .toMatchObject({ owner: "other", holder: { kind: "computer" } });
      a.send(receipt, "x");
      // 等浏览器这一键真的写进 core（`x` = 78），再让手机接走。
      await expect.poll(async () => (await probe.probe()).keys, { timeout: 15_000 }).toBe("78");

      // G6a（SIGO-110）：浏览器在输入时被手机接走，标题栏下出现提示；没有「接回来」按钮。
      const banner = page.locator('[data-slot="pane-takeover"]');
      await expect(banner).toHaveCount(0);
      const phoneAgain = await a.take();
      await expect(banner).toContainText("Ada 的 iPhone just typed in this terminal");
      await expect(banner).toContainText(
        "The view now lays out at the other device's size; type here to switch back to this computer's size.",
      );
      await expect(banner.getByRole("button")).toHaveCount(0);
      // 在这里继续输入就切回本机尺寸，提示收起。
      await output.press("Enter");
      await page.keyboard.type("y");
      await expect(banner).toHaveCount(0);
      await expect
        .poll(() => a.state.control, { timeout: 15_000 })
        .toMatchObject({ owner: "other", holder: { kind: "computer" } });
      a.send(phoneAgain, "x");
      // 手机再输入：字节送达，本机标题栏又写出手机的显示名与它定下的行列。
      const third = await a.take();
      a.send(third, "y");
      // 两次旧代次的 `x` 都没进 PTY：浏览器的 x、y 与手机的 y，按序各一次。
      await expect.poll(async () => (await probe.probe()).keys, { timeout: 15_000 }).toBe("787979");
      await expect.poll(() => a.state.keys).toBe("787979");
      await expect(page.locator('[data-slot="pane-other-input"]')).toHaveText(
        "Ada 的 iPhone just typed",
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
