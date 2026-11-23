import { expect, test } from "../fixtures/test";

/**
 * 场景：真实地址直达 Vault 详情页。
 * 前置：HL mock 为该地址返回确定性 vaultDetails。
 * 动作：打开独立详情路由并切三个信息tab。
 * 断言：四头卡与About默认、Vault/Your字段及tooltip；信息tab不改变vault图（SIGLA-1301）；
 *       中性阶梯线、左轴、悬浮读数/点、指标与时间窗接线（SIGLA-1300）。
 * 安全/清理：只读确定性 mock；不发 /exchange，无外部副作用。
 */
const VAULT_ADDRESS = "0x0047bad0f63ab1ca9621b9c7db59e9b2a4fad96d";

test.use({
  hlMock: {
    info: {
      vaultDetails: {
        name: "E2E Vault",
        vaultAddress: VAULT_ADDRESS,
        leader: "0xa0e654565c2b72dd402370359aff35e193d9eef2",
        description: "Deterministic vault detail fixture",
        portfolio: [
          [
            "allTime",
            {
              accountValueHistory: [
                // 大额窄跨度同时守住实际 Recharts 轴回调，不能从几何 number 还原金额。
                [1, "9007199254740993"],
                [2, "9007199254740995"],
              ],
              pnlHistory: [
                [1, "0"],
                [2, "1"],
              ],
              vlm: "10",
            },
          ],
        ],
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

test("Vault 详情页装配渲染不白屏", async ({ page }) => {
  await page.goto(`/en-US/vaults/${VAULT_ADDRESS}`);

  await expect(page.getByTestId("vault-detail")).toBeVisible();
  await expect(page.getByRole("heading", { name: "E2E Vault" })).toBeVisible();
  expect(await page.evaluate(() => document.body.innerText.length)).toBeGreaterThan(200);
  for (const card of ["tvl", "month-return", "your-deposits", "alltime-earned"]) {
    await expect(page.getByTestId(`vault-detail-${card}`)).toBeVisible();
  }
  await expect(page.getByRole("tab", { name: "About", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("button", { name: "Copy leader address" })).toContainText(
    "0xa0e654565c2b72dd402370359aff35e193d9eef2",
  );
  const chart = page.getByRole("region", { name: /PNL\s*·/i });
  const graph = page.getByTestId("vault-detail-chart");
  await expect(graph).toBeVisible();
  await page.getByRole("heading", { name: "E2E Vault" }).hover();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  const chartBefore = await chart.innerText();
  await page.getByRole("tab", { name: "Vault Performance", exact: true }).click();
  await expect(page.getByTestId("vault-max-drawdown")).toBeVisible();
  await page.getByRole("button", { name: "Profit Share", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "Share of profits paid to the vault leader.",
  );
  await expect(chart).toHaveText(chartBefore, { useInnerText: true });
  await page.getByRole("tab", { name: "Your Performance", exact: true }).click();
  for (const field of ["alltime-pnl", "unrealized-pnl", "max-drawdown"]) {
    await expect(page.getByTestId(`vault-personal-${field}`)).toContainText("N/A");
  }
  await expect(chart).toHaveText(chartBefore, { useInnerText: true });
  const line = graph.locator(".recharts-line-curve");
  await expect(line).toHaveAttribute("stroke", "var(--foreground)");
  await expect(line).toHaveAttribute("stroke-width", "2");
  const path = await line.getAttribute("d");
  expect(path).toMatch(/^M[-\d.,]+(?:L[-\d.,]+){3}$/);
  const [start, beforeStep, afterStep, end] = (path ?? "")
    .slice(1)
    .split("L")
    .map((point) => point.split(","));
  expect(start?.[1]).toBe(beforeStep?.[1]);
  expect(beforeStep?.[0]).toBe(afterStep?.[0]);
  expect(afterStep?.[1]).toBe(end?.[1]);
  expect(beforeStep?.[1]).not.toBe(afterStep?.[1]);
  await expect(graph.locator(".recharts-area")).toHaveCount(0);
  await expect(graph.locator("circle")).toHaveCount(0);
  const yAxisTicks = graph.locator(
    ".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value",
  );
  await expect(yAxisTicks).toHaveText(["0", "1", "2", "3"]);
  expect(
    await yAxisTicks.evaluateAll((ticks) =>
      ticks.every((tick) => {
        const label = tick.getBoundingClientRect();
        const chart = tick.closest("svg")?.getBoundingClientRect();
        return Boolean(chart && label.top >= chart.top && label.bottom <= chart.bottom);
      }),
    ),
  ).toBe(true);
  await graph.hover({ position: { x: 200, y: 100 } });
  await expect(page.getByRole("tooltip")).toHaveText(/1970 Jan 1: \$[01]$/);
  await expect(graph.locator(".recharts-active-dot circle")).toBeVisible();
  await page.getByRole("heading", { name: "E2E Vault" }).hover();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.getByRole("button", { name: "Account Value", exact: true }).click();
  await expect(page.getByRole("region", { name: /Account Value\s*·\s*All-time/i })).toBeVisible();
  await expect(line).toHaveAttribute("stroke", "var(--foreground)");
  await expect(yAxisTicks).toHaveText([
    "9,007,199,254,740,993",
    "9,007,199,254,740,994",
    "9,007,199,254,740,995",
    "9,007,199,254,740,996",
  ]);
  const valuePath = await line.getAttribute("d");
  const valueEndpoints = (valuePath ?? "").slice(1).split("L");
  expect(valueEndpoints[0]?.split(",")[1]).not.toBe(valueEndpoints.at(-1)?.split(",")[1]);
  await graph.hover({ position: { x: 200, y: 100 } });
  await expect(page.getByRole("tooltip")).toHaveText(/1970 Jan 1: \$9,007,199,254,740,99[35]$/);
});
