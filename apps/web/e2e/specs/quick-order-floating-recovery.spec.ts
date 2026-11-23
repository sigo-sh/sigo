import { expect, test } from "../fixtures/test";
import {
  expectBoundingBox,
  readTradeSettings,
  TRADE_SETTINGS_KEY,
  waitFloatingChartMounted,
} from "../quickOrderFloatingWindow";

const SEEDED_SETTINGS = {
  layoutSide: "left",
  orderEntryMode: "dual-submit",
  colorPreference: "colorblind",
  upTone: "warm",
  soundEnabled: false,
  backgroundFillNotificationsEnabled: true,
  confirmBeforeOrder: true,
  skipMarketCloseConfirm: true,
  skipReverseConfirm: true,
  hideBalances: true,
  maxSlippageBps: 321,
  quickOrderEnabled: true,
  quickOrderFloatingEnabled: true,
  quickOrderPlusEnabled: true,
  // 图表容器相对坐标（SIGLA-1039 起）；在 TradingView 顶栏下方、图表内，不触发回夹。
  quickOrderFloatingPosition: { x: 16, y: 72 },
} as const;

/**
 * 场景：关闭 Floating Quick Order 后从一级设置入口恢复。
 * 前置：确定性 HL baseline，Quick Order 浮窗默认开启。
 * 动作：关闭浮窗，通过 TradingView settings 按钮打开一级菜单并重新开启 Floating Window。
 * 断言：浮窗恢复；完整 trade-settings state 除 floatingEnabled 外不变。
 * 安全/清理：仅写当前浏览器 context 的 localStorage，不发真实订单或外部写请求。
 */
test("关闭浮窗后从一级 Floating Window 控制恢复且不改其他设置", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1170 });
  await page.goto("/en-US/trade/ETH");

  await waitFloatingChartMounted(page);
  await page.evaluate(
    ({ key, settings }) => {
      const stored = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...stored, state: settings }));
    },
    { key: TRADE_SETTINGS_KEY, settings: SEEDED_SETTINGS },
  );
  await page.reload();

  const iframe = await waitFloatingChartMounted(page);
  const beforeClose = await readTradeSettings(page);
  await page.getByRole("button", { name: "Close Floating Window" }).click();
  await expect(page.getByTestId("quick-order-floating-window")).toHaveCount(0);
  const afterClose = await readTradeSettings(page);
  expect(afterClose).toEqual({
    ...beforeClose,
    quickOrderFloatingEnabled: false,
  });

  const settingsButton = iframe
    .contentFrame()
    .getByRole("button", { name: "Quick Order settings" });
  const settingsButtonBox = await settingsButton.boundingBox();
  expectBoundingBox(settingsButtonBox);
  await page.mouse.click(
    settingsButtonBox.x + settingsButtonBox.width / 2,
    settingsButtonBox.y + settingsButtonBox.height / 2,
  );
  const floatingToggle = page.getByRole("menuitemcheckbox", { name: "Floating Window" });
  await expect(floatingToggle).toBeVisible();
  await expect(floatingToggle).toHaveAttribute("aria-checked", "false");
  await floatingToggle.click();
  await expect(page.getByTestId("quick-order-floating-window")).toBeVisible();

  const afterRestore = await readTradeSettings(page);
  expect(afterRestore).toEqual(beforeClose);
});
