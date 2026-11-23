import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import {
  installBotThreadMock,
  mockCreatedAt,
  mockMessage,
  mockMessages,
  type MockBot,
} from "../mocks/botThreadMock";
import { installStrategyMock } from "../mocks/strategyMock";

/**
 * Bot 线程进入不跳（SIGLA-1898，ADR-0229 §5）：virtua 列表 + 跟随 + 骨架 + 未读分界 + 加密本地副本。
 * 布局偏移用 `PerformanceObserver('layout-shift')` 记，只算「首次出现消息之后」的那些（之前是骨架 / 页面装配）。
 * 后端是确定性 mock（`botThreadMock`）：users 会话 + bot HTTP + `thread=2` 线程 WS。
 */

const A: MockBot = { botId: "bot-a", name: "Alpha", messages: mockMessages("bot-a", 1, 30) };
const B: MockBot = { botId: "bot-b", name: "Bravo", messages: mockMessages("bot-b", 1, 6) };
const EMPTY: MockBot = { botId: "bot-empty", name: "Empty", messages: [] };

/** 导航前注入：记 layout-shift、首条消息出现时刻、是否出现过空线程起手提示。 */
async function observeThread(page: Page) {
  await page.addInitScript(() => {
    const probe = {
      shifts: [] as { t: number; v: number }[],
      firstMessage: -1,
      emptyShown: false,
      /** 第一帧画出消息时离底多远（「先在顶部再跳到底」那一帧会是一大截）。 */
      firstPaintGap: -1,
    };
    Object.assign(window, { __threadProbe: probe });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number })[])
        probe.shifts.push({ t: entry.startTime, v: entry.value });
    }).observe({ type: "layout-shift", buffered: true });
    const check = () => {
      if (probe.firstMessage < 0 && document.querySelector('[data-testid^="bot-message-"]'))
        probe.firstMessage = performance.now();
      if (document.querySelector('[data-testid="bot-thread-empty"]')) probe.emptyShown = true;
    };
    new MutationObserver(check).observe(document, { subtree: true, childList: true });
    const frame = () => {
      const el = document.querySelector<HTMLElement>('[data-testid="bot-thread"]');
      const shown = el
        ? [...el.querySelectorAll('[data-testid^="bot-message-"]')].some(
            (node) => getComputedStyle(node).visibility === "visible",
          )
        : false;
      if (el && shown) probe.firstPaintGap = el.scrollHeight - el.scrollTop - el.clientHeight;
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

interface Probe {
  readonly shifts: readonly { t: number; v: number }[];
  readonly firstMessage: number;
  readonly emptyShown: boolean;
  readonly firstPaintGap: number;
}

const readProbe = (page: Page) =>
  page.evaluate(() => (window as unknown as { __threadProbe: Probe }).__threadProbe);

/** 首次出现消息之后的累计布局偏移。 */
async function shiftAfterContent(page: Page): Promise<number> {
  const probe = await readProbe(page);
  return probe.shifts.filter((shift) => shift.t >= probe.firstMessage).reduce((s, x) => s + x.v, 0);
}

/** 重置探针（同一页面内的第二次进入：切 bot / 回来）。 */
const resetProbe = (page: Page) =>
  page.evaluate(() => {
    const probe = (
      window as unknown as { __threadProbe: { shifts: unknown[]; firstMessage: number } }
    ).__threadProbe;
    probe.shifts = [];
    probe.firstMessage = -1;
  });

const scroller = (page: Page) => page.getByTestId("bot-thread");

const distanceFromBottom = (page: Page) =>
  scroller(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

/** 视口里第一条可见消息与它相对滚动容器顶边的位置。 */
const firstVisible = (page: Page) =>
  scroller(page).evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const items = [...el.querySelectorAll<HTMLElement>('[data-testid^="bot-message-"]')]
      .map((node) => ({
        id: node.dataset["testid"] ?? "",
        top: node.getBoundingClientRect().top - top,
      }))
      .filter((item) => item.top >= 0)
      .sort((a, b) => a.top - b.top);
    return items[0] ?? null;
  });

/** 某条消息顶边相对滚动容器顶边的位置。 */
const topOf = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .evaluate(
      (node) =>
        node.getBoundingClientRect().top -
        (node.closest('[data-testid="bot-thread"]')?.getBoundingClientRect().top ?? 0),
    );

