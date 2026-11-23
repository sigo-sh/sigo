/**
 * usePortfolioMarginRepay —— Portfolio Margin「卖出另一现货资产还款」弹窗的 headless controller（SIGLA-1003）。
 *
 * 一处装配：PM 借款（Spot 余额行 `borrowed`）× 直接现货盘推导的 Asset to Sell 候选、滑块 / 手输数量、
 * Available Balance（官方 `Q8`）、Estimated Amount to Sell / Fee，以及**一个**成品写动作（ADR-0108）。
 * `action.run()` 落地 `SpotPortfolioMarginRepayReceipt`（ADR-0311：与 Stablecoin Swap 同一 code 集与分类器，
 * 壳只按 code 出文案、按 `writeReceiptDisposition` 关 / 留窗）。
 *
 * - 官方契约见 `domain/calculators/portfolioMarginRepay.ts` 文件头与 spike FINDINGS。
 * - 提交走现有 spot 写仓储：`FrontendMarket` IOC + builder，保护限价 = mid 经用户 Max Slippage 调整
 *   （与现货市价单同一 `resolveSpotMarketPrice`）。结果按 `totalSz` 判部分成交；编排与分类在 application
 *   `submitStablecoinSwapForReceipt`（经 account `runTrackedWrite`）。
 * - toast-free：反馈文案归壳。回执 `unknown`（可能已成交）后锁成 `awaitingConfirmation`（ADR-0204
 *   `verify` = 留面锁提交），锁随 controller 生命周期（关窗重开即解）。
 * - 写后回读：请求发出过（非 `notSent`）就在后台刷权威余额与借款，不拖住反馈（SIGLA-1231 同口径）。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { useTradingSigner, useTradingWriteIntent, type TradingWriteAction } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";
import { useCurrentNetwork } from "@sigla/runtime-registry";
import { formatInputQuote, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { resolveSpotMarketPrice } from "../../application/order/SpotOrderAssessment";
import { spotWritePending } from "../../application/order/spotWritePending";
import {
  submitStablecoinSwapForReceipt,
  type SpotPortfolioMarginRepayReceipt,
  type StablecoinSwapCommand,
} from "../../application/swap/stablecoinSwapReceipt";
import {
  PORTFOLIO_MARGIN_REPAY_AMOUNT_DECIMALS,
  PORTFOLIO_MARGIN_REPAY_MIN_QUOTE_VALUE,
  quotePortfolioMarginRepay,
  type PortfolioMarginRepayBlocker,
  type PortfolioMarginRepayQuote,
} from "../../domain/calculators/portfolioMarginRepay";
import { spotWritePendingKey } from "../../domain/order/spotWritePendingKey";
import { useRefreshSpotAccount } from "../hooks/balance/useSpotAccountActions";
import { useSpotBalanceList } from "../hooks/balance/useSpotBalanceList";
import { useSpotLendingSupplies } from "../hooks/balance/useSpotLendingSupplies";
import { useSpotMarkets } from "../hooks/market-data/useSpotMarkets";
import { useSpotMid } from "../hooks/market-data/useSpotMid";
import { useSpotUsdcValuation } from "../hooks/market-data/useSpotUsdcValuation";
import { useSpotExchangeRepo } from "../hooks/order/useSpotExchangeRepo";
import { useSpotRuntime } from "../providers/spotRuntimeSlot";

/** 写动作的挡回原因：报价挡回 + 上一笔结果不明（可能已成交，锁提交只给核实）。 */
export type PortfolioMarginRepayActionBlocker =
  PortfolioMarginRepayBlocker | "awaitingConfirmation";

export interface UsePortfolioMarginRepayInput {
  /** 交易账户（master）地址；余额与写后回读都按它。 */
  readonly address: Address | undefined;
  /** 打开弹窗时的债务 token（Trade 页行 / Earn 页行或页头默认）。 */
  readonly initialDebtToken: number | undefined;
  /** HL 现货 taker 费率（`userFees.spotTakerRate`，已含 referral 折扣）；未到时 undefined。 */
  readonly takerFeeRate: string | undefined;
  /** 用户 Max Slippage（bps）：保护限价与 100% 缓冲共用。 */
  readonly maxSlippageBps: number;
  readonly demand: MarketDataDemand;
  /** 写后回读借贷读模型（lending context 归壳注入；spot 余额本 hook 自己刷）。 */
  readonly refreshLending: () => Promise<void>;
}

export interface PortfolioMarginRepayController extends PortfolioMarginRepayQuote {
  readonly selectDebt: (token: number) => void;
  readonly selectSell: (token: number) => void;
  readonly setPercent: (percent: number) => void;
  /** 数量框显示值：手输原样；滑块模式为还款额（2 位）。 */
  readonly amountInput: string;
  readonly setAmountInput: (value: string) => void;
  /** 数量框的小数位上限（还款额恒 2 位，同官方）。 */
  readonly amountDecimals: number;
  /** 最小下单价值（quote 计，`belowMinimum` 文案用）。 */
  readonly minQuoteValue: BigNumber;
  readonly action: TradingWriteAction<
    SpotPortfolioMarginRepayReceipt,
    PortfolioMarginRepayActionBlocker
  >;
  /**
   * 最近一次提交的回执（改输入即清；`unknown` 锁住期间保留，作核实提示）。params 带冻结的
   * `debtLabel` / `sellLabel` / `marketDisplayName`（「Manually swap here」链接用）。
   */
  readonly lastReceipt: SpotPortfolioMarginRepayReceipt | undefined;
}

