import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：Balances 的 spot PNL 战绩分享旅程。
 * 前置：确定性 recording 提供 HYPE 余额、entryNtl、BASE/USDC market 与 mark price。
 * 动作：分别从 perps/spot 路由打开 Balances，键盘触发分享，并执行 PNG 下载。
 * 断言：spot 冻结卡字段、隐私口径、可识别文件名与 light theme 恒定深色。
 * 安全/清理：全程使用密闭网只读 mock，无真实写入，无需清理。
 */

async function openHypeSpotShare(page: Page, route: string) {
  await page.goto(route);
  await page.getByTestId("tab-balances").click();

  const hypeRow = page.getByRole("row", { name: /^HYPE / });
  const usdcRow = page.getByRole("row", { name: /^USDC / });
  const share = hypeRow.getByTestId("spot-share");
  await expect(share).toHaveAttribute("aria-label", "HYPE/USDC: Share spot performance");
  await expect(usdcRow.getByTestId("spot-share")).toHaveCount(0);

  await share.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("position-share-dialog")).toBeVisible();
  return page.getByTestId("position-share-card");
}

for (const route of ["/en-US/trade/BTC", "/en-US/trade/PURR/USDC"]) {
  test(`${route} 共享 Balances 的 spot 战绩入口`, async ({ page }) => {
    const card = await openHypeSpotShare(page, route);
    await expect(card).toHaveAttribute("data-share-kind", "spot");
    await expect(card).toContainText("HYPE/USDC");
    await expect(card).toContainText("SPOT");
    await expect(card).toContainText(/^[\s\S]*[+-]\d+\.\d%[\s\S]*$/);
    await expect(card).toContainText("Entry Price");
    await expect(card).toContainText("Mark Price");
    await expect(card).not.toContainText("$");
  });
}

test("spot Save Image 下载清晰 PNG 并使用可识别文件名", async ({ page }) => {
  await openHypeSpotShare(page, "/en-US/trade/PURR/USDC");

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("position-share-save").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("sigla-hype-spot.png");

  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const png = Buffer.concat(chunks);
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(png.byteLength).toBeGreaterThan(5_000);
});

test("light theme 下 spot 分享卡仍保持恒定深色", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("sigla-theme", JSON.stringify({ state: { theme: "light" }, version: 0 }));
  });

  const card = await openHypeSpotShare(page, "/en-US/trade/PURR/USDC");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const background = await card.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(background).toMatch(/^rgb\(\d+,\s*\d+,\s*\d+\)$/);
  const [red = 255, green = 255, blue = 255] =
    /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(background)?.slice(1).map(Number) ?? [];
  const luminance = 0.299 * red + 0.587 * green + 0.114 * blue;
  expect(luminance).toBeLessThan(60);
});
