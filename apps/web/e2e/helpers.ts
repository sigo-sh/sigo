import { expect, type Page } from "@playwright/test";

/**
 * 成功反馈：等 sonner toast 出现。
 *
 * `[data-sonner-toast]` 是第三方库 sonner 的稳定 DOM 契约（app JSX 管不到该节点、无自有
 * testid 可替，best-practice 允许无 user-facing 替代时用属性选择器）。收一处，换库只改这里。
 */
export function expectSuccessToast(page: Page, timeout = 10_000): Promise<void> {
  return expect(page.locator("[data-sonner-toast]").first()).toBeVisible({ timeout });
}

/**
 * 预先确认 HIP-3 Deployer Disclaimer（SIGLA-1233）：dex 前缀市场首访会弹阻断式弹窗，确认状态全局一次、
 * 存浏览器本地。只测行情 / 盘口装配的 spec 用它跳过弹窗；key 与 `@sigla/perps` 的
 * `HIP3_DISCLAIMER_STORAGE_KEY` 同源（e2e 不进 context 包内部，这里抄常量值）。
 */
export const HIP3_DISCLAIMER_STORAGE_KEY = "sigla.perps.hip3-disclaimer-acknowledged.v1";

export async function acknowledgeHip3Disclaimer(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    localStorage.setItem(key, "true");
  }, HIP3_DISCLAIMER_STORAGE_KEY);
}

/**
 * 原地切 locale：与 `LangSwitch.switchTo` 同一机制——只换 URL 语言前缀、站内 replace 导航，不整页重载，
 * 页面组件不卸载。已登录态的语言入口只在 Settings → General（SIGLA-1919），要验「切 locale 时本页
 * 原地重渲」的 spec 用它代替点 UI；入口本身由 `locale-switch.spec` 守。
 */
export async function switchLocaleInPlace(page: Page, locale: string): Promise<void> {
  await page.evaluate((lang) => {
    const segments = window.location.pathname.split("/");
    segments[1] = lang;
    const next = segments.join("/") + window.location.search;
    window.history.replaceState(window.history.state, "", next);
    window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
  }, locale);
}

/**
 * 打开筛选浮层（Radix 菜单 / cmdk 选择框）选一项，等浮层收完再往下走：Radix 菜单在退场动画结束后
 * 才把焦点还给触发器，紧接着打开的下一个 Popover 会把这次还焦当成「焦点移出」而自行关闭
 * （人手速度碰不到这个窗口，Playwright 碰得到）。
 */
export async function chooseFromOverlay(
  page: Page,
  trigger: string,
  option: string,
): Promise<void> {
  await page.getByTestId(trigger).click();
  await page.getByTestId(option).click();
  await expect(page.locator('[role="menu"], [role="listbox"]')).toHaveCount(0);
}
