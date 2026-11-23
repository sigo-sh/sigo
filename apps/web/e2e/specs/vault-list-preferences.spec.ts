import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/test";

/**
 * 场景：列表筛选/排序跨详情返回与刷新持久，原始正权益恒前，Leader 文案同源（SIGLA-1298）。
 * 前置：闭网 TradingReady，四条 stats 行，主行 dust 权益为正但显示 $0.00。
 * 断言：正权益组不随 APR 升序后退；Leading 重勾顺序固定；本人 You、其他 ASCII ...；
 *       排序/筛选跨路由/刷新恢复，搜索与 page-size 不持久。
 * 安全：沿既有网络边界覆盖 stats 和 info，只读 UI，不发真实 exchange、不注入自然身份。
 */
const VAULT = "0x0047bad0f63ab1ca9621b9c7db59e9b2a4fad96d";
const MINE = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";
const CLOSED = "0x4444444444444444444444444444444444444444";
const masterAddress = privateKeyToAccount(E2E_DEV_PK).address;
const leader = "0xa0e654565c2b72dd402370359aff35e193d9eef2";
const stats = [
  { name: "E2E Vault", vaultAddress: VAULT, leader, tvl: "10", apr: 0.42, isClosed: false },
  { name: "Mine", vaultAddress: MINE, leader: masterAddress, tvl: "5", apr: 0.1, isClosed: false },
  { name: "Other", vaultAddress: OTHER, leader, tvl: "1000", apr: 0.02, isClosed: false },
  { name: "Closed", vaultAddress: CLOSED, leader, tvl: "1", apr: 0, isClosed: true },
].map(({ apr, ...summary }) => ({
  apr,
  pnls: [["month", ["0", "1"]]],
  summary: { ...summary, relationship: { type: "normal" }, createTimeMillis: 1736326711359 },
}));

test.use({
  hlMock: {
    info: {
      userVaultEquities: [{ vaultAddress: VAULT, equity: "0.0000001", lockedUntilTimestamp: 0 }],
      vaultDetails: {
        name: "E2E Vault",
        vaultAddress: VAULT,
        leader,
        description: "Deterministic vault preference fixture",
        portfolio: [],
        apr: 0.42,
        followerState: null,
        leaderFraction: 0.1,
        leaderCommission: 0.1,
        followers: [],
        maxDistributable: 0,
        maxWithdrawable: 0,
        isClosed: false,
        relationship: { type: "normal" },
        allowDeposits: true,
        alwaysCloseOnWithdraw: false,
      },
    },
  },
});

test("Vault 列表正权益排序、固定筛选摘要与偏好组成跨路由持久化旅程", async ({ page }) => {
  await page.route(/stats-data\.hyperliquid\.xyz\/(Mainnet|Testnet)\/vaults/, async (route) => {
    await route.fulfill({ json: stats });
  });
  await page.goto("/en-US/vaults");
  const users = page.getByTestId("user-vaults-section");
  const rows = users.locator('[data-testid^="vault-row-"]');
  await expect(rows.first()).toHaveAttribute("data-testid", `vault-row-${VAULT}`);
  await expect(page.getByTestId(`vault-row-${VAULT}`)).toContainText("$0.00");
  await expect(page.getByTestId(`vault-row-${VAULT}`)).toContainText("0xa0e6...eef2");
  await expect(page.getByTestId(`vault-row-${MINE}`)).toContainText("You");

  const aprHeader = users.getByRole("columnheader").nth(2);
  await aprHeader.getByRole("button").click();
  await expect(aprHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toHaveAttribute("data-testid", `vault-row-${VAULT}`);

  const filter = page.getByTestId("vault-filter-trigger");
  await filter.click();
  await page.getByRole("menuitemcheckbox").nth(0).click();
  await expect(filter).toHaveText("Deposited, Others");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await filter.click();
  await page.getByRole("menuitemcheckbox").nth(0).click();
  await expect(filter).toHaveText("Leading, Deposited, Others");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await filter.click();
  await page.getByRole("menuitemcheckbox").nth(3).click();
  await expect(filter).toHaveText("Leading, Deposited, Others, Closed");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByTestId(`vault-row-${CLOSED}`)).toBeVisible();

  await page.getByTestId("vault-page-size").selectOption("5");
  await page.getByTestId("vault-search").fill("E2E Vault");
  await page.getByTestId(`vault-row-${VAULT}`).click();
  await expect(page).toHaveURL(new RegExp(`/vaults/${VAULT}$`));
  await expect(page.getByRole("heading", { name: "E2E Vault", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/earn\?tab=vaults$/);
  await expect(filter).toHaveText("Leading, Deposited, Others, Closed");
  await expect(aprHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(page.getByTestId("vault-search")).toHaveValue("");
  await expect(page.getByTestId("vault-page-size")).toHaveValue("10");

  await page.reload();
  await expect(filter).toHaveText("Leading, Deposited, Others, Closed");
  await expect(aprHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toHaveAttribute("data-testid", `vault-row-${VAULT}`);
  await expect(rows).toHaveCount(4);
  expect(await page.evaluate(() => localStorage.getItem("sigla.vaults.sort.v1"))).toBe(
    '{"key":"apr","direction":"asc"}',
  );
  expect(await page.evaluate(() => localStorage.getItem("sigla.vaults.filters.v1"))).toBe(
    '["leading","deposited","others","closed"]',
  );
});
