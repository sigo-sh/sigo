import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  terminalDirectorySchema,
  terminalObserveEventSchema,
  type TerminalControlEvent,
} from "../../contexts/terminals/src/contract.ts";
import { markDraws, markRowZero, hiddenDraws, rowZero } from "./canvas-probes.ts";
import { cleanUp, layoutRpc, startCore, type ProbeReading } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import {
  createDevice,
  environmentRequest,
  environmentStream,
  proveDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// SIGO-174：本机工作台进入 core 后在后台预热其余标签，任意标签首次切入直接出画。
// 性能用例只在 SIGO_TEST_PERF=1 且有真实隔离 hc 时跑：数值依赖机器负载，不进日常质量门。
// 复跑：
//   SIGO_TEST_PERF=1 SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts terminal-prewarm --project web
//   WebKit：同上加 SIGO_TEST_BROWSER_NAME=webkit；Electron：加 SIGO_TEST_DESKTOP=1 --project desktop。
// 每个用例把报告写进 SIGO_EVIDENCE_DIR（默认测试根目录）下的 JSON。

const perf = process.env.SIGO_TEST_PERF === "1" && Boolean(process.env.SIGO_TEST_HC);
const evidence = (root: string, name: string, body: unknown) => {
  const directory = process.env.SIGO_EVIDENCE_DIR ?? root;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), JSON.stringify(body, null, 2));
  console.info(name, JSON.stringify(body));
};

/** 三个 Space：四分屏为主，另有单窗格和左右分屏；共 32 个独立终端。 */
const SHAPES = [
  { space: "预热甲", tabs: [4, 4, 4, 4] },
  { space: "预热乙", tabs: [4, 4, 1, 1, 1, 1] },
  { space: "预热丙", tabs: [2, 2] },
] as const;

type PlannedTab = {
  spaceId: string;
  spaceName: string;
  tabId: string;
  tabName: string;
  prefix: string;
  /** 在探针列表里的下标：0 是 t7，其余是 extraTerminals 的序号 + 1。 */
  probes: number[];
};

function plan() {
  const tabs: PlannedTab[] = [];
  let next = 0;
  SHAPES.forEach(({ space, tabs: shapes }, spaceIndex) => {
    shapes.forEach((panes, tabIndex) => {
      const prefix = `p${spaceIndex}${tabIndex}`;
      tabs.push({
        spaceId: `pw-space-${spaceIndex}`,
        spaceName: space,
        tabId: `pw-tab-${spaceIndex}-${tabIndex}`,
        tabName: `预热 ${spaceIndex + 1}-${tabIndex + 1}`,
        prefix,
        probes: Array.from({ length: panes }, () => next++),
      });
    });
  });
  const names = tabs.flatMap(({ prefix, probes }) => probes.map((_, i) => `${prefix}-${i + 1}`));
  return { tabs, names };
}

function paneTree(id: string, terminals: string[]) {
  const block = (terminal: string, index: number) => ({
    id: `${id}-pane-${index}`,
    type: "block",
    content: { terminal },
  });
  if (terminals.length === 1) return block(terminals[0]!, 0);
  if (terminals.length === 2)
    return { id: `${id}-root`, type: "row", children: terminals.map(block) };
  return {
    id: `${id}-root`,
    type: "row",
    children: [0, 2].map((start) => ({
      id: `${id}-col-${start}`,
      type: "column",
      children: terminals.slice(start, start + 2).map((t, i) => block(t, start + i)),
    })),
  };
}