/** 等滚动位置与内容高度连续若干帧不变（落点 / 测量 / 滚轮惯性都走完），代替固定 sleep。 */
const settle = (page: Page) =>
  scroller(page).evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        let last = "";
        let stable = 0;
        const tick = () => {
          const now = `${String(el.scrollTop)}|${String(el.scrollHeight)}`;
          stable = now === last ? stable + 1 : 0;
          last = now;
          if (stable >= 5) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );

const contentHeight = (page: Page) => scroller(page).evaluate((el) => el.scrollHeight);

/** 首次落点稳定（骨架撤掉、列表显出）。 */
async function waitSettled(page: Page) {
  await expect(page.locator('[data-testid^="bot-message-"]').first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId("bot-thread-skeleton")).toHaveCount(0);
}

test.describe("Bot 线程进入不跳", () => {
  // vite dev 首次编译 Bot 页较慢
  test.setTimeout(90_000);

  // Bot 页侧栏顺带拉群头与策略列表：本旅程不验，认领成空表，别让确定性层出网（同 bot-computer-live-tail.spec）。
  test.beforeEach(async ({ page }) => {
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
      route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
    );
    await installStrategyMock(page);
  });

  test("冷启动：同步中出骨架不出空线程，首次出现内容后零偏移、贴底", async ({ page }) => {
    await observeThread(page);
    await installBotThreadMock(page, { bots: [A, B], syncDelayMs: 1_500 });
    await page.goto(`/en-US/bot/${A.botId}`);

    // 同步帧到之前：骨架在、输入框已经能打字
    await expect(page.getByTestId("bot-thread-skeleton")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("bot-composer").fill("draft before sync");
    await expect(page.getByTestId("bot-composer")).toHaveValue("draft before sync");

    await waitSettled(page);
    await settle(page);
    const probe = await readProbe(page);
    expect(probe.emptyShown).toBe(false);
    // 第一帧画出来的消息就已贴底（不是先在顶部再跳）
    expect(probe.firstPaintGap).toBeGreaterThanOrEqual(0);
    expect(probe.firstPaintGap).toBeLessThanOrEqual(1);
    expect(await shiftAfterContent(page)).toBe(0);
    expect(await distanceFromBottom(page)).toBeLessThanOrEqual(1);
  });

  test("缓存命中 / 刷新（本地副本）：落点回到离开时的阅读锚点，零偏移", async ({ page }) => {
    await observeThread(page);
    await installBotThreadMock(page, { bots: [A, B] });
    await page.goto(`/en-US/bot/${A.botId}`);
    await waitSettled(page);

    // 往上读一段再离开
    await scroller(page).hover();
    await page.mouse.wheel(0, -900);
    await expect(page.getByTestId("bot-jump-to-latest")).toBeVisible();
    await settle(page);
    const left = await firstVisible(page);
    expect(left).not.toBeNull();

    // 切走再切回：本会话内存 store + 尺寸缓存
    await page.getByTestId(`sidebar-bot-${B.botId}`).click();
    await expect(page.getByTestId(`bot-message-${B.messages[0]?.id ?? ""}`)).toBeVisible();
    await resetProbe(page);
    await page.getByTestId(`sidebar-bot-${A.botId}`).click();
    await waitSettled(page);
    await settle(page);
    expect(await shiftAfterContent(page)).toBe(0);
    const back = await firstVisible(page);
    expect(back?.id).toBe(left?.id);
    expect(Math.abs((back?.top ?? 0) - (left?.top ?? 0))).toBeLessThanOrEqual(2);

    // 刷新：冷启动从加密本地副本恢复同一锚点
    await page.reload();
    await waitSettled(page);
    await settle(page);
    expect(await shiftAfterContent(page)).toBe(0);
    expect((await readProbe(page)).emptyShown).toBe(false);
    const reloaded = await firstVisible(page);
    expect(reloaded?.id).toBe(left?.id);
    expect(Math.abs((reloaded?.top ?? 0) - (left?.top ?? 0))).toBeLessThanOrEqual(2);
  });

  test("真正的空线程（已同步、0 条、没有更早的）才出起手提示", async ({ page }) => {
    await installBotThreadMock(page, { bots: [EMPTY], syncDelayMs: 1_000 });
    await page.goto(`/en-US/bot/${EMPTY.botId}`);
    await expect(page.getByTestId("bot-thread-skeleton")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("bot-thread-empty")).toHaveCount(0);
    await expect(page.getByTestId("bot-thread-empty")).toBeVisible();
    await expect(page.getByTestId("bot-thread-skeleton")).toHaveCount(0);
  });

  test("往上翻页加载更早的消息：视口不跳", async ({ page }) => {
    const long: MockBot = {
      botId: "bot-long",
      name: "Long",
      older: mockMessages("bot-long", 1, 50),
      messages: mockMessages("bot-long", 51, 100),
    };
    // 回包晚到：先量插入前的视口，再量插入后
    const mock = await installBotThreadMock(page, { bots: [long], loadOlderDelayMs: 1_500 });
    await page.goto(`/en-US/bot/${long.botId}`);
    await waitSettled(page);
    await scroller(page).hover();
    // 一路往上，直到触发 loadOlder
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, -600);
        return mock.loadOlderCalls;
      })
      .toBeGreaterThan(0);
    await settle(page);
    const before = await firstVisible(page);
    const heightBefore = await contentHeight(page);
    // 更早的那页插到前面（内容变高）后，视口里的那条消息不动
    await expect.poll(() => contentHeight(page)).toBeGreaterThan(heightBefore + 1_000);
    await settle(page);
    // 同一条消息相对视口的位置不变
    const after = await topOf(page, before?.id ?? "");
    expect(Math.abs(after - (before?.top ?? 0))).toBeLessThanOrEqual(2);
  });

  test("流式回复贴底跟随；向上滚后不被抢回", async ({ page }) => {
    const mock = await installBotThreadMock(page, { bots: [A] });
    await page.goto(`/en-US/bot/${A.botId}`);
    await waitSettled(page);

    // 一条回复逐段变长（增量帧按 id 替换）
    const reply = (paragraphs: number) => ({
      ...mockMessage(A.botId, 31),
      parts: [
        {
          type: "text" as const,
          text: Array.from(
            { length: paragraphs },
            (_, i) => `Streaming paragraph ${String(i + 1)}`,
          ).join("\n\n"),
        },
      ],
    });
    for (let n = 1; n <= 6; n++) {
      const height = await contentHeight(page);
      mock.pushDelta(A.botId, [reply(n)]);
      await expect.poll(() => contentHeight(page)).toBeGreaterThan(height);
      await settle(page);
      expect(await distanceFromBottom(page)).toBeLessThanOrEqual(1);
    }

    // 用户往上滚：之后再变长也不抢回
    await scroller(page).hover();
    await page.mouse.wheel(0, -400);
    await settle(page);
    const held = await scroller(page).evaluate((el) => el.scrollTop);
    for (let n = 7; n <= 10; n++) {
      const height = await contentHeight(page);
      mock.pushDelta(A.botId, [reply(n)]);
      await expect.poll(() => contentHeight(page)).toBeGreaterThan(height);
    }
    await settle(page);
    expect(await scroller(page).evaluate((el) => el.scrollTop)).toBe(held);
    expect(await distanceFromBottom(page)).toBeGreaterThan(1);
    await expect(page.getByTestId("bot-jump-to-latest")).toBeVisible();
  });

  test("未读分界线 +「↑ N unread」入口", async ({ page }) => {
    // 第 10 条之后的 bot 产出都未读
    const unread: MockBot = { ...A, botId: "bot-unread", readBoundary: mockCreatedAt(10) };
    const messages = mockMessages("bot-unread", 1, 30);
    await installBotThreadMock(page, { bots: [{ ...unread, messages }] });
    await page.goto(`/en-US/bot/${unread.botId}`);
    await waitSettled(page);
    // 分界画在第 11 条（第一条晚于分界的 bot 产出）之前；落点仍贴底，分界在视口上方
    const above = page.getByTestId("bot-unread-above");
    await expect(above).toBeVisible();
    await expect(above).toContainText("unread");
    await above.click();
    const divider = page.getByTestId("bot-unread-divider");
    await expect(divider).toBeInViewport();
    await expect(above).toHaveCount(0);
  });
});
