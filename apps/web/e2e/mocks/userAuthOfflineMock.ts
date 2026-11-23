import type { Page } from "@playwright/test";

/**
 * DEV_AUTO_AUTH 的 users 会话 SIWE（SIGLA-1840）：确定性层没有 users server，按「本地 server 没起」拒连，
 * 壳退回 users 未登录（与扫码前同态）。要登录态的 spec 自装 users mock（如 `profileUserMock`），后注册即覆盖本条。
 */
export async function installUserAuthOfflineMock(page: Page): Promise<void> {
  await page.route("**/api/user/v1/auth/challenges", async (route) => {
    await route.abort("connectionrefused");
  });
  // 交易对选择器的「推荐交易员」区块（公开读，不要会话）：确定性层不验它，回空表让区块按无推荐收起，
  // 别让请求落到密闭网兜底算出逃。要验推荐内容的 spec 自装 route，后注册即覆盖本条。
  await page.route("**/api/user/v1/traders/recommended", async (route) => {
    await route.fulfill({ json: { items: [] } });
  });
}
