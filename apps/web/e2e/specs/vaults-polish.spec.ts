import { expect, test } from "../fixtures/test";

const VAULT = "0x0047bad0f63ab1ca9621b9c7db59e9b2a4fad96d";
const RANGE_STORAGE_KEY = "sigla.vaults.performance-range.v1";

const portfolio = ["day", "week", "month", "allTime"].map((range) => [
  range,
  {
    accountValueHistory: [
      [1, "100"],
      [2, "101"],
    ],
    pnlHistory: [
      [1, "0"],
      [2, "1"],
    ],
    vlm: "10",
  },
]);

test.use({
  hlMock: {
    info: {
      vaultDetails: {
        name: "E2E Vault",
        vaultAddress: VAULT,
        leader: "0xa0e654565c2b72dd402370359aff35e193d9eef2",
        description: "Deterministic vault polish fixture",
        portfolio,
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

/**
 * 场景：Vault 列表筛空后恢复，选择 All-time 进入详情并刷新。
 * 前置：确定性 stats vault；read identity 对该 vault 无 followerState / 个人历史。
 * 动作：搜索无命中、检查 page-size、选择 All-time、打开详情并刷新、切 Your Performance信息卡。
 * 断言：两节空结构常驻；page-size 精确；共享 range 跨路由/刷新；未存个人卡三个N/A，vault图保持。
 * 安全/清理：只读确定性 mock；不发 /exchange，无外部副作用。
 */
test("Vault 列表空结构、分页选项与详情 range 持久化组成同一浏览器旅程", async ({ page }) => {
  await page.goto("/en-US/vaults");

  const protocolSection = page.getByTestId("protocol-vaults-section");
  const userSection = page.getByTestId("user-vaults-section");
  await expect(protocolSection).toBeVisible();
  await expect(userSection).toBeVisible();
  await expect(protocolSection.getByRole("columnheader")).toHaveCount(7);
  await expect(userSection.getByRole("columnheader")).toHaveCount(7);

  await page.getByTestId("vault-search").fill("no-match");
  await expect(protocolSection.getByTestId("vaults-empty-row")).toBeVisible();
  await expect(userSection.getByTestId("vaults-empty-row")).toBeVisible();

  await page.getByTestId("vault-search").fill("");
  const pageSizeSelect = page.getByTestId("vault-page-size");
  await expect(pageSizeSelect.locator("option")).toHaveText(["5", "10", "25", "50"]);
  await page.getByTestId("vault-page-size").selectOption("5");
  await expect(pageSizeSelect).toHaveValue("5");

  await page.getByTestId("vault-range-trigger").click();
  await expect(page.getByTestId("vault-range-day")).toBeVisible();
  await expect(page.getByTestId("vault-range-week")).toBeVisible();
  await expect(page.getByTestId("vault-range-month")).toBeVisible();
  await expect(page.getByTestId("vault-range-allTime")).toBeVisible();
  await page.getByTestId("vault-range-allTime").click();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), RANGE_STORAGE_KEY))
    .toBe("allTime");

  await page.getByTestId(`vault-row-${VAULT}`).click();
  await expect(page).toHaveURL(new RegExp(`/vaults/${VAULT}$`));
  await expect(page.getByTestId("vault-detail-range-allTime")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.reload();
  await expect(page.getByTestId("vault-detail-range-allTime")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const chart = page.getByRole("region", { name: /PNL\s*·/i });
  await expect(page.getByTestId("vault-detail-chart")).toBeVisible();
  await page.getByRole("heading", { name: "E2E Vault" }).hover();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  const before = await chart.innerText();
  await page.getByRole("tab", { name: "Your Performance", exact: true }).click();
  for (const field of ["alltime-pnl", "unrealized-pnl", "max-drawdown"]) {
    await expect(page.getByTestId(`vault-personal-${field}`)).toContainText("N/A");
  }
  await expect(chart).toHaveText(before, { useInnerText: true });
});
