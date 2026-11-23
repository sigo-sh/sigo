import { chromium, type FullConfig } from "@playwright/test";

import { installAssetBrandingMock } from "../mocks/assetBrandingMock";
import { installHlMock } from "../mocks/hlMock";
import { installNetworkGuard } from "../mocks/networkGuard";

/** 公开用户旅程保留真实访客前提，预热不依赖已退役的钱包 runner。 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) throw new Error("公开用户预热缺少 baseURL");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const networkGuard = await installNetworkGuard(page, { appUrl: baseURL });
    await installAssetBrandingMock(page);
    const hlMock = await installHlMock(page);
    await page.goto(`${baseURL}/en-US/users`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page
      .getByTestId("account-popover-connect")
      .waitFor({ state: "visible", timeout: 90_000 });
    hlMock.assertNoMissing();
    networkGuard.assertNoEscapes();
  } finally {
    await browser.close();
  }
}
