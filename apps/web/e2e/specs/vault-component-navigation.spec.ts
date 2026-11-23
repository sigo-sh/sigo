import type { Route } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：Parent About → Component 详情 → Parent 的双向 locale 导航（SIGLA-1302 / SIGLA-1303）。
 * 前置：公开地址的合成 vaultDetails；discovery 刻意缺 child、TVL 与详情不同。
 * 动作：从完整地址链接进 child，再沿真实 parent 链接返回，最后直访 normal。
 * 断言：7个地址/locale href、child TVL 取详情账户价值、APR 为-、无类型标签；正常页无关系段。
 * 安全/清理：沿既有 DEV identity 与密闭网络，仅只读 fixture，不出网、不发 exchange。
 */
const PARENT = "0xa15099a30bbf2e68942d6f4c43d70d04faeab0a0";
const COMPONENTS = [
  "0x4fbe634d3328b1d56f105b887ed25dcb2c71b88d",
  "0x66e7f9953e1325f60aaccccf5a20ceb0a7da760d",
  "0x6a8750a4cccffdb394a7bbe9d4d0dcef23fb1417",
  "0x768484f7e2ebb675c57838366c02ae99ba2a9b08",
  "0xc64cc00b46101bd40aa1c3121195e85c0b0918d8",
  "0xcbf4dfba8cdf9558e81553b08f0d7c910b8c4e90",
  "0xd0761c281945ec084d324415bb0606be2c8df382",
] as const;
const NORMAL = "0xdb829b591f4a12b38425a69d1d05b41d84d77f5d";
/** 整页直访的首屏预算：vite dev 整页重载实测 10～25s+（同 order-panel-preferences-persistence）。 */
const PAGE_LOAD_BUDGET = 45_000;

function detail(
  address: string,
  name: string,
  value: string,
  relationship: {
    readonly type: string;
    readonly data?: { readonly childAddresses: readonly string[] };
  },
) {
  return {
    name,
    vaultAddress: address,
    leader: PARENT,
    description: "Deterministic component navigation fixture",
    portfolio: [
      ["allTime", { accountValueHistory: [[1, value]], pnlHistory: [[1, "0"]], vlm: "0" }],
    ],
    apr: 0.10240774,
    followerState: null,
    leaderFraction: 0,
    leaderCommission: 0,
    followers: [],
    maxDistributable: 0,
    maxWithdrawable: 0,
    isClosed: false,
    relationship,
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
  };
}

const DETAILS: Readonly<Record<string, ReturnType<typeof detail>>> = {
  [PARENT]: detail(PARENT, "HLP", "116000000", {
    type: "parent",
    data: { childAddresses: COMPONENTS },
  }),
  [COMPONENTS[0]]: detail(COMPONENTS[0], "HLP Liquidator 2", "2000000", { type: "child" }),
  [NORMAL]: detail(NORMAL, "High Voltage", "10001.17", { type: "normal" }),
};

async function routeVaultDetails(route: Route): Promise<void> {
  const body = route.request().postDataJSON() as {
    readonly type?: string;
    readonly vaultAddress?: string;
  };
  if (body.type !== "vaultDetails") {
    await route.fallback();
    return;
  }
  await route.fulfill({ json: DETAILS[body.vaultAddress ?? ""] ?? null });
}

test("两种locale的Parent与Component真实路由双向跳转，normal不出现关系段", async ({ page }) => {
  // 两个 locale × 三次整页导航，单次整页重载在 vite dev 下可达 25s+。
  test.setTimeout(180_000);
  await page.route(/hyperliquid(-testnet)?\.xyz\/info$/, routeVaultDetails);
  await page.route(/stats-data\.hyperliquid\.xyz\/(Mainnet|Testnet)\/vaults/, async (route) => {
    await route.fulfill({ json: [] });
  });

  for (const locale of ["en-US", "zh-CN"]) {
    await page.goto(`/${locale}/vaults/${PARENT}`);
    await expect(page.getByRole("heading", { name: "HLP", exact: true })).toBeVisible({
      timeout: PAGE_LOAD_BUDGET,
    });
    const components = page.getByRole("tabpanel").getByRole("link");
    await expect(components).toHaveCount(7);
    for (const address of COMPONENTS)
      await expect(components.filter({ hasText: address })).toHaveAttribute(
        "href",
        `/${locale}/vaults/${address}`,
      );
    await expect(
      page.getByTestId("vault-detail-month-return").locator('[data-slot="badge"]'),
    ).toHaveCount(1);

    await page.getByRole("link", { name: COMPONENTS[0], exact: true }).click();
    await expect(page).toHaveURL(`/${locale}/vaults/${COMPONENTS[0]}`);
    await expect(
      page.getByRole("heading", { name: "HLP Liquidator 2", exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("vault-detail-tvl")).toContainText("$2,000,000");
    await expect(page.getByTestId("vault-detail-month-return").locator("dd").first()).toHaveText(
      "-",
    );
    await expect(page.getByTestId("vault-type-badge")).toHaveCount(0);
    await expect(page.getByRole("tabpanel").getByRole("link")).toHaveCount(0);
    const parent = page.getByTestId("vault-detail-parent");
    await expect(parent).toHaveAttribute("href", `/${locale}/vaults/${PARENT}`);
    await parent.click();
    await expect(page).toHaveURL(`/${locale}/vaults/${PARENT}`);
    await expect(page.getByRole("heading", { name: "HLP", exact: true })).toBeVisible();
    await expect(components).toHaveCount(7);

    await page.goto(`/${locale}/vaults/${NORMAL}`);
    await expect(page.getByRole("heading", { name: "High Voltage", exact: true })).toBeVisible({
      timeout: PAGE_LOAD_BUDGET,
    });
    await expect(page.getByTestId("vault-detail-tvl")).toContainText("$10,001");
    await expect(page.getByRole("tabpanel").getByRole("link")).toHaveCount(0);
    await expect(page.getByTestId("vault-detail-parent")).toHaveCount(0);
    await expect(page.getByTestId("vault-type-badge")).toHaveCount(1);
    await expect(
      page.getByTestId("vault-detail-month-return").locator('[data-slot="badge"]'),
    ).toHaveCount(1);
  }
});
