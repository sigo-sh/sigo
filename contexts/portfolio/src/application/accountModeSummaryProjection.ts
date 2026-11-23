/**
 * 账户模式摘要的**投影层**（ADR-0129 决策 3）。
 *
 * 这份派生原本写在 `useAccountModeSummary` 的 hook 函数体里、零记忆化——每个消费方的每次
 * render 都把 outcome mark 表重建一遍再全量重算摘要。SIGLA-697 的 Hermes profile 里
 * `BigNumber` 构造 28.2% + GC 27.3% 的那条热栈，起点就是它。
 *
 * 本模块把它收成一个**按输入身份记忆的投影器**：输入全部不变 ⇒ 交回上一份成品（连身份都不变，
 * 下游组件因而不重渲）。命中的前提是上游帧的身份只随数据变——`SpotAccountState.balances`、
 * `spotUsdcValuationFor`、`usePerpsAccountRisk` 的 join 结果都为此做了身份缓存。
 *
 * 🔒 只搬运行时、不动公式：`buildTradePortfolioValue` / `buildAccountModeSummary` 逐字照旧，
 * 本模块只决定**什么时候**调它们。
 */
import type BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import type { PerpsDexAccountRisk } from "@sigla/perps";
import { safeBNNullable } from "@sigla/shared-kernel";
import type { SpotUsdcValuation } from "@sigla/spot";

import {
  buildAccountModeSummary,
  buildTradePortfolioValue,
  type AccountModeSummary,
  type TradePortfolioBalanceInput,
  type TradePortfolioOutcomeMarkInput,
} from "../domain/AccountModeSummary";

/** 投影只认这几个字段；`OutcomeBrowseMarket` 结构性满足（application 不依赖 outcome 的实体形状）。 */
export interface AccountModeSummaryOutcomeMarket {
  readonly identity: { readonly kind: string };
  readonly slots: ReadonlyArray<{
    readonly outcomeId: number;
    readonly quoteToken: string;
    readonly yesMarkPx?: string | null | undefined;
    readonly noMarkPx?: string | null | undefined;
  }>;
}

export interface AccountModeSummaryInputs {
  readonly mode: AccountAbstractionMode;
  /** spot 切片不可用（还在读 / 读失败）⇒ 估值与 collateral 两处都整片置空。 */
  readonly spotUnavailable: boolean;
  /** outcome 切片不可用；不支持该产品的网络**不算**不可用。 */
  readonly outcomeUnavailable: boolean;
  readonly balances: ReadonlyArray<TradePortfolioBalanceInput>;
  readonly valuation: SpotUsdcValuation;
  readonly outcomeMarkets: ReadonlyArray<AccountModeSummaryOutcomeMarket>;
  readonly perpsDexes: ReadonlyArray<PerpsDexAccountRisk> | undefined;
  readonly portfolioMarginRatio: BigNumber | undefined;
  readonly usdcToken: number | undefined;
  readonly portfolioBorrowRatios: ReadonlyMap<number, BigNumber>;
  readonly lendingSupplies:
    | ReadonlyArray<{
        readonly token: number;
        readonly oraclePx: BigNumber;
        readonly ltv: BigNumber;
      }>
    | undefined;
}

/**
 * 逐字段比身份。**按 key 遍历而不是列一张位置数组**：后者漏登记一个新字段就是「输入变了却不重算」，
 * 而那种 bug 表现为一个永远不动的余额数字——没有比这更该由结构来防的。
 */
function sameInputs(previous: AccountModeSummaryInputs, next: AccountModeSummaryInputs): boolean {
  const keys = Object.keys(next) as ReadonlyArray<keyof AccountModeSummaryInputs>;
  return (
    keys.length === Object.keys(previous).length &&
    keys.every((key) => Object.is(previous[key], next[key]))
  );
}

/**
 * 只发布可估值的 named outcome mark；fallback 报价与歧义 quote 在此被排除——
 * quote coin 反查不到唯一 spot token 时整个 slot 丢掉，**不猜**。
 */
