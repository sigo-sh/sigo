import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { load } from "../mocks/recordings";

interface OutcomeMetaRecording {
  readonly outcomes: ReadonlyArray<{ readonly outcome: number }>;
  readonly questions: ReadonlyArray<{
    readonly question: number;
    readonly fallbackOutcome: number;
    readonly namedOutcomes: ReadonlyArray<number>;
    readonly settledNamedOutcomes: ReadonlyArray<number>;
  }>;
}

function expectedBrowseIdentities(): string[] {
  const meta = load<OutcomeMetaRecording>("info-outcomeMeta.json");
  if (meta === undefined) throw new Error("FIXTURE_GAP: 缺少 info-outcomeMeta.json");

  const owned = new Set<number>();
  const activeQuestions: string[] = [];
  for (const question of meta.questions) {
    question.namedOutcomes.forEach((outcomeId) => owned.add(outcomeId));
    question.settledNamedOutcomes.forEach((outcomeId) => owned.add(outcomeId));
    owned.add(question.fallbackOutcome);

    const settled = new Set(question.settledNamedOutcomes);
    const hasActiveSlot = question.namedOutcomes.some(
      (outcomeId) => outcomeId !== question.fallbackOutcome && !settled.has(outcomeId),
    );
    if (hasActiveSlot) activeQuestions.push(`question:${question.question}`);
  }

  const standalone = meta.outcomes
    .filter((outcome) => !owned.has(outcome.outcome))
    .map((outcome) => `standalone:${outcome.outcome}`);
  return [...activeQuestions, ...standalone].sort();
}

/** 录制里多数 outcome 24h 零成交：网格默认藏零成交盘（SIGLA-2169），本 spec 要的是全量浏览投影。 */
async function showZeroVolumeOutcomes(page: Page): Promise<void> {
  const toggle = page.getByTestId("markets-outcome-show-empty");
  await toggle.click();
  await expect(toggle).toHaveAttribute("data-state", "checked");
}

// 保留录制的 spot universe，浏览概率显式注入各侧 mark；mid 不再充当展示夹具。
const spotSnapshot = load<readonly [unknown, ReadonlyArray<{ readonly coin: string }>]>(
  "info-spotMetaAndAssetCtxs.json",
);
if (spotSnapshot === undefined) throw new Error("FIXTURE_GAP: 缺少 spot asset contexts");

const injectedCtxs = [
  ...spotSnapshot[1].filter((ctx) => !["#102250", "#102251"].includes(ctx.coin)),
  { coin: "#102250", markPx: "0.25", dayNtlVlm: "0", circulatingSupply: "0" },
  { coin: "#102251", markPx: "0.75", dayNtlVlm: "0", circulatingSupply: "0" },
];

test.use({
  hlMock: {
    info: {
      spotMetaAndAssetCtxs: [spotSnapshot[0], injectedCtxs],
      allMids: {
        "#102250": "0.25",
        "#102251": "0.75",
      },
    },
    // Markets 页还会订 allMids / spotAssetCtxs WS，录制帧里这两侧是 0.30006 / 0.69994；注入与 HTTP 同值，浏览概率才对得上。
    ws: {
      // Markets 页的 spot 行也订 spotAssetCtxs WS，其合成帧取自录制快照，同样要注入。
      spotAssetCtxs: { channel: "spotAssetCtxs", data: injectedCtxs },
      allMids: {
        channel: "allMids",
        data: { mids: { "#102250": "0.25", "#102251": "0.75" } },
      },
    },
  },
});

test("standalone outcome 卡片 footer 与图标点击都落到首行交易页", async ({ page }) => {
  for (const hitArea of ["outcome-card-footer", "outcome-card-icon"] as const) {
    await page.goto("/en-US/markets?tab=outcome");
    await showZeroVolumeOutcomes(page);
    await page.getByPlaceholder("Search").fill("June Fed rate change");

    const card = page.locator("article").filter({ hasText: "June Fed rate change" });
    await expect(card).toBeVisible();
    await expect(card.getByRole("link", { name: "June Fed rate change" })).toHaveAttribute(
      "href",
      "/en-US/trade/june-fed-rate-change-change",
    );
    await page.evaluate(() => {
      (window as Window & { __spaMarker?: boolean }).__spaMarker = true;
    });
    const target = card.getByTestId(hitArea);
    await target.scrollIntoViewIfNeeded();
    const bounds = await target.boundingBox();
    expect(bounds).not.toBeNull();
    const hitBounds = bounds as NonNullable<typeof bounds>;
    await page.mouse.click(hitBounds.x + hitBounds.width / 2, hitBounds.y + hitBounds.height / 2);

    await expect(page).toHaveURL(/\/en-US\/trade\/june-fed-rate-change-change$/);
    expect(
      await page.evaluate(() => (window as Window & { __spaMarker?: boolean }).__spaMarker),
    ).toBe(true);
  }
});

/**
 * 场景：standalone outcome 卡点 side 1 概率按钮直达该 side 交易页（无快捷下单弹窗），深链保留 side 1。
 * 前置：录制 outcomeMeta 中 June Fed outcome 未被 question 认领，sideSpecs=Change/No Change。
 * 动作：搜索 standalone 卡并点击 No Change 的 75% 按钮。
 * 断言：卡片可见；不弹对话框；SPA 跳到 side 1 slug，交易页落到 side 1 交易币。
 * 安全/清理：只读确定性网络 mock，无真实写入，无需清理。
 */
test("standalone outcome 可见，点 side 1 按钮直达该 side 交易页", async ({ page }) => {
  await page.goto("/en-US/markets?tab=outcome");
  await showZeroVolumeOutcomes(page);

  const identities = page.locator("[data-outcome-identity]");
  const expectedIdentities = expectedBrowseIdentities();
  await expect(identities).toHaveCount(expectedIdentities.length);
  expect(
    (
      await identities.evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-outcome-identity")),
      )
    ).sort(),
  ).toEqual(expectedIdentities);

  await page.getByPlaceholder("Search").fill("June Fed rate change");

  const card = page.locator("article").filter({ hasText: "June Fed rate change" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("No Change");
  const sideOneLink = card.getByRole("link", { name: "No Change 75%", exact: true });
  await expect(sideOneLink).toHaveAttribute("href", "/en-US/trade/june-fed-rate-change-no-change");
  // SPA 导航：点击前打标，整页刷新会丢掉它。
  await page.evaluate(() => {
    (window as Window & { __spaMarker?: boolean }).__spaMarker = true;
  });
  await sideOneLink.click();

  await expect(page).toHaveURL(/\/en-US\/trade\/june-fed-rate-change-no-change$/);
  expect(
    await page.evaluate(() => (window as Window & { __spaMarker?: boolean }).__spaMarker),
  ).toBe(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("market-header")).toContainText("June Fed rate change");
  await expect(page.getByTestId("market-header")).toContainText("Price (No Change)");
  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#102251");
});
