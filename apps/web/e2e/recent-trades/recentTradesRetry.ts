import { expect, type Page } from "@playwright/test";

/** recentTrades 专用挂起边界；忽略 abort 才能复现 transport promise 永不 settle。 */
export async function installStalledTradesFetch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const state = { recover: false, requests: [] as string[], firstRequestAt: 0 };
    Object.assign(window, { __recentTradesRetry: state });
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!/hyperliquid(-testnet)?\.xyz\/info$/.test(url)) return nativeFetch(input, init);
      const raw =
        typeof init?.body === "string"
          ? init.body
          : input instanceof Request
            ? await input.clone().text()
            : "{}";
      const body: unknown = JSON.parse(raw);
      if (
        typeof body !== "object" ||
        body === null ||
        !("type" in body) ||
        body.type !== "recentTrades"
      )
        return nativeFetch(input, init);
      if (!("coin" in body) || typeof body.coin !== "string")
        throw new Error("recentTrades 请求缺少 coin");
      state.requests.push(body.coin);
      state.firstRequestAt ||= Date.now();
      if (!state.recover) return new Promise<Response>(() => undefined);
      return nativeFetch(input, init);
    };
  });
}

/** 等待真实截止失败后放行 fetch，再经当前成交面板重试。 */
export async function retryStalledRecentTrades(page: Page, coin: string): Promise<void> {
  const trades = page.getByTestId("recent-trades");
  const retry = trades.getByTestId("recent-trades-retry");
  await expect(retry).toBeVisible({ timeout: 15_000 });
  await expect(trades.getByRole("alert")).toContainText("Something went wrong fetching this data.");
  await expect(retry).toHaveAccessibleName("Retry");
  const stalled = (await page.evaluate(
    "({ requests: window.__recentTradesRetry.requests, waited: Date.now() - window.__recentTradesRetry.firstRequestAt })",
  )) as { requests: string[]; waited: number };
  expect(stalled.requests).toEqual([coin]);
  expect(stalled.waited).toBeGreaterThanOrEqual(9_500);
  await page.evaluate("window.__recentTradesRetry.recover = true");
  await retry.click();
}
