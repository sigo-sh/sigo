import { test as base, expect } from "@playwright/test";

import { installAcrossBridgeMock } from "../mocks/acrossBridgeMock";
import { installArbitrumRpcMock } from "../mocks/arbitrumRpcMock";
import { installAssetBrandingMock } from "../mocks/assetBrandingMock";
import { installHlMock, type HlMockHandle, type HlMockOverrides } from "../mocks/hlMock";
import { installHyperEvmBalanceMock } from "../mocks/hyperEvmBalanceMock";
import { installHyperUnitMock } from "../mocks/hyperUnitMock";
import { installNetworkGuard } from "../mocks/networkGuard";
import { installSpotMarketCapsMock } from "../mocks/spotMarketCapsMock";
import { installUserAuthOfflineMock } from "../mocks/userAuthOfflineMock";
import { publishTestEvidenceMetadata } from "./testEvidenceMetadata";

/**
 * 确定性层测试入口（ADR-0050）。
 *
 *   import { test, expect } from "../fixtures/test";
 *
 * 自动装 HL 网络 mock（`hlMock`）+ 兜底关引导遮罩。登录态由 webServer 的
 * DEV_AUTO_AUTH 自动完成（本地签名器，custody `local`），spec 无需管认证。
 *
 * 场景化 override：`test.use({ hlMock: { info: { clearinghouseState: buildX() } } })`。
 */
export const test = base.extend<{
  /** HL mock override（按需在 test.use 传 info/ws/exchange 覆盖）。 */
  hlMock: HlMockOverrides;
  _networkGuard: void;
  _acrossBridgeMock: void;
  _arbitrumRpcMock: void;
  _hyperEvmBalanceMock: void;
  _assetBrandingMock: void;
  _hyperUnitMock: void;
  _userAuthOfflineMock: void;
  hlMockHandle: HlMockHandle;
  _pinUiState: void;
  _testEvidenceMetadata: void;
}>({
  hlMock: [{}, { option: true }],

  _testEvidenceMetadata: [
    async ({ hlMock: _hlMock }, use, testInfo) => {
      await publishTestEvidenceMetadata(testInfo);
      await use();
    },
    { auto: true },
  ],

  /**
   * 密闭网（deny-by-default）——**必须最先装**：`page.route` 按注册倒序匹配，兜底先注册才会最后
   * 才轮到它，具体 mock（hlMock / predictionMock）后注册方能压过。顺序由下面 `hlMockHandle`
   * 显式依赖本 fixture 强制，不靠声明次序的巧合。
   */
  _networkGuard: [
    async ({ page, baseURL }, use) => {
      if (!baseURL) throw new Error("确定性 E2E 缺少 baseURL，无法建立密闭网");
      const handle = await installNetworkGuard(page, { appUrl: baseURL });
      await use();
      // teardown：有请求绕过所有 mock 打了真实互联网 → 响亮引爆（防「结果由外部世界决定」）。
      handle.assertNoEscapes();
    },
    { auto: true },
  ],

  _acrossBridgeMock: [
    async ({ page, _networkGuard }, use) => {
      void _networkGuard;
      await installAcrossBridgeMock(page);
      await use();
    },
    { auto: true },
  ],

  _assetBrandingMock: [
    async ({ page, _arbitrumRpcMock }, use) => {
      void _arbitrumRpcMock;
      await installAssetBrandingMock(page);
      await installSpotMarketCapsMock(page);
      await use();
    },
    { auto: true },
  ],

  _hyperUnitMock: [
    async ({ page, _networkGuard }, use) => {
      void _networkGuard;
      await installHyperUnitMock(page);
      await use();
    },
    { auto: true },
  ],

  _userAuthOfflineMock: [
    async ({ page, _networkGuard }, use) => {
      void _networkGuard;
      await installUserAuthOfflineMock(page);
      await use();
    },
    { auto: true },
  ],

  _arbitrumRpcMock: [
    async ({ page, _networkGuard }, use) => {
      void _networkGuard;
      const handle = await installArbitrumRpcMock(page);
      await use();
      handle.assertNoUnknownMethods();
    },
    { auto: true },
  ],

  _hyperEvmBalanceMock: [
    async ({ page, _networkGuard }, use) => {
      void _networkGuard;
      const handle = await installHyperEvmBalanceMock(page);
      await use();
      handle.assertNoUnknownMethods();
    },
    { auto: true },
  ],

  hlMockHandle: [
    async ({ page, hlMock, _assetBrandingMock }, provide) => {
      void _assetBrandingMock; // 强制顺序：密闭网 → 品牌图 mock → HL mock
      const handle = await installHlMock(page, hlMock);
      try {
        await provide(handle);
      } finally {
        // teardown：本次跑触及了 required 缺失/未登记 type → 响亮引爆（防无声测空）。
        handle.assertNoMissing();
      }
    },
    { auto: true },
  ],

  _pinUiState: [
    async ({ page }, use) => {
      // 跳过 driver.js 引导（K线设置引导会弹遮罩挡交互）
      await page.addInitScript(() => {
        localStorage.setItem("tour.kline_settings_guide", '"true"');
        // 显式 pin 交易设置：confirmBeforeOrder=true → 下单二次确认必现（确定性态不靠 app 默认漂移）。
        // 保留同一测试中用户已修改的其他偏好，才能真实验证 reload 后的持久化行为。
        const persisted = JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}") as {
          state?: Record<string, unknown>;
          version?: number;
        };
        localStorage.setItem(
          "sigla-trade-settings",
          JSON.stringify({
            state: { ...persisted.state, confirmBeforeOrder: true },
            version: persisted.version ?? 0,
          }),
        );
      });
      // 兜底：自动移除 driver.js 遮罩
      await page.addLocatorHandler(page.locator(".driver-overlay"), async () => {
        await page.evaluate(() => {
          document
            .querySelectorAll(".driver-overlay, .driver-popover, .driver-popover-tip")
            .forEach((el) => el.remove());
          document.body.classList.remove("driver-active", "driver-fade");
        });
      });
      await use();
    },
    { auto: true },
  ],
});

export { expect };
