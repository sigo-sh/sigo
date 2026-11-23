import { expect, test } from "../fixtures/test";

/**
 * i18n 切换 smoke（确定性层）。
 * 「点语言切换 → 懒加载目标 catalog → 路由重渲成目标语言」是纯浏览器故障面（路由 + 懒加载
 * catalog），任何低层抓不到——静态闸（CJK lint / CI gates 的 i18n 探针）只验 catalog 文件存在，
 * 验不了运行时切换后的渲染。i18n 是本仓最活跃 bug 源（ADR-0057/0059）。
 *
 * 断言「切换后页面出现 CJK 文案」即证 catalog 懒加载 + 重渲生效——若 catalog 加载失败，Lingui
 * 回退英文源（无 CJK）→ 断言失败，正是要抓的回归。（不做「无 hash 泄漏」负向断言：正文里价格/
 * oid 等纯数字对 `[0-9a-f]` 天然假阳性，不可靠；正向 CJL 断言已覆盖核心信号。）
 */
const CJK = /[一-鿿]/;

test("切换语言 en-US → zh-CN：URL 切换 + 目标语言渲染", async ({ page }) => {
  // 已登录态的语言入口在 Settings → General（SIGLA-1919；侧栏只在未登录卡里留一个）。
  await page.goto("/en-US/settings/general");

  // 打开语言菜单 → 选简体中文
  await page.getByTestId("lang-switch").click();
  await page.getByTestId("lang-option-zh-CN").click();

  // 1) URL 前缀切到 zh-CN
  await expect(page).toHaveURL(/\/zh-CN\/settings\/general/);

  // 2) 目标语言真渲染出来：页面出现 CJK 文案（catalog 懒加载 + 重渲生效）
  const hasCjk = () => page.evaluate(() => document.body.innerText).then((text) => CJK.test(text));
  await expect.poll(hasCjk, { timeout: 10_000 }).toBe(true);

  // 3) 切到交易页仍是目标语言（locale 前缀跟着站内导航走）
  await page.getByTestId("nav-trade").click();
  await expect(page).toHaveURL(/\/zh-CN\/trade\//);
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await expect.poll(hasCjk, { timeout: 10_000 }).toBe(true);
});