type AmountState =
  | { readonly kind: "percent"; readonly percent: number }
  | { readonly kind: "exact"; readonly input: string };

export function usePortfolioMarginRepay(
  input: UsePortfolioMarginRepayInput,
): PortfolioMarginRepayController {
  const { address, demand } = input;
  const { markets } = useSpotMarkets(demand);
  const { balances } = useSpotBalanceList(address, demand);
  const supplies = useSpotLendingSupplies();
  const valuation = useSpotUsdcValuation(demand);
  const intent = useTradingWriteIntent();
  const signer = useTradingSigner();
  const network = useCurrentNetwork();
  const repo = useSpotExchangeRepo(signer);
  const { isOnline } = useSpotRuntime();
  const refreshBalances = useRefreshSpotAccount(address);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);

  const [debtChoice, setDebtChoice] = useState(input.initialDebtToken);
  const [sellChoice, setSellChoice] = useState<number | undefined>(undefined);
  const [amount, setAmount] = useState<AmountState>({ kind: "percent", percent: 0 });

  const oracleByToken = new Map(supplies?.map((supply) => [supply.token, supply.oraclePx]));
  // mid 依赖候选盘：先按「无价」解一次拿 route，再取该盘 mid 出完整报价（纯函数，两次调用无副作用）。
  const quoteInput = {
    markets,
    balances,
    oraclePxFor: (token: number) => oracleByToken.get(token),
    usdcMarkFor: (token: number) => valuation.markFor(token),
    debtToken: debtChoice,
    sellToken: sellChoice,
    amount,
    takerFeeRate: input.takerFeeRate,
    maxSlippageBps: input.maxSlippageBps,
  };
  const draft = quotePortfolioMarginRepay({ ...quoteInput, mid: null });
  const mid = useSpotMid(draft.sell?.route.market ?? null);
  const quote = quotePortfolioMarginRepay({ ...quoteInput, mid });

  const mutation = useMutation<SpotPortfolioMarginRepayReceipt, Error, StablecoinSwapCommand>({
    mutationFn: (command) =>
      submitStablecoinSwapForReceipt({ command, isOnline, submission: repo }),
    onSuccess: (receipt) => {
      if (receipt.status === "unknown") setAwaitingConfirmation(true);
      if (receipt.finality === "filled") setAmount({ kind: "percent", percent: 0 });
      if (receipt.status === "notSent") return;
      // 写后回读：成交与否都刷权威余额与借款（部分成交 / 不明都要让用户看见真实状态）。
      Promise.all([refreshBalances(), input.refreshLending()]).catch((error: unknown) => {
        console.warn("[spot] portfolio margin repay refresh failed:", error);
      });
    },
  });

  const pending = spotWritePending(
    spotWritePendingKey(network, signer?.accountAddress, "portfolioMarginRepay"),
  );
  const order = quote.order;
  const debt = quote.debt;
  const sell = quote.sell;
  const action = createTradingWriteAction<
    SpotPortfolioMarginRepayReceipt,
    PortfolioMarginRepayActionBlocker
  >({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict:
      // 结果不明的写压过报价裁决：可能已成交，再发就是同一笔还款卖第二遍。
      awaitingConfirmation
        ? { canRun: false, reason: "awaitingConfirmation" }
        : order === undefined || debt === undefined || sell === undefined || mid === null
          ? {
              canRun: false,
              reason: quote.blocker ?? "priceUnavailable",
              unavailable: quote.blocker === "noDebt" || quote.blocker === "noSellAsset",
            }
          : {
              canRun: true,
              run: () =>
                mutation.mutateAsync({
                  order: {
                    ...order,
                    price: resolveSpotMarketPrice(
                      order.market,
                      mid,
                      order.side,
                      input.maxSlippageBps,
                    ),
                  },
                  labels: {
                    sellLabel: sell.label,
                    buyLabel: debt.label,
                    debtLabel: debt.label,
                    marketDisplayName: order.market.displayName,
                  },
                }),
            },
    pending,
    isPending: mutation.isPending || pending.isPending,
  });

  // 锁住期间保留回执：它就是「先核实余额」的提示。
  const clearResult = (): void => {
    if (!mutation.isPending && !awaitingConfirmation) mutation.reset();
  };

  return {
    ...quote,
    selectDebt: (token) => {
      setDebtChoice(token);
      setSellChoice(undefined);
      setAmount({ kind: "percent", percent: 0 });
      clearResult();
    },
    selectSell: (token) => {
      setSellChoice(token);
      clearResult();
    },
    setPercent: (percent) => {
      setAmount({ kind: "percent", percent });
      clearResult();
    },
    amountInput:
      amount.kind === "exact"
        ? amount.input
        : quote.repayAmount.isGreaterThan(0)
          ? formatInputQuote(quote.repayAmount)
          : "",
    setAmountInput: (value) => {
      setAmount({ kind: "exact", input: value });
      clearResult();
    },
    amountDecimals: PORTFOLIO_MARGIN_REPAY_AMOUNT_DECIMALS,
    minQuoteValue: PORTFOLIO_MARGIN_REPAY_MIN_QUOTE_VALUE,
    action,
    lastReceipt: mutation.data,
  };
}
