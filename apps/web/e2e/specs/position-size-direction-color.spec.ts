import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 场景：持仓 Size 按多空方向使用涨跌语义色。
 * 前置：确定性账户注入一条 ETH 持仓，并分别翻转为 long / short。
 * 动作：打开 Positions，在 dark / light 主题下读取 Size 单元格的 computed color。
 * 断言：数量与币种继承同一方向色，且两套主题下均与背景可区分。
 * 安全/清理：只读网络 mock，不发 `/exchange` 请求。
 */
function accountWithSignedSize(signedSize: string): {
  readonly info: unknown;
  readonly ws?: { readonly channel: string; readonly data: unknown };
} {
  const account = structuredClone(scenarios.accountWithPositions());
  const info = account.info as {
    assetPositions: Array<{ position: { szi: string } }>;
  };
  info.assetPositions[0]!.position.szi = signedSize;

  if (account.ws) {
    const ws = account.ws as {
      data: { clearinghouseState: { assetPositions: Array<{ position: { szi: string } }> } };
    };
    ws.data.clearinghouseState.assetPositions[0]!.position.szi = signedSize;
  }

  return {
    info: account.info,
    ...(account.ws === null ? {} : { ws: account.ws }),
  };
}

async function measureDirectionColors(
  size: Locator,
  directionClass: "text-long" | "text-short",
): Promise<{
  readonly value: string;
  readonly coin: string;
  readonly semantic: string;
}> {
  return size.evaluate((element, semanticClass) => {
    const reference = document.createElement("span");
    reference.className = semanticClass;
    document.body.append(reference);
    const semantic = getComputedStyle(reference).color;
    reference.remove();

    return {
      value: getComputedStyle(element.querySelector("div")!).color,
      coin: getComputedStyle(element.querySelector("span")!).color,
      semantic,
    };
  }, directionClass);
}

async function expectReadableDirectionColor(
  page: Page,
  expectedClass: "text-long" | "text-short",
): Promise<void> {
  const size = page.locator('[data-position-coin="ETH"] [data-testid="pos-size"]');
  await expect(size).toBeVisible();

  for (const theme of ["dark", "light"] as const) {
    if (theme === "light") {
      // 已登录态交易页上没有主题开关（在 Settings → General）：直接写主题偏好的持久值后重载。
      await page.evaluate(() => {
        localStorage.setItem(
          "sigla-theme",
          JSON.stringify({ state: { theme: "light", preference: "light" }, version: 0 }),
        );
      });
      await page.reload();
      await page.getByTestId("tab-positions").click();
      await expect(size).toBeVisible();
    }
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const colors = await measureDirectionColors(size, expectedClass);
    expect(colors.value).toBe(colors.semantic);
    expect(colors.coin).toBe(colors.semantic);
    // ADR-0366：light 档不再为 AA 压暗涨跌色，断言只守「渲染色 == 语义 token」。
  }
}

test.describe("long position", () => {
  const account = accountWithSignedSize("0.01");
  test.use({
    hlMock: {
      info: { clearinghouseState: account.info },
      ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
    },
  });

  test("多头 Size 在暗亮主题下使用涨色", async ({ page }) => {
    await page.goto("/en-US/trade/ETH");
    await page.getByTestId("tab-positions").click();
    await expect(page.getByTestId("positions-view")).toBeVisible();
    await expectReadableDirectionColor(page, "text-long");
  });
});

test.describe("short position", () => {
  const account = accountWithSignedSize("-0.01");
  test.use({
    hlMock: {
      info: { clearinghouseState: account.info },
      ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
    },
  });

  test("空头 Size 在暗亮主题下使用跌色", async ({ page }) => {
    await page.goto("/en-US/trade/ETH");
    await page.getByTestId("tab-positions").click();
    await expect(page.getByTestId("positions-view")).toBeVisible();
    await expectReadableDirectionColor(page, "text-short");
  });
});