async function writeLayout(socketPath: string, tabs: PlannedTab[], addresses: string[]) {
  const spaces = SHAPES.map(({ space }, index) => ({
    id: `pw-space-${index}`,
    name: space,
    folder: "",
    tabs: tabs
      .filter(({ spaceId }) => spaceId === `pw-space-${index}`)
      .map(({ tabId, tabName, probes }) => ({
        id: tabId,
        name: tabName,
        root: paneTree(
          tabId,
          probes.map((probe) => addresses[probe]!),
        ),
      })),
  }));
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

/** 固定种子的洗牌：每轮同一顺序，便于对照复跑。 */
function shuffle<T>(items: readonly T[], seed: number) {
  const result = [...items];
  let state = seed;
  for (let index = result.length - 1; index > 0; index -= 1) {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    const swap = state % (index + 1);
    [result[index], result[swap]] = [result[swap]!, result[index]!];
  }
  return result;
}

/**
 * 记下查看流打开与关闭次数。本机多路通道的 open / close 经 fetch 发出，Playwright 读不到请求体，
 * 所以在页面里包一层 fetch 计数；单独的 /api/observe 也算一次打开。
 */
async function countOpens(page: Page) {
  await page.addInitScript(() => {
    const counter = { opens: 0, closes: 0 };
    Reflect.set(window, "__observeCounter", counter);
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (path === "/api/observe") counter.opens += 1;
      if (path === "/api/observe/channel/update") {
        const body = (await request
          .clone()
          .json()
          .catch(() => ({}))) as { kind?: unknown };
        if (body.kind === "open") counter.opens += 1;
        if (body.kind === "close") counter.closes += 1;
      }
      return original(request);
    };
  });
  return () =>
    page.evaluate(
      () => Reflect.get(window, "__observeCounter") as { opens: number; closes: number },
    );
}

/**
 * 点击目标（标签或侧栏 Space），在动画帧里等目标标签的整组窗格都显示并画出探针画面。
 * 「可用」= 卡片数对上、每块画布有布局盒子，且画布上已经画出 `KEYS[`（隐藏时写入的输出要在显示后真正画出来）。
 */
async function clickUntilPainted(
  target: ReturnType<Page["locator"]>,
  { prefix, probes }: PlannedTab,
) {
  return target.evaluate(
    (element, { prefix, panes }) =>
      new Promise<{ ms: number; frames: number }>((resolve, reject) => {
        element.addEventListener(
          "click",
          () => {
            const start = performance.now();
            let frames = 0;
            const drawState = Reflect.get(window, "__drawState") as (
              canvas: HTMLCanvasElement,
            ) => { keys: boolean; draws: number } | undefined;
            function tick() {
              frames += 1;
              const cards = [...document.querySelectorAll('[data-slot="pane-card"]')].filter(
                (card) =>
                  card
                    .querySelector('[data-slot="pane-title"]')
                    ?.textContent?.startsWith(`${prefix}-`) && card.getClientRects().length > 0,
              );
              const ready =
                cards.length === panes &&
                cards.every((card) => {
                  const canvas = card.querySelector<HTMLCanvasElement>("canvas");
                  return (
                    canvas && canvas.getClientRects().length > 0 && drawState(canvas)?.keys === true
                  );
                });
              if (ready) resolve({ ms: performance.now() - start, frames });
              else if (performance.now() - start > 8000)
                reject(
                  new Error(
                    `画面超时：${prefix} ${JSON.stringify(
                      cards.map((card) => {
                        const canvas = card.querySelector("canvas");
                        return canvas && [canvas.width, canvas.height, drawState(canvas)];
                      }),
                    )}`,
                  ),
                );
              else requestAnimationFrame(tick);
            }
            requestAnimationFrame(tick);
          },
          { capture: true, once: true },
        );
        (element as HTMLElement).click();
      }),
    { prefix, panes: probes.length },
    { timeout: 10_000 },
  );
}

const spaceRow = (page: Page, name: string) =>
  page.locator('[data-slot="space-row"]').filter({ hasText: name });
const tabButton = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

