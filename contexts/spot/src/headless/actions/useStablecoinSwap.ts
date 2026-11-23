/**
 * useStablecoinSwap —— Stablecoin Swap 弹窗的 headless controller（SIGLA-1013）。
 *
 * 一处装配：白名单 × spotMeta 推导的 Sell / Buy 候选、数量输入 + MAX、参考价、到手 / 手续费估算，
 * 以及**一个**成品写动作（ADR-0108）。`action.run()` 落地 `SpotStablecoinSwapReceipt`（ADR-0311：内核提交并
 * 分类，壳只按 code 出文案、按 `writeReceiptDisposition` 关 / 留窗）。
 *
 * - 候选白名单 = `NetworkConfig.getStablecoinSwapTokenIndices()`（SIGLA-1010 D1）；显示名走 Spot Token Display Name。
 * - 参考价 = 该盘 `midPx ?? markPx`（官方 `fastAssetCtxs.midPx ?? markPx`）。
 * - 可用额 = Sell 币 `SpotBalance.spotAvailable`（官方 MAX 口径）；v1 不做 Manual 账户卖 USDC 时
 *   自动 perps→spot 划转（D6，Manual 用户走顶栏 Perps ⇄ Spot）。
 * - 提交走现有 spot 写仓储：`FrontendMarket` IOC + builder（D2 / D4）；结果按 `totalSz` 判部分成交。
 *   编排与分类在 application `submitStablecoinSwapForReceipt`（经 account `runTrackedWrite`）。
 * - toast-free：反馈文案归壳。回执 `unknown`（可能已成交）后本 controller 锁成 `awaitingConfirmation`：
 *   同一笔不能再发第二遍（ADR-0204 `verify` = 留面锁提交），锁随 controller 生命周期（关窗重开即解）。
 * - 写后回读：请求发出过（非 `notSent`）就在后台刷一次权威余额，不拖住反馈（SIGLA-1231 同口径）。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import BigNumber from "bignumber.js";

import { useTradingSigner, useTradingWriteIntent, type TradingWriteAction } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { spotWritePending } from "../../application/order/spotWritePending";
import {
  submitStablecoinSwapForReceipt,
  type SpotStablecoinSwapReceipt,
  type StablecoinSwapCommand,
} from "../../application/swap/stablecoinSwapReceipt";
import {
  quoteStablecoinSwap,
  STABLECOIN_SWAP_MIN_QUOTE_VALUE,
  stablecoinSwapMaxAmount,
  stablecoinSwapRoutesFor,
  type StablecoinSwapBlocker,
  type StablecoinSwapQuote,
  type StablecoinSwapTokenOption,
} from "../../domain/calculators/stablecoinSwap";
import { spotWritePendingKey } from "../../domain/order/spotWritePendingKey";
import { useRefreshSpotAccount } from "../hooks/balance/useSpotAccountActions";
import { useSpotBalanceList } from "../hooks/balance/useSpotBalanceList";
import { useSpotAssetCtx } from "../hooks/market-data/useSpotAssetCtx";
import { useSpotMarkets } from "../hooks/market-data/useSpotMarkets";
import { useSpotExchangeRepo } from "../hooks/order/useSpotExchangeRepo";
import { useSpotRuntime } from "../providers/spotRuntimeSlot";

export interface UseStablecoinSwapInput {
  /** 交易账户（master）地址；余额与写后回读都按它。 */
  readonly address: Address | undefined;
  /** HL 现货 taker 费率（`userFees` 的 `spotTakerRate`，已含 referral 折扣）；未到时 undefined。 */
  readonly takerFeeRate: string | undefined;
  readonly demand: MarketDataDemand;
}

/** 写动作的挡回原因：报价挡回 + 上一笔结果不明（可能已成交，锁提交只给核实）。 */
export type StablecoinSwapActionBlocker = StablecoinSwapBlocker | "awaitingConfirmation";

export interface StablecoinSwapController {
  readonly sellOptions: readonly StablecoinSwapTokenOption[];
  readonly buyOptions: readonly StablecoinSwapTokenOption[];
  readonly sell: StablecoinSwapTokenOption | undefined;
  readonly buy: StablecoinSwapTokenOption | undefined;
  readonly selectSell: (tokenIndex: number) => void;
  readonly selectBuy: (tokenIndex: number) => void;
  readonly amount: string;
  readonly setAmount: (value: string) => void;
  /** Sell 币可换上限（floor 到 lot）；盘未知时 undefined。 */
  readonly maxAmount: BigNumber | undefined;
  readonly applyMax: () => void;
  /** MAX 有正值可填。 */
  readonly canApplyMax: boolean;
  /** 该盘 quote 币的显示名（最小 swap 价值以它计）。 */
  readonly quoteLabel: string | undefined;
  /** 数量输入的小数位上限（= 盘 base szDecimals；stable pair 恒 2）。 */
  readonly amountDecimals: number;
  /** 最小 swap 价值（以 `quoteLabel` 计，`belowMinimum` 文案用）。 */
  readonly minQuoteValue: BigNumber;
  readonly quote: StablecoinSwapQuote;
  readonly action: TradingWriteAction<SpotStablecoinSwapReceipt, StablecoinSwapActionBlocker>;
  /** 最近一次提交的回执（改输入 / 改币种即清；`unknown` 锁住期间保留，作核实提示）。 */
  readonly lastReceipt: SpotStablecoinSwapReceipt | undefined;
}

