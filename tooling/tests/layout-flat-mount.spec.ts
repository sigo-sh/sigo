// 窗格叶子平铺渲染（SIGO-339）：别处改布局（Herdr App 结束程序后移走窗格、另一台设备关窗格或拆分）时，
// 分栏折叠、拆分、嵌套分栏移走一格都只增删变了的窗格，其余窗格不重新挂载：卡片元素还是原来那个、终端没有再挂
// 一次（数据通道的挂载埋点 `sigoLocalMounts`），焦点留在原来的输入框，下一个按键照常写进 PTY。
// 默认用协议夹具；设了 SIGO_TEST_HC 时同一用例跑真实隔离 core（探针只核对 t7 的按键）。
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { localMounts, startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { waitForScene } from "./scene-fixture.ts";

type Node = Record<string, unknown>;

const leaf = (id: string, terminal: string): Node => ({ id, type: "block", content: { terminal } });
const split = (id: string, type: "row" | "column", children: Node[]): Node => ({
  id,
  type,
  children,
});

/** 给当前的卡片元素与输入框做记号：重新挂载的元素是新对象，不带记号。 */
async function mark(page: Page, paneIds: readonly string[]) {
  await page.evaluate((ids) => {
    for (const id of ids) {
      const pane = document.querySelector(`[data-layout-pane="${CSS.escape(id)}"]`);
      if (!pane) throw new Error(`没有窗格 ${id}`);
      Reflect.set(pane, "sigoMark", id);
      const input = pane.querySelector('textarea[aria-label="Terminal input"]');
      if (input) Reflect.set(input, "sigoMark", id);
    }
  }, paneIds);
}

/** 各窗格的卡片与输入框是否还是做记号时那一个。 */
async function marked(page: Page, paneIds: readonly string[]) {
  return page.evaluate(
    (ids) =>
      ids.map((id) => {
        const pane = document.querySelector(`[data-layout-pane="${CSS.escape(id)}"]`);
        const input = pane?.querySelector('textarea[aria-label="Terminal input"]');
        return (
          Reflect.get(pane ?? {}, "sigoMark") === id && Reflect.get(input ?? {}, "sigoMark") === id
        );
      }),
    paneIds,
  );
}

async function mountCount(page: Page, address: string) {
  return (await localMounts(page)).filter((mount) => mount.address === address).length;
}

test("分栏折叠、拆分、嵌套分栏移走一格时，其余窗格不重新挂载，焦点与输入不断", async ({ page }) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-flat-mount-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "flat-probe", undefined, {
      extraTerminals: ["right-probe", "mid-probe", "low-probe"],
    });
    const { probe, socketPath } = core;
    const [right, mid, low] = core.extraAddresses;
    if (!right || !mid || !low) throw new Error("缺少相邻终端");
    let version = 0;
    const write = async (tabRoot: Node) => {
      const result = await layoutRpc(socketPath, "doc.set", {
        version,
        value: {
          spaces: [
            {
              id: "flat-space",
              name: "平铺",
              folder: "",
              tabs: [{ id: "flat-tab", name: "平铺", root: tabRoot }],
            },
          ],
        },
      });
      version += 1;
      expect(result.result).toEqual({ version });
    };
    await write(split("outer", "row", [leaf("left", "t7"), leaf("right", right)]));
    local = await startLocalEnvironment({ root, coreSocket: socketPath });
    await local.signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(local.href);
    const pane = (id: string) => page.locator(`[data-layout-pane="${id}"]`);
    const input = (id: string) => pane(id).getByRole("textbox", { name: "Terminal input" });
    await waitForScene(page, { until: "interactive", target: pane("left") });
    await pane("left").locator("canvas").first().click();
    await expect(input("left")).toBeFocused();
    await page.keyboard.type("a");
    await expect.poll(async () => (await probe()).keys).toBe("61");
    await mark(page, ["left"]);
    const leftMounts = await mountCount(page, "t7");
    expect(leftMounts).toBeGreaterThan(0);

    // 分栏折叠：右窗格被移出，只剩一个子节点的分栏折叠成单个窗格，左窗格从分栏里换到根上。
    await write(leaf("left", "t7"));
    await expect(pane("right")).toHaveCount(0);
    expect(await marked(page, ["left"])).toEqual([true]);
    expect(await mountCount(page, "t7")).toBe(leftMounts);
    await expect(input("left")).toBeFocused();
    await page.keyboard.type("b");
    await expect.poll(async () => (await probe()).keys).toBe("6162");

    // 拆分：左窗格从根上换进新的分栏，旁边出现一组嵌套分栏。
    await write(
      split("outer", "column", [
        leaf("left", "t7"),
        split("inner", "row", [leaf("mid", mid), leaf("low", low)]),
      ]),
    );
    await waitForScene(page, { until: "interactive", target: pane("mid") });
    await expect(pane("low")).toHaveCount(1);
    expect(await marked(page, ["left"])).toEqual([true]);
    expect(await mountCount(page, "t7")).toBe(leftMounts);
    await expect(input("left")).toBeFocused();
    await page.keyboard.type("c");
    await expect.poll(async () => (await probe()).keys).toBe("616263");

    // 嵌套分栏移走一格：内层分栏折叠，中间窗格换到外层分栏里；左窗格和中间窗格都不重挂。
    await mark(page, ["mid"]);
    const midMounts = await mountCount(page, mid);
    expect(midMounts).toBeGreaterThan(0);
    await write(split("outer", "column", [leaf("left", "t7"), leaf("mid", mid)]));
    await expect(pane("low")).toHaveCount(0);
    expect(await marked(page, ["left", "mid"])).toEqual([true, true]);
    expect(await mountCount(page, "t7")).toBe(leftMounts);
    expect(await mountCount(page, mid)).toBe(midMounts);
    await expect(input("left")).toBeFocused();
    await page.keyboard.type("d");
    await expect.poll(async () => (await probe()).keys).toBe("61626364");
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