/** 等后台预热完成：没有标签在预热，隐藏画布数达到预期。返回从页面导航起的毫秒数。 */
async function waitPrewarmed(page: Page, hiddenPanes?: number) {
  const read = () =>
    page.evaluate(() => ({
      warming: document.querySelector("[data-warming]") !== null,
      hidden: document.querySelectorAll(".workspace-tree[hidden] canvas").length,
      hiddenPanes: document.querySelectorAll(".workspace-tree[hidden] [data-slot=pane-card]")
        .length,
    }));
  // 预算可能装不下全部标签：等预热结束且挂上的隐藏窗格都有画布。
  await expect
    .poll(
      async () => {
        const state = await read();
        return (
          !state.warming &&
          state.hidden === state.hiddenPanes &&
          (hiddenPanes === undefined || state.hidden === hiddenPanes)
        );
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  return { ms: await page.evaluate(() => performance.now()), ...(await read()) };
}

async function readAll(core: Awaited<ReturnType<typeof startCore>>, count: number) {
  const readings: ProbeReading[] = [await core.probe()];
  for (let index = 1; index < count; index += 1) readings.push(await core.probeExtra!(index - 1));
  return readings;
}

function p95(values: number[]) {
  return quantile(values, 0.95);
}

/** 首次切入全部未访问的标签：跨 Space 先点侧栏，再按洗牌顺序点该 Space 里其余标签。 */
async function firstVisits(
  page: Page,
  tabs: PlannedTab[],
  seed: number,
  counter: () => Promise<{ opens: number }>,
) {
  const samples: {
    tab: string;
    via: "space" | "tab";
    ms: number;
    frames: number;
    opens: number;
  }[] = [];
  const opens = async () => (await counter()).opens;
  const spaceOrder = shuffle(
    SHAPES.map(({ space }) => space),
    seed,
  );
  let current: string = SHAPES[0].space;
  for (const spaceName of spaceOrder) {
    const inSpace = tabs.filter((tab) => tab.spaceName === spaceName);
    const first = inSpace[0]!;
    if (spaceName !== current) {
      const before = await opens();
      const result = { ...(await clickUntilPainted(spaceRow(page, spaceName), first)), opens: 0 };
      result.opens = (await opens()) - before;
      // 起始 Space 的第一个标签已经看过：切回它不算首次切入。
      if (spaceName !== SHAPES[0].space)
        samples.push({ tab: first.tabName, via: "space", ...result });
      current = spaceName;
    }
    for (const tab of shuffle(inSpace.slice(1), seed + 1)) {
      const before = await opens();
      const result = { ...(await clickUntilPainted(tabButton(page, tab.tabName), tab)), opens: 0 };
      result.opens = (await opens()) - before;
      samples.push({ tab: tab.tabName, via: "tab", ...result });
    }
  }
  return samples;
}

/** 经中继打开某个终端的查看流（手机），后台记下最近一次控制事件里的在场名单。 */
async function observeAs(linked: LinkedEnvironment, address: string) {
  const { target } = linked;
  const phone = await createDevice();
  const session = await linked.trust(phone, { name: "预热验收手机", kind: "phone" });
  let coreId: string | undefined;
  await expect(async () => {
    const proof = await proveDevice(target, phone, "directory", session);
    const reply = await environmentRequest(target, "/api/terminals", proof, session);
    coreId = terminalDirectorySchema
      .parse(reply.body)
      .cores.find(({ terminals }) =>
        terminals.some((terminal) => terminal.address === address),
      )?.coreId;
    expect(coreId).toBeDefined();
  }).toPass({ timeout: 20_000 });
  const reference = { environmentId: target.environmentId, coreId: coreId!, address };
  const proof = await proveDevice(target, phone, "observe", session);
  const stream = await environmentStream(target, "/api/observe", { reference, ...proof }, session);
  expect(stream.status).toBe(200);
  const state: { control?: TerminalControlEvent } = {};
  void (async () => {
    try {
      for await (const line of stream.lines) {
        const event = terminalObserveEventSchema.parse(line);
        if (event.kind === "control") state.control = event;
      }
    } catch {
      // 流被关闭。
    }
  })();
  await expect.poll(() => state.control).toBeDefined();
  return { state, close: () => stream.close() };
}

/** 本机浏览器与 Electron 共用的首次切入场景；`linked` 存在时另核对背景在场语义。 */
type PlannedCore = Awaited<ReturnType<typeof startPlannedCore>>["core"];

async function firstVisitScenario(
  page: Page,
  memory: () => Promise<unknown>,
  core: PlannedCore,
  tabs: PlannedTab[],
  navigate: () => Promise<void>,
  linked: LinkedEnvironment | undefined,
) {
  const totalPanes = tabs.reduce((sum, { probes }) => sum + probes.length, 0);
  const counter = await countOpens(page);
  const before = await readAll(core, totalPanes);
  await navigate();
  const firstTab = tabs[0]!;
  await expect
    .poll(
      () =>
        page.evaluate(
          (prefix) =>
            [...document.querySelectorAll('[data-slot="pane-card"]')].filter((card) =>
              card.querySelector('[data-slot="pane-title"]')?.textContent?.startsWith(`${prefix}-`),
            ).length,
          firstTab.prefix,
        ),
      { timeout: 30_000 },
    )
    .toBe(firstTab.probes.length);
  const prewarm = await waitPrewarmed(page);
  const opensAfterPrewarm = (await counter()).opens;
  // 预画在空闲时逐个进行：等后台画布都画过一次再量内存。
  await page.waitForTimeout(3000);
  const memoryAfterPrewarm = await memory();

  // 背景在场：手机看一个只在后台预热、从没显示过的终端，在场名单里不应有「这台电脑」。
  let presence: unknown;
  const hiddenTab = tabs.find(({ spaceName }) => spaceName === SHAPES[2].space)!;
  const watcher = linked
    ? await observeAs(linked, (await core.addressOf(hiddenTab.probes[0]!))!)
    : undefined;
  if (watcher) {
    await expect.poll(() => watcher.state.control?.viewers ?? []).toEqual([]);
    presence = { hiddenViewers: watcher.state.control?.viewers ?? [] };
  }

  const opensAfterPresence = (await counter()).opens;
  const samples = await firstVisits(page, tabs, 174, counter);
  const opensAfterVisits = (await counter()).opens;
  if (watcher) {
    // 用户切到该标签后才算在看。
    await spaceRow(page, hiddenTab.spaceName).click();
    await clickUntilPainted(tabButton(page, hiddenTab.tabName), hiddenTab);
    await expect
      .poll(() => watcher.state.control?.viewers, { timeout: 15_000 })
      .toEqual([{ kind: "computer" }]);
    presence = { ...(presence as object), visibleViewers: watcher.state.control?.viewers };
    watcher.close();
  }
  const after = await readAll(core, totalPanes);
  const ms = samples.map(({ ms }) => ms);
  return {
    totalPanes,
    prewarmMs: prewarm.ms,
    prewarmedHiddenPanes: prewarm.hidden,
    opensAfterPrewarm,
    memoryAfterPrewarm,
    memoryAfterVisits: await memory(),
    opensAfterPresence,
    newObserveDuringSwitch: opensAfterVisits - opensAfterPresence,
    samples,
    p95Ms: p95(ms),
    maxMs: Math.max(...ms),
    maxFrames: Math.max(...samples.map(({ frames }) => frames)),
    probesUnchanged: JSON.stringify(after) === JSON.stringify(before),
    presence,
  };
}

/** 切回后的输入顺序与输入法：两个探针各自只收到发给自己的字节。 */
async function inputScenario(
  page: Page,
  core: Awaited<ReturnType<typeof startCore>>,
  tabs: PlannedTab[],
  ime: boolean,
) {
  const [a, b] = [tabs[1]!, tabs.find(({ spaceName }) => spaceName === SHAPES[1].space)!];
  const pane = (tab: PlannedTab) =>
    page
      .locator('[data-slot="pane-card"]')
      .filter({ has: page.locator('[data-slot="pane-title"]', { hasText: `${tab.prefix}-1` }) })
      .getByRole("region", { name: "终端画面" });
  const probeOf = (tab: PlannedTab) => {
    const index = tab.probes[0]!;
    return index === 0 ? core.probe() : core.probeExtra!(index - 1);
  };
  const show = async (tab: PlannedTab) => {
    await spaceRow(page, tab.spaceName).click();
    await clickUntilPainted(tabButton(page, tab.tabName), tab);
  };
  await show(a);
  await pane(a).click();
  await page.keyboard.type("ab");
  await expect.poll(async () => (await probeOf(a)).keys).toBe("6162");
  if (ime) {
    // 组合中点侧栏切走：Chromium 在输入框失焦时提交组合文字（与点工作台任何别处一致），
    // 旧窗格只收到这一次提交；隐藏后不再收到字节，新窗格确认的字照常送达。
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await show(b);
    await pane(b).click();
    await cdp.send("Input.insertText", { text: "你" });
    await expect.poll(async () => (await probeOf(b)).keys).toBe("e4bda0");
    expect((await probeOf(a)).keys).toBe("61626e69");
  } else {
    await show(b);
  }
  await show(a);
  await pane(a).click();
  await page.keyboard.type("cd");
  await expect.poll(async () => (await probeOf(a)).keys).toBe(ime ? "61626e696364" : "61626364");
  return { a: (await probeOf(a)).keys, b: (await probeOf(b)).keys };
}

async function startPlannedCore(root: string, socketPath?: string) {
  const { tabs, names } = plan();
  const core = await startCore(join(root, "core"), names[0]!, socketPath, {
    extraTerminals: names.slice(1),
  });
  const addresses = ["t7", ...core.extraAddresses];
  await writeLayout(core.socketPath, tabs, addresses);
  return {
    tabs,
    core: { ...core, addressOf: (probe: number) => Promise.resolve(addresses[probe]) },
  };
}

test.describe("本机工作台预热 @terminal-prewarm", () => {
  test.skip(!perf, "性能验收：需要 SIGO_TEST_PERF=1 与 SIGO_TEST_HC。");
  // 像素密度：默认 1；SIGO_TEST_DPR=2 按 Retina 量画布内存。
  test.use({ deviceScaleFactor: Number(process.env.SIGO_TEST_DPR ?? 1) });
  test.setTimeout(240_000);

  test("32 个终端、三个 Space：后台预热后随机首次切入直接出画，零新增查看流，不改行列", async ({
    page,
    browser,
    browserName,
  }) => {
    const root = mkdtempSync("/tmp/sigo-prewarm-");
    let linked: LinkedEnvironment | undefined;
    let core: Awaited<ReturnType<typeof startPlannedCore>>["core"] | undefined;
    try {
      const started = await startPlannedCore(root);
      core = started.core;
      linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
      await page.setViewportSize({ width: 1440, height: 900 });
      await markDraws(page);
      const href = await linked.signInLocal(page);
      const report = await firstVisitScenario(
        page,
        () => sampleMemory(page, browser, browserName),
        core,
        started.tabs,
        async () => {
          await page.goto(href);
        },
        linked,
      );
      const input = await inputScenario(page, core, started.tabs, browserName === "chromium");
      evidence(root, `prewarm-first-visit-${browserName}.json`, { ...report, input });
      expect.soft(report.newObserveDuringSwitch).toBe(0);
      expect.soft(report.probesUnchanged).toBe(true);
      expect.soft(report.maxFrames).toBeLessThanOrEqual(2);
      expect.soft(report.p95Ms).toBeLessThanOrEqual(50);
    } finally {
      await cleanUp(
        () => linked?.dispose(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });

  test("后台刷屏与长历史：前台回显、掉帧、RSS 与查看流数，预热与热切换版本对照", async ({
    browser,
    browserName,
  }) => {
    const root = mkdtempSync("/tmp/sigo-prewarm-load-");
    const floods = Array.from({ length: 12 }, (_, index) => ({
      name: `f${String(index).padStart(2, "0")}`,
      history: 5000,
      rate: Number(process.env.SIGO_TEST_FLOOD_RATE ?? 32 * 1024),
    }));
    let linked: LinkedEnvironment | undefined;
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    try {
      core = await startCore(join(root, "core"), "echo-probe", undefined, { floods });
      const block = (id: string, terminal: string) => ({
        id,
        type: "block",
        content: { terminal },
      });
      const floodTabs = [0, 1, 2].map((tab) => ({
        id: `flood-${tab}`,
        name: `刷屏 ${tab + 1}`,
        root: {
          id: `flood-${tab}-root`,
          type: "row",
          children: [0, 2].map((start) => ({
            id: `flood-${tab}-col-${start}`,
            type: "column",
            children: [0, 1].map((offset) =>
              block(
                `flood-${tab}-${start + offset}`,
                core!.floodAddresses[tab * 4 + start + offset]!,
              ),
            ),
          })),
        },
      }));
      const { version } = (await layoutRpc(core.socketPath, "doc.get")).result as {
        version: number;
      };
      await layoutRpc(core.socketPath, "doc.set", {
        version,
        value: {
          spaces: [
            {
              id: "load",
              name: "负载",
              folder: "",
              tabs: [{ id: "front", name: "前台", root: block("front-pane", "t7") }, ...floodTabs],
            },
          ],
        },
      });
      linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
      const reports: Record<string, unknown> = {};
      for (const retention of ["default", "recent"] as const) {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await context.newPage();
        try {
          await markDraws(page, retention);
          await markRowZero(page);
          await page.addInitScript(() => {
            const stamps: unknown[] = [];
            Reflect.set(window, "prewarmFloodStamps", stamps);
            document.addEventListener("sigo:test:scene-timing", (event) => {
              if (event instanceof CustomEvent) stamps.push(event.detail);
            });
          });
          const counter = await countOpens(page);
          await page.goto(await linked.signInLocal(page));
          const front = page.getByRole("region", { name: "终端画面" }).first();
          const startup = await page.waitForFunction(
            () => {
              const canvas = document.querySelector(
                ".workspace-tree:not([hidden]) .terminal-viewport canvas",
              );
              const read: unknown = Reflect.get(window, "__rowZero");
              return canvas instanceof HTMLCanvasElement &&
                typeof read === "function" &&
                String(Reflect.apply(read, undefined, [canvas])).includes("KEYS[")
                ? performance.now()
                : false;
            },
            undefined,
            { timeout: 30_000 },
          );
          const startupMs = await startup.jsonValue();
          await front.click();
          const startupEcho = await measureEcho(page, front, core, 12);
          try {
            if (retention === "default") {
              await expect(
                page.locator(".workspace-tree[hidden][data-scene-ready]").first(),
              ).toBeAttached({
                timeout: 20_000,
              });
              // 连续刷屏的标签允许超时回到冷路径。确认后台这一轮已经停手，再比较稳定态回显。
              await expect(page.locator("[data-warming]")).toHaveCount(0, { timeout: 20_000 });
              await expect(
                page.locator(".workspace-tree[hidden] .terminal-viewport canvas"),
              ).toHaveCount(0);
            }
          } catch (error) {
            console.info(
              "刷屏预热诊断",
              await page.evaluate(() => ({
                stamps: Reflect.get(window, "prewarmFloodStamps"),
                panels: [...document.querySelectorAll(".workspace-tree")].map((panel) => [
                  panel.getAttribute("data-scene-tab"),
                  panel.hasAttribute("data-warming"),
                  panel.hasAttribute("data-scene-prewarm"),
                  panel.querySelectorAll("canvas").length,
                ]),
              })),
            );
            throw error;
          }
          const memory = await sampleMemory(page, browser, browserName);
          const drawsBefore = await hiddenDraws(page);
          const echo = await measureEcho(page, front, core, 40);
          const drawsDuringEcho = (await hiddenDraws(page)) - drawsBefore;
          reports[retention] = {
            startupMs,
            startupEcho,
            ...echo,
            hiddenDrawsDuringEcho: drawsDuringEcho,
            hiddenCanvases: await page.locator(".workspace-tree[hidden] canvas").count(),
            observe: await counter(),
            memory,
          };
        } finally {
          await context.close();
        }
      }
      const report = {
        load: { floods: floods.length, historyLines: 5000, bytesPerSecond: floods[0]!.rate },
        ...reports,
      };
      evidence(root, `prewarm-load-${browserName}.json`, report);
      const prewarm = reports.default as { hiddenDrawsDuringEcho: number };
      expect.soft(prewarm.hiddenDrawsDuringEcho).toBe(0);
    } finally {
      await cleanUp(
        () => linked?.dispose(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });

  test("Electron：32 个终端后台预热后随机首次切入 @desktop", async () => {
    test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要图形会话。");
    const root = mkdtempSync("/tmp/sigo-prewarm-desk-");
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
    let core: Awaited<ReturnType<typeof startPlannedCore>>["core"] | undefined;
    try {
      const started = await startPlannedCore(root, join(root, "herdr-core", "default.sock"));
      core = started.core;
      app = await launchDesktop(root);
      const page = await app.firstWindow({ timeout: 10_000 });
      await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
      await markDraws(page);
      const report = await firstVisitScenario(
        page,
        () => sampleElectronMemory(app!),
        core,
        started.tabs,
        async () => {
          await page.reload();
        },
        undefined,
      );
      const input = await inputScenario(page, core, started.tabs, true);
      evidence(root, "prewarm-first-visit-electron.json", { ...report, input });
      expect.soft(report.newObserveDuringSwitch).toBe(0);
      expect.soft(report.probesUnchanged).toBe(true);
      expect.soft(report.maxFrames).toBeLessThanOrEqual(2);
      expect.soft(report.p95Ms).toBeLessThanOrEqual(50);
    } finally {
      await cleanUp(
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
});

/** 每次按一个键，量从 keydown 到前台画布画出新 KEYS 的时间；同时记录这段时间里的帧间隔。 */
async function measureEcho(
  page: Page,
  front: ReturnType<Page["locator"]>,
  core: Awaited<ReturnType<typeof startCore>>,
  count: number,
) {
  await page.evaluate(() => {
    const frames: number[] = [];
    let last = performance.now();
    function tick(now: number) {
      frames.push(now - last);
      last = now;
      if (Reflect.get(window, "__frames") === frames) requestAnimationFrame(tick);
    }
    Reflect.set(window, "__frames", frames);
    requestAnimationFrame(tick);
  });
  const canvas = front.locator("canvas");
  const latencies: number[] = [];
  let keys = (await core.probe()).keys;
  for (let index = 0; index < count; index += 1) {
    const char = String.fromCharCode(97 + (index % 26));
    keys += char.charCodeAt(0).toString(16);
    // 先挂好等待：keydown 时开始计时，画布 data-painted 出现新的 KEYS 时结束。
    await canvas.evaluate((element, expected) => {
      const text = Reflect.get(window, "__rowZero") as (canvas: HTMLCanvasElement) => string;
      let start = 0;
      // 每帧检查第 0 行：渲染在 rAF 里完成，画出来之后的下一次回调就能读到。
      const done = new Promise<number>((resolve, reject) => {
        const deadline = performance.now() + 5000;
        function tick() {
          // 折行处会混进空格，比较前去掉空白。
          if (
            start &&
            text(element as HTMLCanvasElement)
              .replace(/\s+/g, "")
              .includes(expected)
          )
            resolve(performance.now() - start);
          else if (performance.now() > deadline) reject(new Error(`回显超时：${expected}`));
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      document.addEventListener(
        "keydown",
        () => {
          start = performance.now();
        },
        { capture: true, once: true },
      );
      Reflect.set(window, "__echo", done);
    }, `KEYS[${keys}]`);
    await page.keyboard.press(char);
    latencies.push(
      await page
        .evaluate(() => Reflect.get(window, "__echo") as Promise<number>)
        .catch(async (error: unknown) => {
          throw new Error(
            `${String(error)}；探针 ${JSON.stringify(await core.probe())}；画面 ${await rowZero(canvas)}`,
          );
        }),
    );
  }
  const frames = await page.evaluate(() => {
    const frames = Reflect.get(window, "__frames") as number[];
    Reflect.set(window, "__frames", null);
    return frames.slice(1);
  });
  return {
    echoMs: {
      p50: quantile(latencies, 0.5),
      p95: quantile(latencies, 0.95),
      max: Math.max(...latencies),
    },
    frames: {
      count: frames.length,
      over20ms: frames.filter((value) => value > 20).length,
      over34ms: frames.filter((value) => value > 34).length,
      max: Math.max(...frames),
    },
  };
}

function quantile(values: number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)]!;
}

/** Electron：主进程 app.getAppMetrics() 给出各进程工作集。 */
async function sampleElectronMemory(app: Awaited<ReturnType<typeof launchDesktop>>) {
  return app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map(({ type, memory }) => ({
      type,
      workingSetMiB: Math.round(memory.workingSetSize / 1024),
    })),
  );
}

/** Chromium 读渲染进程 RSS 与 JS 堆；WebKit 读不到进程信息时只记 JS 堆缺失。 */
async function sampleMemory(page: Page, browser: Browser, browserName: string) {
  if (browserName !== "chromium") return { note: "非 Chromium：无进程内存接口" };
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  const { metrics } = await session.send("Performance.getMetrics");
  const heap = metrics.find(({ name }) => name === "JSHeapUsedSize")?.value ?? 0;
  const browserSession = await browser.newBrowserCDPSession();
  const { processInfo } = (await browserSession.send("SystemInfo.getProcessInfo")) as {
    processInfo: { type: string; id: number }[];
  };
  const renderers = processInfo.filter(({ type }) => type === "renderer").map(({ id }) => id);
  const rss = renderers.length
    ? execFileSync("ps", ["-o", "rss=", "-p", renderers.join(",")], { encoding: "utf8" })
        .trim()
        .split(/\s+/)
        .map(Number)
    : [];
  await browserSession.detach();
  return {
    jsHeapMiB: Math.round(heap / 1024 / 1024),
    rendererRssMiB: rss.map((kib) => Math.round(kib / 1024)),
  };
}
