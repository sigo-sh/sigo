import { expect, test } from "../fixtures/test";
import { allDexsAssetCtxsFrame } from "../mocks/fixtureRegistry";

/**
 * 场景：交易对选择器已向下滚动时，全市场 ticker 刷新。
 * 前置：确定性 fixture 提供足够多的 perp 行；品牌图 manifest 固定为空，避免外网参与断言。
 * 动作：打开选择器并把虚拟列表滚到中部，推一帧 `allDexsAssetCtxs`（每个 ctx 的 markPx 都变，ADR-0152）。
 * 断言：列表保留用户滚动位置，不得跳回顶部。
 * 安全/清理：全程密闭网 mock，无写入，无需清理。
 */
test("ticker 刷新不会把交易对列表重置到顶部", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("market-symbol-trigger").click();

  const list = page.getByTestId("symbol-table-body");
  await expect(list).toBeVisible();
  await expect
    .poll(() => list.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true);

  await list.evaluate((element) => {
    element.scrollTop = 400;
  });
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(300);

  await expect.poll(() => hlMockHandle.wsSubscriberCount("allDexsAssetCtxs")).toBeGreaterThan(0);
  const base = allDexsAssetCtxsFrame().data as {
    ctxs: ReadonlyArray<readonly [string, ReadonlyArray<{ markPx: string }>]>;
  };
  hlMockHandle.emitWs("allDexsAssetCtxs", {
    channel: "allDexsAssetCtxs",
    data: {
      ctxs: base.ctxs.map(([dex, ctxs]) => [
        dex,
        ctxs.map((ctx) => ({ ...ctx, markPx: `${ctx.markPx}1` })),
      ]),
    },
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

  expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(300);
});