const DEFAULT_AMOUNT_DECIMALS = 2;
const ZERO = new BigNumber(0);

export function useStablecoinSwap(input: UseStablecoinSwapInput): StablecoinSwapController {
  const { address, demand } = input;
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const whitelist = network.getStablecoinSwapTokenIndices();
  const { markets } = useSpotMarkets(demand);
  const routes = stablecoinSwapRoutesFor(currentNetwork, whitelist, markets);
  const { balances } = useSpotBalanceList(address, demand);
  const intent = useTradingWriteIntent();
  const signer = useTradingSigner();
  const repo = useSpotExchangeRepo(signer);
  const { isOnline } = useSpotRuntime();
  const refreshBalances = useRefreshSpotAccount(address);

  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [sellChoice, setSellChoice] = useState<number | undefined>(undefined);
  const [buyChoice, setBuyChoice] = useState<number | undefined>(undefined);
  const [amount, setAmountState] = useState("");

  // 选择是派生的：用户没选 / 所选在新 spotMeta 里已不可达时回落到首个候选（不靠 effect 回写 state）。
  const sell =
    routes.sellOptions.find((token) => token.tokenIndex === sellChoice) ?? routes.sellOptions[0];
  const buyOptions = sell === undefined ? [] : routes.buyOptionsFor(sell.tokenIndex);
  const buyIndex = sell === undefined ? undefined : routes.resolveBuy(sell.tokenIndex, buyChoice);
  const buy = buyOptions.find((token) => token.tokenIndex === buyIndex);
  const route =
    sell === undefined || buy === undefined
      ? undefined
      : routes.routeFor(sell.tokenIndex, buy.tokenIndex);

  const ctx = useSpotAssetCtx(route?.market ?? null, demand);
  const referencePx = ctx === undefined ? null : (ctx.midPx ?? ctx.markPx);
  const available =
    balances.find((balance) => balance.token === sell?.tokenIndex)?.spotAvailable ?? ZERO;
  const quote = quoteStablecoinSwap({
    route,
    amountInput: amount,
    available,
    referencePx,
    takerFeeRate: input.takerFeeRate,
  });
  const maxAmount = stablecoinSwapMaxAmount(route, available);

  const mutation = useMutation<SpotStablecoinSwapReceipt, Error, StablecoinSwapCommand>({
    mutationFn: (command) =>
      submitStablecoinSwapForReceipt({ command, isOnline, submission: repo }),
    onSuccess: (receipt) => {
      if (receipt.status === "unknown") setAwaitingConfirmation(true);
      if (receipt.finality === "filled") setAmountState("");
      if (receipt.status === "notSent") return;
      // 写后回读：成交与否都刷一次权威余额（部分成交 / 不明都要让用户看见真实余额）。
      refreshBalances().catch((error: unknown) => {
        console.warn("[spot] stablecoin swap balance refresh failed:", error);
      });
    },
  });

  const pending = spotWritePending(
    spotWritePendingKey(currentNetwork, signer?.accountAddress, "stablecoinSwap"),
  );
  const order = quote.order;
  const action = createTradingWriteAction<SpotStablecoinSwapReceipt, StablecoinSwapActionBlocker>({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict:
      // 结果不明的写压过报价裁决：可能已成交，再发就是同一笔换第二遍。
      awaitingConfirmation
        ? { canRun: false, reason: "awaitingConfirmation" }
        : order === undefined || sell === undefined || buy === undefined
          ? {
              canRun: false,
              reason: quote.blocker ?? "routeUnavailable",
              unavailable: quote.blocker === "routeUnavailable",
            }
          : {
              canRun: true,
              run: () =>
                mutation.mutateAsync({
                  order,
                  labels: { sellLabel: sell.label, buyLabel: buy.label },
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
    sellOptions: routes.sellOptions,
    buyOptions,
    sell,
    buy,
    selectSell: (tokenIndex) => {
      setSellChoice(tokenIndex);
      setAmountState("");
      clearResult();
    },
    selectBuy: (tokenIndex) => {
      setBuyChoice(tokenIndex);
      clearResult();
    },
    amount,
    setAmount: (value) => {
      setAmountState(value);
      clearResult();
    },
    maxAmount,
    applyMax: () => {
      if (maxAmount === undefined) return;
      setAmountState(maxAmount.toFixed());
      clearResult();
    },
    quoteLabel: route === undefined ? undefined : routes.labelFor(route.market.quoteTokenIdx),
    canApplyMax: maxAmount?.isGreaterThan(0) ?? false,
    amountDecimals: route?.market.szDecimals ?? DEFAULT_AMOUNT_DECIMALS,
    minQuoteValue: STABLECOIN_SWAP_MIN_QUOTE_VALUE,
    quote,
    action,
    lastReceipt: mutation.data,
  };
}
