import BigNumber from "bignumber.js";

import { formatOfficialQuote, formatPercent, safeBN, withThousands } from "@sigla/shared-kernel";
import type { SpotBalance, SpotPnlBlankContext, SpotTokenMetadata } from "@sigla/spot";
import { NO_PNL_BLANKING } from "@sigla/spot/server";

import {
  resolvePortfolioAssetContract,
  SETTLEMENT_TOKEN_INDEX,
} from "../domain/PortfolioAssetContract";
import { sortAccountActivityRows } from "./account-activity/accountActivityOrdering";
import type { PortfolioBalanceActivityRow } from "./PortfolioActivityData";

/**
 * 余额行投影所需的 token 元数据：`tokenId`（官方 Balances「Contract」列，**不是** `evmContract.address`）、
 * `weiDecimals`（数量展示精度）、`fullName`（全称，未发布时缺省）。
 */
export type PortfolioBalanceTokenMeta = Pick<
  SpotTokenMetadata,
  "tokenId" | "weiDecimals" | "fullName"
>;

export interface PortfolioBalancesInput {
  readonly balances: ReadonlyArray<SpotBalance>;
  /** 该余额行的 USDC 估值价（直报价或一跳折算，SIGLA-1249）；无报价时 `null`（估值未知，不臆造价格）。 */
  readonly markPxFor: (balance: SpotBalance) => string | null;
  /** token index → 元数据；meta 未到 / 未收录时 `undefined`。 */
  readonly tokenFor: (token: number) => PortfolioBalanceTokenMeta | undefined;
  /** PNL 留空规则的账户侧输入（SIGLA-1249）；缺省 = 只按 `entryNtl == 0` 留空。 */
  readonly pnlBlank?: SpotPnlBlankContext;
}

export interface PortfolioBalances {
  readonly balances: ReadonlyArray<PortfolioBalanceActivityRow>;
}

/**
 * USDC 估值展示：与 web `BalancesView` 的 USDC Value 列同口径（2 位、向下截断），只多千分位。
 * 方向的出处与待决见 web 该列注释（SIGLA-737：官方样本 `634.53736719 → $634.53` 与 DOWN 相符）。
 */
function formatValueUsdc(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- 与 web Balances USDC Value 列同一待决口径（SIGLA-737），两端必须一致
  return `$${withThousands(value.toFixed(2, BigNumber.ROUND_DOWN))}`;
}

/**
 * 数量：同 web Balances / 官方，按 weiDecimals **向下**截断（四舍五入会把 0.99999 印成 1，读者据此下单
 * 必被拒）；去补零、千分位（同 mobile Trade 现货余额口径）。精度未知时 `null`（不猜位数）。
 */
function formatAmount(
  value: BigNumber,
  meta: PortfolioBalanceTokenMeta | undefined,
): string | null {
  if (meta === undefined) return null;
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 余额是 token 数量（按 weiDecimals 截断），不属 ADR-0132 quote 金额四门
  return withThousands(value.decimalPlaces(meta.weiDecimals, BigNumber.ROUND_DOWN).toFixed());
}

/** web Balances `PnlCell` 的符号口径：非负（含 0）一律 `+`、着涨色。 */
function signOf(pnl: BigNumber): "+" | "-" {
  return pnl.isNegative() ? "-" : "+";
}

/** PNL (ROE %)：PNL 走镜像权威值门；ROE 1 位，同 web Balances `PnlCell`。 */
function formatPnl(pnl: BigNumber, roe: BigNumber): string {
  const percent = withThousands(formatPercent(roe.abs(), 1));
  return `${signOf(pnl)}$${formatOfficialQuote(pnl.abs())} (${signOf(roe)}${percent}%)`;
}

/**
 * Portfolio 余额行投影：数量 / USDC 估值 / PNL (ROE) / 全称 / Contract 身份，按 USDC 估值降序
 * （估不出值的沉底、保持原序——同 web Balances 默认排序的缺值规则）。展示缩写归壳。
 *
 * 无报价的行估值与 PNL 皆为 `null`：按 0 估会印出假的 `$0.00`，再拿 0 减成本更会印出假亏损。
 */
export function projectPortfolioBalances(input: PortfolioBalancesInput): PortfolioBalances {
  const pnlBlank = input.pnlBlank ?? NO_PNL_BLANKING;
  const priced = input.balances.map((balance) => {
    const markPx = balance.token === SETTLEMENT_TOKEN_INDEX ? "1" : input.markPxFor(balance);
    const valueUsdc = markPx === null ? null : balance.total.multipliedBy(safeBN(markPx));
    return { balance, valueUsdc };
  });

  const rows = sortAccountActivityRows(priced, "desc", (row) => row.valueUsdc).map(
    ({ balance, valueUsdc }): PortfolioBalanceActivityRow => {
      const meta = input.tokenFor(balance.token);
      const pnl = valueUsdc === null ? null : balance.pnl(valueUsdc, pnlBlank);
      const roe = valueUsdc === null ? null : balance.roe(valueUsdc, pnlBlank);
      const hasPnl = pnl !== null && roe !== null;
      return {
        id: `${balance.coin}-${String(balance.token)}`,
        coin: balance.displayName,
        tokenIndex: balance.token,
        fullName: meta?.fullName ?? null,
        total: formatAmount(balance.total, meta),
        available: formatAmount(balance.available, meta),
        value: valueUsdc === null ? null : formatValueUsdc(valueUsdc),
        pnl: hasPnl ? formatPnl(pnl, roe) : null,
        pnlTone: hasPnl ? (signOf(pnl) === "+" ? "up" : "down") : "neutral",
        contract: resolvePortfolioAssetContract(
          balance.token,
          (token) => input.tokenFor(token)?.tokenId,
        ),
      };
    },
  );

  return { balances: rows };
}