function buildOutcomeMarks(
  markets: ReadonlyArray<AccountModeSummaryOutcomeMarket>,
  valuation: SpotUsdcValuation,
): ReadonlyArray<TradePortfolioOutcomeMarkInput> {
  return markets
    .filter((market) => market.identity.kind === "question")
    .flatMap((market) =>
      market.slots.flatMap((slot): ReadonlyArray<TradePortfolioOutcomeMarkInput> => {
        const quoteToken = valuation.usdcQuotedToken(slot.quoteToken);
        if (quoteToken === undefined) return [];
        return [
          {
            token: slot.outcomeId * 10,
            quoteToken,
            markPx: safeBNNullable(slot.yesMarkPx) ?? undefined,
          },
          {
            token: slot.outcomeId * 10 + 1,
            quoteToken,
            markPx: safeBNNullable(slot.noMarkPx) ?? undefined,
          },
        ];
      }),
    );
}

/** 一次完整投影（无记忆化）；记忆化由 {@link createAccountModeSummaryProjector} 包一层。 */
export function projectAccountModeSummary(inputs: AccountModeSummaryInputs): AccountModeSummary {
  const portfolioValueUsdc =
    inputs.spotUnavailable || inputs.outcomeUnavailable
      ? undefined
      : buildTradePortfolioValue({
          // SpotBalance 已是全 BigNumber 读模型，直接喂域层——不再 toFixed() 出去再解析回来。
          balances: inputs.balances,
          valuation: inputs.valuation,
          outcomeMarks: buildOutcomeMarks(inputs.outcomeMarkets, inputs.valuation),
        });

  return buildAccountModeSummary(
    inputs.mode,
    portfolioValueUsdc,
    inputs.perpsDexes === undefined
      ? undefined
      : {
          dexes: inputs.perpsDexes,
          valuation: inputs.valuation,
          ...(inputs.spotUnavailable ? {} : { collateralBalances: inputs.balances }),
        },
    {
      portfolioMarginRatio: inputs.portfolioMarginRatio,
      usdcToken: inputs.usdcToken,
      portfolioBorrowRatios: inputs.portfolioBorrowRatios,
      ...(inputs.lendingSupplies === undefined ? {} : { lendingSupplies: inputs.lendingSupplies }),
    },
  );
}

export type AccountModeSummaryProjector = (inputs: AccountModeSummaryInputs) => AccountModeSummary;

/**
 * 建一个记忆投影器：输入身份逐槽相同就交回上一份成品。
 *
 * 每个地址一份（见 `accountModeSummaryProjectorFor`）——不同账户交替渲染时单槽缓存会互相顶掉。
 */
export function createAccountModeSummaryProjector(): AccountModeSummaryProjector {
  let previous: AccountModeSummaryInputs | undefined;
  let cached: AccountModeSummary | undefined;
  return (inputs) => {
    if (cached !== undefined && previous !== undefined && sameInputs(previous, inputs)) {
      return cached;
    }
    previous = inputs;
    cached = projectAccountModeSummary(inputs);
    return cached;
  };
}

/**
 * 按用户地址取投影器：同一地址的多个消费方共享同一份成品（一帧只算一次，而不是每个消费方一次）。
 *
 * 上限刻意很小——一次会话里真正会来回切的账户就那么几个；超出即丢最旧的（丢了也只是多算一次）。
 */
const MAX_PROJECTORS = 8;
const projectors = new Map<string, AccountModeSummaryProjector>();

export function accountModeSummaryProjectorFor(user: string): AccountModeSummaryProjector {
  const existing = projectors.get(user);
  if (existing !== undefined) {
    // 重新插入即刷新 LRU 次序。
    projectors.delete(user);
    projectors.set(user, existing);
    return existing;
  }
  const projector = createAccountModeSummaryProjector();
  projectors.set(user, projector);
  if (projectors.size > MAX_PROJECTORS) {
    const oldest = projectors.keys().next();
    if (!oldest.done) projectors.delete(oldest.value);
  }
  return projector;
}
