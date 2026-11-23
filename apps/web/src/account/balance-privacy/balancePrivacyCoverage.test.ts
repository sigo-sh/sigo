/**
 * Hide Balances 覆盖清单（SIGLA-1036）：辖域内每个金额投影都必须经统一打码入口。
 *
 * 两条机器闸，补组件级开/关用例拦不住的「新面忘接 / 又写一枚本地字形」：
 * 1. 清单里的每个金额投影面都调 `useMaskBalances()`（他人账户数据由 `ForeignAccountScope` 关掉）；
 * 2. web 源码里不再出现本地掩码字面量——字形只有 `@sigla/trade-settings` 的 `BALANCE_MASK` 一个来源。
 *
 * 新加一个展示「我的钱」的面：接 `useMaskBalances` + `maskBalance`，并把文件加进 `MASKED_SURFACES`。
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SRC = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");

/** 辖域内金额投影面 → 它打码的金额列（只作文档，断言看文件）。 */
const MASKED_SURFACES: Readonly<Record<string, string>> = {
  "account/components/account-activity/positions/PositionsView.tsx":
    "Position Value / PNL (ROE %) / Margin / Funding",
  "account/components/account-activity/AccountActivityTables.tsx":
    "Trade History Trade Value / Fee / Closed PNL；Funding History Payment",
  "account/components/account-activity/history/twap/TwapFillsView.tsx":
    "TWAP Fill Trade Value / Fee / Closed PNL",
  "account/components/account-activity/spot/BalancesView.tsx":
    "Total / Available Balance / USDC Value / PNL (ROE %)",
  "account/components/account-activity/panel/outcome-positions/OutcomesView.tsx":
    "Outcome Position Value / PNL (ROE %)",
  "pages/portfolio/activity/PortfolioLedgerTabs.tsx":
    "Interest Paid / Earned；Deposits & Withdrawals Account Value Change / Fee",
  "pages/portfolio/overview/PerformanceCard.tsx":
    "PNL / Volume；Total / Trading / Vault / Earn / Staking Account equity（Max Drawdown 不遮）",
  "pages/portfolio/overview/VolumeCard.tsx": "14D Volume",
  "pages/portfolio/overview/VolumeDialog.tsx":
    "Your Weighted Maker / Taker Volume（Exchange Volume 为公共量不遮）",
  "pages/portfolio/overview/HealthCard.tsx": "Maintenance Margin（Account Leverage 不遮）",
  "pages/portfolio/overview/ChartCard.tsx":
    "Account Value / PNL / Perps PnL headline 与 sub；遮时 pnl 系方向色中性化",
  "pages/portfolio/overview/PortfolioHistoryChart.tsx": "图表 Y 轴刻度与 tooltip 金额",
  "pages/trade/market-data/AccountSummaryView.tsx":
    "账户区 Portfolio Value / Equity / Balance / Unrealized PNL / Margin（经 AccountModeSummaryContent 打码）",
  "pages/trade/order-form/order/OrderAccountLines.tsx": "perps 下单区 Available to Trade",
  "pages/trade/spot/SpotOrderForm.tsx": "spot 下单区 Available to Trade",
  "pages/trade/outcome/OutcomeOrderForm.tsx": "outcome 下单区 Avail.",
  "pages/earn/EarnOverviewStrip.tsx": "Earn 汇总条 Total / Vaults / Staking / Lend",
  "pages/earn/lend/EarnSummary.tsx": "Your Total Supplied / Your Total Borrowed",
  "pages/earn/lend/EarnSupplyTable.tsx": "Your Supplied / Your Interest Earned",
  "pages/earn/lend/EarnBorrowTable.tsx": "Your Borrowed / Your Interest Owed",
  "pages/earn/lend/EarnInterestTab.tsx": "Interest History Paid / Earned",
  "pages/earn/lend/EarnActionHistoryTab.tsx": "Earn Action History Account Value Change",
  "pages/earn/staking/overview/StakingSummaryCards.tsx": "Your Stake",
  "pages/earn/staking/ValidatorTable.tsx": "验证人表 Your Stake 列",
  "pages/earn/staking/RewardHistoryTable.tsx": "Reward History Amount",
  "pages/earn/staking/ActionHistoryTable.tsx": "Action History Amount Change",
  "pages/earn/staking/overview/StakingBalanceRows.tsx":
    "Staking Balance 四行（Available to Transfer / Available to Stake / Total Staked / Pending Transfers）；Unstake 弹窗 Available to Unstake",
  "pages/earn/vaults/detail/VaultDetailContent.tsx":
    "Your Deposits（Vault equity）/ All-time Earned",
  "pages/earn/vaults/detail/VaultInformationPanel.tsx":
    "Your Performance 面 Unrealized PNL / All-time PNL",
  "pages/earn/vaults/detail/VaultTransferDialog.tsx": "Deposit/Withdraw 弹窗 MAX 旁 Available",
  "pages/earn/vaults/browse/CreateVaultDialog.tsx": "Available balance in account",
  "pages/earn/lend/dialogs/SupplyDialog.tsx": "币种下拉估值 / MAX 旁可用额",
  "pages/earn/lend/dialogs/BorrowDialog.tsx": "MAX 旁 Max Borrow",
  "pages/earn/lend/dialogs/WithdrawDialog.tsx": "Total Supplied / Available to Withdraw",
  "pages/funding/withdraw/WithdrawForm.tsx": "金额井 Available",
  "pages/funding/withdraw/HyperEvmWithdrawForm.tsx": "金额井 Available",
  "pages/funding/withdraw/UnitWithdrawForm.tsx": "金额井 Available",
  "pages/funding/internal-transfer/InternalTransferForm.tsx":
    "Perps/Spot 余额卡 + 金额井 Available + 划转后余额",
  "account/components/lending/PortfolioMarginRepayDialog.tsx":
    "Available Balance / Asset to Sell 下拉估值",
};

const read = (relative: string): string => readFileSync(path.join(SRC, relative), "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(SRC, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(relative);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [relative] : [];
  });
}

describe("Hide Balances 覆盖清单", () => {
  it.each(Object.keys(MASKED_SURFACES))("%s 经 useMaskBalances 打码", (file) => {
    expect(read(file)).toMatch(/\buseMaskBalances\(\)/);
  });

  it("web 源码无本地掩码字面量（字形唯一来源 = @sigla/trade-settings BALANCE_MASK）", () => {
    const offenders = sourceFiles(".").filter((file) =>
      /"\*{3,}"|"•{3,}"|\bMONEY_MASK\b/.test(read(file)),
    );
    expect(offenders).toEqual([]);
  });
});
