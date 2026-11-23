import { test as base, expect as baseExpect } from "@playwright/test";

import { testnetWriteNetworkViolation } from "./testnetWriteSafety";

const WRITE_OPT_IN = process.env["E2E_ALLOW_TESTNET_WRITE"];
const DEDICATED_PRIVATE_KEY = process.env["E2E_TESTNET_WALLET_PRIVATE_KEY"];

if (WRITE_OPT_IN !== "1") {
  throw new Error(
    "TESTNET_WRITE_GUARD: 真写测试必须显式设置 E2E_ALLOW_TESTNET_WRITE=1；mainnet 永不允许写入",
  );
}
if (!DEDICATED_PRIVATE_KEY) {
  throw new Error(
    "TESTNET_WRITE_GUARD: 请设置专用测试钱包 E2E_TESTNET_WALLET_PRIVATE_KEY，禁止复用日常钱包",
  );
}

/**
 * testnet 真写入口：opt-in、专用钱包与 endpoint 安全闸 + 兜底关引导遮罩。
 * 登录不由 fixture 代办：本地 DEV_AUTO_AUTH 直接就绪；部署环境只剩扫码配对（`phone/phoneStandIn`，ADR-0207）。
 */
export const test = base.extend<{ dismissOverlay: void; testnetWriteSafety: void }>({
  dismissOverlay: [
    async ({ page }, use) => {
      await page.addInitScript(() => {
        localStorage.setItem("tour.kline_settings_guide", '"true"');
      });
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
  testnetWriteSafety: [
    async ({ page }, provide) => {
      const violations: string[] = [];
      await page.addInitScript(() => {
        localStorage.setItem("sigla.network", "testnet");
      });
      await page.route("**/*", async (route) => {
        const request = route.request();
        const violation = testnetWriteNetworkViolation(request.url());
        if (!violation) {
          await route.continue();
          return;
        }
        violations.push(`${request.method()} ${violation}`);
        await route.abort("blockedbyclient");
      });
      page.on("websocket", (websocket) => {
        const violation = testnetWriteNetworkViolation(websocket.url());
        if (violation) violations.push(`WS ${violation}`);
      });

      try {
        await provide();
      } finally {
        baseExpect(violations, violations.join("\n")).toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
