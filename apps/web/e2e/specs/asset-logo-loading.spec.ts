import { expect, test } from "../fixtures/test";

const MANIFEST_URL = "https://assets.sigla.pro/market-icons/v1/manifest.json";
const BITCOIN_LOGO_URL = "https://assets.sigla.pro/market-icons/v1/assets/bitcoin-012345abcdef.png";
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlHkAAAAASUVORK5CYII=",
  "base64",
);

/**
 * 场景：交易页首屏的 BTC 品牌图经历 manifest 冷加载。
 * 前置：manifest 响应由测试手动放行，BTC 图片走确定性本地响应。
 * 动作：先观察 manifest pending 态，再放行并等待图片完成解码。
 * 断言：pending 态不显示字母 fallback；随后真实图片可见且已解码。
 * 安全/清理：品牌图与 HL 全部由密闭网 mock，无写入，无需清理。
 */
test("品牌图冷加载不会先闪字母 fallback", async ({ page }) => {
  let releaseManifest: (() => void) | undefined;
  let confirmManifestRequested: (() => void) | undefined;
  const manifestGate = new Promise<void>((resolve) => {
    releaseManifest = resolve;
  });
  const manifestRequested = new Promise<void>((resolve) => {
    confirmManifestRequested = resolve;
  });

  await page.route(MANIFEST_URL, async (route) => {
    confirmManifestRequested?.();
    await manifestGate;
    await route.fulfill({
      json: {
        schemaVersion: 1,
        generatedAt: "2026-08-09T00:00:00.000Z",
        assets: {
          bitcoin: {
            path: "/market-icons/v1/assets/bitcoin-012345abcdef.png",
            sha256: "0".repeat(64),
          },
        },
        identities: {
          "mainnet:perp:BTC": "bitcoin",
          "testnet:perp:BTC": "bitcoin",
        },
      },
    });
  });
  await page.route(BITCOIN_LOGO_URL, async (route) => {
    await route.fulfill({ body: ONE_PIXEL_PNG, contentType: "image/png" });
  });

  await page.goto("/en-US/trade/BTC");
  const trigger = page.getByTestId("market-symbol-trigger");
  await expect(trigger).toBeVisible();
  await manifestRequested;
  await expect(trigger.getByText("BT", { exact: true })).toHaveCount(0);

  releaseManifest?.();
  const image = trigger.locator(`img[src="${BITCOIN_LOGO_URL}"]`);
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate((element) => {
        if (!(element instanceof HTMLImageElement)) return false;
        return element.complete && element.naturalWidth > 0;
      }),
    )
    .toBe(true);
  await expect(image).toHaveCSS("opacity", "1");
});
