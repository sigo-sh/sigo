import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { localTakes, startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-291（ADR-0016 修订、ADR-0028）：接管随数据通道，不阻塞切换。
// 两个 BrowserContext 各兑换一个本机主人会话，即两台设备（两个接管范围）。真实隔离 core：PTY 行列与送达的
// 字节只信探针（probe.py）。接管走数据通道 worker 的 WebSocket，页面探针看不到：本页发出的接管读测试构建的
// 埋点 `sigoLocalTakes`；点击路径上不能出现数据通道以外的终端 HTTP 请求。

test.setTimeout(240_000);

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

const pane = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

type Grid = [number, number];

/** 没有 active 客户端时 core 给 PTY 的默认尺寸（接管交接时旧流断开的那一下）。 */
const CORE_DETACHED_GRID = "200x120";

/** 可见窗格标题栏标出的 core 行列。 */
async function paneGrid(page: Page): Promise<Grid | undefined> {
  const label = await page
    .locator('[data-slot="pane-card"]:visible [data-slot="pane-grid"]')
    .first()
    .getAttribute("aria-label");
  const [, cols, rows] = /^(\d+) columns, (\d+) rows$/.exec(label ?? "") ?? [];
  return cols && rows ? [Number(cols), Number(rows)] : undefined;
}

/** 本页对某个终端发出过的接管次数。 */
async function takesOf(page: Page, address: string) {
  return (await localTakes(page)).filter((take) => take.address === address).length;
}

/** 窗口回到前台（获得注意）：页面收到 focus 事件。两个上下文的页面都处于聚焦模拟下，hasFocus 为真。 */
function attend(page: Page) {
  return page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

async function openSpace(local: LocalEnvironment, page: Page) {
  await local.signIn(page);
  await page.goto(local.href);
  // 只有这一个 Space：打开电脑即选中它（窄窗口里侧栏的粘性标题会挡住点击，不再点）。
  await expect(
    page
      .locator('[data-slot="sidebar-spaces"] [data-slot="space-row"]')
      .filter({ hasText: "接管" }),
  ).toHaveAttribute("data-selected", "true");
  await expect(page.locator(".workspace-stage")).toBeVisible();
}

async function selectTab(page: Page, name: string) {
  const tabs = page.getByRole("region", { name: "Tab bar" });
  await tabs.getByRole("tab", { name }).click();
  await expect(tabs.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
}

/** 在一段时间里反复读探针：PTY 行列始终是 `grid`（没被来回抢）。 */
async function holdsSteady(read: () => Promise<Grid>, grid: Grid, ms = 1500) {
  const seen = new Set<string>();
  const end = Date.now() + ms;
  while (Date.now() < end) {
    seen.add((await read()).join("x"));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return [...seen].join(",") === grid.join("x") ? true : [...seen];
}

test("接管随数据通道：后台挂着不抢，切过去当帧画出、立刻打字不丢不乱，两端交替注意不来回抢，点击路径无接管 HTTP", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：PTY 行列与按键字节要真实 core");
  const root = mkdtempSync("/tmp/hb-take-");
  const evidence = evidenceDir("SIGO-291");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  const other = await browser.newPage({ viewport: { width: 640, height: 480 } });
  try {
    core = await startCore(join(root, "core"), "tk-a", undefined, { extraTerminals: ["tk-b"] });
    const { probeExtra } = core;
    if (!probeExtra) throw new Error("隔离 core 没起额外终端");
    const probeB = () => probeExtra(0);
    const ptyB = async (): Promise<Grid> => (await probeB()).grid;
    const reply = await layoutRpc(core.socketPath, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "sp",
            name: "接管",
            folder: "",
            tabs: [
              { id: "tab-a", name: "甲", root: pane("pa", "t7") },
              { id: "tab-b", name: "乙", root: pane("pb", "t8") },
            ],
          },
        ],
      },
    });
    expect(reply.result).toEqual({ version: 1 });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await page.setViewportSize({ width: 1200, height: 800 });

    const controlRequests: string[] = [];
    for (const device of [page, other])
      device.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith("/api/terminal/") && pathname !== "/api/terminal/records")
          controlRequests.push(request.url());
      });

    // 另一台设备（other）打开 乙：按它的窗格尺寸接管 t8。
    await openSpace(local, other);
    await selectTab(other, "乙");
    await expect
      .poll(async () => (await ptyB()).join() === (await paneGrid(other))?.join())
      .toBe(true);
    const otherGrid = await ptyB();

    // 本设备（page）先看一眼 乙 再回 甲：t8 留在后台标签里。
    await openSpace(local, page);
    await selectTab(page, "乙");
    await expect.poll(async () => (await ptyB()).join() !== otherGrid.join()).toBe(true);
    await selectTab(page, "甲");
    // 另一台设备重新获得注意：把 t8 接回去。
    await attend(other);
    await expect.poll(ptyB).toEqual(otherGrid);

    // AC3：后台挂着的 t8 不改 PTY、不抢输入权——本设备缩窗口、窗口回到前台都不算对 t8 获得注意。
    const backgroundTakes = await takesOf(page, "t8");
    await page.setViewportSize({ width: 1100, height: 760 });
    await attend(page);
    expect(await holdsSteady(ptyB, otherGrid)).toBe(true);
    expect(await takesOf(page, "t8")).toBe(backgroundTakes);
    expect((await probeB()).keys).toBe("");

    // AC1 + AC2：切到别人持有的 t8，画面马上出现；不等 PTY，紧跟着打字。
    const tabs = page.getByRole("region", { name: "Tab bar" });
    const timing = await page.evaluate(async () => {
      const host = Reflect.get(window, "sigoTerminalScreen") as {
        screenText(element: Element): Promise<string | undefined>;
      };
      const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
        (element) => element.textContent?.trim() === "乙",
      );
      if (!tab) throw new Error("没有 乙 标签");
      const begin = performance.now();
      tab.click();
      for (;;) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const viewport = [...document.querySelectorAll<HTMLElement>(".terminal-viewport")].find(
          (element) => element.dataset.sceneAddress === "t8" && element.offsetWidth > 0,
        );
        const marker = viewport?.querySelector("canvas");
        const text = marker && (await host.screenText(marker));
        if (text?.includes("KEYS[")) return { frame: performance.now() - begin };
        if (performance.now() - begin > 5000) throw new Error("切过去 5 秒没画出画面");
      }
    });
    await expect(tabs.getByRole("tab", { name: "乙" })).toHaveAttribute("aria-selected", "true");
    const typedAt = Date.now();
    await page.getByRole("region", { name: "Terminal screen" }).click();
    await page.keyboard.type("xyz");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await probeB()).keys).toBe("78797a0d");
    // PTY 行列改为本窗格（缩过窗口后的）尺寸：与标题栏一致，且离开了对方的尺寸。
    await expect
      .poll(async () => {
        const pty = await ptyB();
        return pty.join() !== otherGrid.join() && pty.join() === (await paneGrid(page))?.join();
      })
      .toBe(true);
    const ptyAfter = Date.now() - typedAt;
    const pageGrid = await ptyB();

    // AC4：两端交替获得注意。每次只有获得注意的那一端发一次接管；被接走的一端挂上提示条、窗格变矮，
    // 也不抢回来，PTY 行列在两次注意之间保持不变。
    // 窗格高度可能随「正在查看」等提示变：每轮以获得注意那一端此刻标题栏的行列为准。
    const rounds: { who: string; grid: Grid; takes: [number, number]; winches: string[] }[] = [];
    let previous = pageGrid;
    for (let round = 0; round < 2; round += 1) {
      for (const [who, device] of [
        ["other", other],
        ["page", page],
      ] as const) {
        const before: [number, number] = [await takesOf(page, "t8"), await takesOf(other, "t8")];
        const winchesBefore = (await probeB()).winches ?? 0;
        await attend(device);
        await expect
          .poll(async () => {
            const pty = await ptyB();
            return (
              pty.join() !== previous.join() && pty.join() === (await paneGrid(device))?.join()
            );
          })
          .toBe(true);
        // 获得注意的一端先撤掉自己的提示条（被接走时挂的），按撤掉后的窗格高度接管：程序只收到一次 SIGWINCH
        // （SIGO-290 收口；之前按带提示条的高度接管、提示条撤掉后再改一次，两次）。
        await new Promise((resolve) => setTimeout(resolve, 500));
        await expect
          .poll(async () => (await ptyB()).join() === (await paneGrid(device))?.join())
          .toBe(true);
        const grid = await ptyB();
        const watcher = device === page ? other : page;
        await expect(watcher.locator('[data-slot="pane-other-input"]:visible')).toBeVisible();
        expect(await holdsSteady(ptyB, grid)).toBe(true);
        const after: [number, number] = [await takesOf(page, "t8"), await takesOf(other, "t8")];
        expect(after).toEqual(
          device === page ? [before[0] + 1, before[1]] : [before[0], before[1] + 1],
        );
        const probed = await probeB();
        const count = (probed.winches ?? 0) - winchesBefore;
        const resized = count > 0 ? (probed.winchGrids ?? []).slice(-count) : [];
        // 旧的 active 流断开时 core 先把 PTY 退回默认尺寸（core 侧行为，不归客户端）；客户端这一端只改一次，
        // 一步到撤掉提示条后的窗格尺寸。
        const requested = resized.filter((size) => size !== CORE_DETACHED_GRID);
        expect(requested, `${who} 获得注意后 PTY 尺寸只改一次`).toEqual([grid.join("x")]);
        rounds.push({ who, grid, takes: after, winches: resized });
        previous = grid;
      }
    }

    // 对方接走后把 t8 切到后台（它的租约挂起，本端看到的是「没人持有」）：本端缩窗口只是窗格尺寸变化，
    // 不算获得注意，不能把对方后台持有的终端改成本端尺寸。
    await attend(other);
    // 接管要等提示条撤掉后的那一帧：先等 PTY 离开本端的尺寸，再核对它是对方标题栏的行列。
    await expect
      .poll(async () => {
        const pty = await ptyB();
        return pty.join() !== previous.join() && pty.join() === (await paneGrid(other))?.join();
      })
      .toBe(true);
    const suspendedGrid = await ptyB();
    await selectTab(other, "甲");
    const idleTakes = await takesOf(page, "t8");
    await page.setViewportSize({ width: 1000, height: 700 });
    expect(await holdsSteady(ptyB, suspendedGrid)).toBe(true);
    expect(await takesOf(page, "t8")).toBe(idleTakes);

    // 交替注意之后输入仍按序（本设备按键即接管）。
    await page.getByRole("region", { name: "Terminal screen" }).click();
    await page.keyboard.type("q");
    await expect.poll(async () => (await probeB()).keys).toBe("78797a0d71");

    // AC5：整轮点击与切换都没有接管 HTTP 请求。
    expect(controlRequests).toEqual([]);

    writeFileSync(
      join(evidence, "take-in-channel.json"),
      JSON.stringify(
        {
          otherGrid,
          pageGrid,
          switchToFrameMs: Math.round(timing.frame),
          typeToPtyGridMs: ptyAfter,
          rounds,
          takes: { page: await localTakes(page), other: await localTakes(other) },
        },
        null,
        2,
      ),
    );
    console.log("SIGO-291 切到别人持有的终端：点击到画面", Math.round(timing.frame), "ms");
  } finally {
    await other.close();
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
