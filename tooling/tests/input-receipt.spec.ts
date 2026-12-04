import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { TERMINAL_RECORDS_PATH } from "../../contexts/terminals/src/contract.ts";
import { evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { startHoldProxy, type HoldProxy } from "./hold-proxy.ts";
import { localTakes, startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { openRecordsChannel, pageCookie, referenceFor } from "./records-channel.ts";

// SIGO-300：数据通道的输入回执。另一个查看者接管后、本页还不知道（下行被扣住）时打的字，Companion 以代次过期
// 拒收；本页收到回执后按 ADR-0016 重新接管，按原顺序重发。真实隔离 core：送达的字节只信探针（probe.py）。
// 下行用同机代理扣住（数据通道在 worker 里，Playwright 的 WebSocket 路由看不到）。

test.setTimeout(180_000);

const hc = process.env.SIGO_TEST_HC;

test.use({
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
      "--ignore-gpu-blocklist",
      "--enable-gpu",
    ],
  },
});

const hex = (text: string) => Buffer.from(text).toString("hex");

test("代次过期时打的字被拒收，重新接管后按序送达：探针不丢不乱、不重复", async ({ page }) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：按键字节要真实 core");
  const root = mkdtempSync("/tmp/hb-receipt-");
  const evidence = evidenceDir("SIGO-300");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let proxy: HoldProxy | undefined;
  try {
    core = await startCore(join(root, "core"), "rc-a");
    const reply = await layoutRpc(core.socketPath, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "sp",
            name: "回执",
            folder: "",
            tabs: [
              {
                id: "tab-a",
                name: "甲",
                root: { id: "pa", type: "block", content: { terminal: "t7" } },
              },
            ],
          },
        ],
      },
    });
    expect(reply.result).toEqual({ version: 1 });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await page.setViewportSize({ width: 1200, height: 800 });

    // 页面经代理打开：扣着时数据通道的下行（回执与控制记录）先存在代理里，放行时按原顺序交给页面。
    proxy = await startHoldProxy(local.origin, TERMINAL_RECORDS_PATH);
    await local.signIn(page);
    await page.goto(local.href.replace(local.origin, proxy.origin));
    await expect(page.locator(".workspace-stage")).toBeVisible();
    await page.getByRole("region", { name: "Terminal screen" }).click();
    await page.keyboard.type("a");
    await expect.poll(async () => (await core!.probe()).keys).toBe(hex("a"));
    const takesBefore = (await localTakes(page)).length;

    // 另一个查看者接管；本页的下行扣住，页面以为自己仍持有，按旧代次发出 bcd。
    proxy.hold();
    // 另一个查看者直连 Companion（不经代理），同一主人会话的另一条数据通道。
    const other = await openRecordsChannel(local.origin, await pageCookie(page));
    other.send({
      kind: "mount",
      mountId: 1,
      visible: true,
      reference: await referenceFor(page, "t7"),
    });
    await other.control(1, 0);
    other.send({ kind: "take", mountId: 1, takeId: 1, cols: 75, rows: 23 });
    const taken = await other.control(1, 1);
    expect(taken).toMatchObject({ take: "taken", owner: "self" });
    await page.keyboard.type("bcd");
    // 旧代次的字节没写进去（Companion 拒收，不是延迟写）。
    await page.waitForTimeout(800);
    expect((await core.probe()).keys).toBe(hex("a"));

    // 放行：页面收到控制变化与拒收回执，重新接管一次，按原顺序重发。
    proxy.release();
    await expect.poll(async () => (await core!.probe()).keys).toBe(hex("abcd"));
    await page.keyboard.type("e");
    await expect.poll(async () => (await core!.probe()).keys).toBe(hex("abcde"));
    // 重发后不再有多余的字节；只为这次拒收接管了一次；没有「输入没有发出」。
    await page.waitForTimeout(500);
    expect((await core.probe()).keys).toBe(hex("abcde"));
    expect((await localTakes(page)).length - takesBefore).toBe(1);
    await expect(page.getByText("Input was not sent.")).toHaveCount(0);
    await page.screenshot({ path: join(evidence, "input-receipt-web.png") });
    other.close();
  } finally {
    await proxy?.close();
    await local?.dispose();
    await core?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
