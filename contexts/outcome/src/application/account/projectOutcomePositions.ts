import BigNumber from "bignumber.js";

import { floorHlSizeToLot } from "@sigla/shared-kernel";

import { outcomePositionPayoutIfWin } from "../../domain/calculators/outcomePositionValue";
import type { OutcomeBalance } from "../../domain/entities/OutcomeBalance";
import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import type {
  OutcomeBrowseMarket,
  OutcomeQuestion,
  OutcomeSlot,
} from "../../domain/entities/OutcomeQuestion";
import {
  decodeOutcomeToken,
  type OutcomeBinarySide,
  type OutcomeSide,
} from "../../domain/value-objects/OutcomeSide";
import type { OutcomeClosePlan } from "../order/closeOutcomePositions";
import { assessOutcomeOrderDraft } from "../order/OutcomeOrderAssessment";
import { outcomePnlCellDisplay, type OutcomePnlCellDisplay } from "./outcomePositionCellSelectors";
import {
  outcomePositionMarketKeyOf,
  type OutcomePositionMarketKey,
} from "./outcomePositionMarketKey";

export type OutcomePositionSideFilter = "all" | OutcomeSide;
/** standalone / fallback 按自身 outcomeId 分组；question 按 questionId 合并其名下所有 slot（SIGLA-1452）。 */
export type { OutcomePositionMarketKey } from "./outcomePositionMarketKey";
export type OutcomePositionMarketFilter = "all" | "active" | `market:${string}`;

export interface OutcomePositionFilters {
  readonly side: OutcomePositionSideFilter;
  readonly market: OutcomePositionMarketFilter;
  /** 当前交易页正在看的市场（同 outcome 两侧或同 question）；无活跃市场语境（非 outcome 交易页 / Portfolio）传 undefined（SIGLA-1452）。 */
  readonly activeMarketKey?: OutcomePositionMarketKey | undefined;
}

export interface OutcomePositionMarketOption {
  readonly value: OutcomePositionMarketKey;
  readonly label: string;
}

export interface OutcomePosition {
  readonly token: number;
  readonly coin: string;
  readonly side: OutcomeSide | null;
  readonly sideLabel: string | null;
  readonly marketKey: OutcomePositionMarketKey;
  /**
   * Active 过滤比对键：等于 `marketKey`，唯一例外是 question 的 fallback 腿——它为了不与同 question
   * 的具名 slot 在 Market 过滤器里撞成一个标错名字的选项，`marketKey` 单独按自身 fallbackOutcomeId
   * 分组（见 {@link outcomePositionMarketOptions}），但 Active 语境问的是「同不同 question」，
   * fallback 腿仍属于该 question，故这里改用 question 的 key（SIGLA-1452 code review）。
   */
  readonly activeGroupKey: OutcomePositionMarketKey;
  readonly marketLabel: string;
  /** 该 side 的规范 OutcomeSlug（ADR-0162）；缺省时 Market 单元格不可点（无法经 URL 定位该行情）。 */
  readonly tradeSlug: string | undefined;
  readonly market: OutcomeMarket | null;
  /** 一等市场（question ∪ standalone）：行内 Convert 入口需要它判定 Merge Question / Negate Outcome
   * 两个 tab 的可见性（`OutcomeConvertDialog` 入参）；fallback 行没有一等市场，恒 null（SIGLA-1453）。 */
  readonly browseMarket: OutcomeBrowseMarket | null;
  readonly size: BigNumber;
  readonly availableSize: BigNumber;
  readonly entryNotional: BigNumber;
  readonly entryPrice: BigNumber | null;
  /** 估值 mark（spotAssetCtx markPx），供 Entry/Mark 展示与 Value/PNL 计算（SIGLA-1449）。 */
  readonly markPrice: BigNumber | null;
  /** 下单参考 mid（allMids），只供 {@link buildOutcomeClosePlans} 的市价单滑点基准，不进任何展示列。 */
  readonly orderMid: BigNumber | null;
  readonly positionValue: BigNumber | null;
  readonly pnl: BigNumber | null;
  readonly roePercent: BigNumber | null;
  /** PNL (ROE %) 单元格展示投影；pnl / roe 任一缺失 → null（壳渲 `--`）。 */
  readonly pnlDisplay: OutcomePnlCellDisplay | null;
  /** 获胜派付（份额 × 1 quoteToken，HIP-4 settleFraction ∈ {0,1}）。 */
  readonly payoutIfWin: BigNumber;
  readonly canClose: boolean;
  /**
   * 行内 Market 平仓不可提交时需向用户解释的原因（禁用按钮 hover 提示）；可平 / fallback 行（不渲染
   * 平仓入口）恒 null。
   */
  readonly closeIssue: OutcomeCloseMarketIssue | null;
}

/**
 * 行内 Market 平仓的可提示问题码：可用份额取整后为 0（全被挂单占用）/ 缺下单参考 mid（无盘口价）/
 * 卖出名义值低于最小下单额。size 恒取 availableSize，不会出现余额不足或 lot 非法。
 */
export type OutcomeCloseMarketIssue = "nothingAvailable" | "missingMid" | "belowMinNotional";

// 分组键规则独立成模块：`/server` 门（portfolio 消费）只拉它，不拖进平仓编排的依赖闭包。
export { outcomePositionMarketKeyOf } from "./outcomePositionMarketKey";

interface OutcomeMetadata {
  /** standalone / question 两种一等市场，统一只认 `.name`（官方命名口径，SIGLA-1448）。 */
  readonly browseMarket: OutcomeBrowseMarket;
  readonly slot: OutcomeSlot;
  readonly market: OutcomeMarket;
}

/** `market.identity.kind` 窄化只收窄 `.identity` 本身；取同级 `fallbackOutcomeId` 得靠显式类型谓词。 */
function isQuestionMarket(market: OutcomeBrowseMarket): market is OutcomeQuestion {
  return market.identity.kind === "question";
}

interface MarketIndex {
  readonly metadataByOutcome: ReadonlyMap<number, OutcomeMetadata>;
  /** question 的 `fallbackOutcomeId` → 所属 question 的 `outcomePositionMarketKeyOf` 结果（单趟
   * 同步收集，不二次遍历 `markets`，SIGLA-1450；值供 fallback 行的 `activeGroupKey`，SIGLA-1452）。 */
  readonly fallbackOwnerKeys: ReadonlyMap<number, OutcomePositionMarketKey>;
}

function indexMarkets(markets: ReadonlyArray<OutcomeBrowseMarket>): MarketIndex {
  const metadataByOutcome = new Map<number, OutcomeMetadata>();
  const fallbackOwnerKeys = new Map<number, OutcomePositionMarketKey>();
  for (const browseMarket of markets) {
    if (isQuestionMarket(browseMarket)) {
      fallbackOwnerKeys.set(
        browseMarket.fallbackOutcomeId,
        outcomePositionMarketKeyOf(browseMarket),
      );
    }
    for (const slot of browseMarket.slots) {
      metadataByOutcome.set(slot.outcomeId, {
        browseMarket,
        slot,
        market: new OutcomeMarket({
          outcomeId: slot.outcomeId,
          name: slot.name,
          questionName: browseMarket.name,
          quoteToken: slot.quoteToken,
          szDecimals: OUTCOME_SZ_DECIMALS,
          minNotional: OUTCOME_MIN_NOTIONAL,
        }),
      });
    }
  }
  return { metadataByOutcome, fallbackOwnerKeys };
}

/** `yesMarkPx`/`noMarkPx`（估值）与 `yesOrderMidPx`/`noOrderMidPx`（下单参考）共用的正值校验。 */
function parsePositivePrice(value: string | undefined): BigNumber | null {
  if (value === undefined || value === "") return null;
  const parsed = new BigNumber(value);
  return parsed.isFinite() && parsed.gt(0) ? parsed : null;
}

/**
 * 行内 Market 平仓的首个可提示问题（按裁决顺序：可用份额 → 参考价 → 最小名义值）；可平 → null。
 * 复用 {@link assessCloseInputs} 已算好的裁决（同一份 sellable size / mid 口径），不另起规则。
 */
function closeIssueOf(
  market: OutcomeMarket,
  availableSize: BigNumber,
  orderMid: BigNumber | null,
  closeInputs: ReturnType<typeof assessCloseInputs>,
): OutcomeCloseMarketIssue | null {
  if (!floorHlSizeToLot(availableSize, market.szDecimals).gt(0)) return "nothingAvailable";
  if (orderMid === null) return "missingMid";
  if (closeInputs === null || closeInputs.assessment.canSubmit) return null;
  return closeInputs.assessment.blockers.includes("belowMinNotional") ? "belowMinNotional" : null;
}

function assessCloseInputs(
  market: OutcomeMarket | null,
  side: OutcomeSide | null,
  availableSize: BigNumber,
  orderMid: BigNumber | null,
) {
  if (market === null || side === null || orderMid === null) return null;
  const sellableSize = floorHlSizeToLot(availableSize, market.szDecimals);
  if (!sellableSize.gt(0)) return null;
  const size = market.formatSize(sellableSize);
  const mid = orderMid.toString();
  const assessment = assessOutcomeOrderDraft(
    {
      side: "sell",
      outcomeSide: side,
      orderType: "market",
      orderBasis: "size",
      sizeInput: size,
      valueInput: "",
      price: "",
      tif: "Gtc",
    },
    {
      market,
      availableQuote: new BigNumber(0),
      availableShares: availableSize,
      mid,
    },
  );
  return { assessment, market, outcomeSide: side, size, mid };
}

/**
 * question 的 fallback 腿不可交易、不进 `slots`（协议上无法关联具名 side label），持仓侧只认
 * `binarySide` 本身的协议编码（0=Yes/1=No）合成固定文案（父票 Implementation Decisions「question
 * 的 fallback outcome」）。
 */
function buildFallbackRow(
  balance: OutcomeBalance,
  identity: { readonly outcomeId: number; readonly binarySide: OutcomeBinarySide },
  ownerKey: OutcomePositionMarketKey,
): OutcomePosition {
  const side: OutcomeSide = identity.binarySide === 0 ? "yes" : "no";
  return {
    token: balance.token,
    coin: balance.coin,
    side,
    // sideLabel 带 side、marketLabel 不带（镜像其余行 market/side 两列分工）：Yes/No 两条腿共享
    // 同一 marketKey/marketLabel，Market 过滤器据此按 outcome 合并成一项，不会 Map 去重时互相覆盖
    // 导致过滤器选中一侧却连带带出另一侧（code review 发现，SIGLA-1450）。
    marketKey: `market:outcome:${identity.outcomeId}`,
    // Active 语境问的是「同不同 question」，fallback 腿归属 question 本身（SIGLA-1452 code review）。
    activeGroupKey: ownerKey,
    sideLabel: `Fallback-${side === "yes" ? "Yes" : "No"}`,
    marketLabel: "Fallback",
    tradeSlug: undefined,
    market: null,
    browseMarket: null,
    size: balance.total,
    availableSize: balance.available,
    entryNotional: balance.entryNotional,
    entryPrice: null,
    markPrice: null,
    orderMid: null,
    positionValue: null,
    pnl: null,
    roePercent: null,
    pnlDisplay: null,
    payoutIfWin: outcomePositionPayoutIfWin(balance.total),
    canClose: false,
    closeIssue: null,
  };
}

export function projectOutcomePositions(
  balances: ReadonlyArray<OutcomeBalance>,
  markets: ReadonlyArray<OutcomeBrowseMarket>,
): ReadonlyArray<OutcomePosition> {
  const { metadataByOutcome, fallbackOwnerKeys } = indexMarkets(markets);
  return balances.flatMap((balance): ReadonlyArray<OutcomePosition> => {
    if (!balance.coin.startsWith("+") || !balance.total.gt(0)) return [];
    const identity = decodeOutcomeToken(balance.token);
    if (identity === null) return [];
    const candidateMetadata = metadataByOutcome.get(identity.outcomeId);
    const sideMetadata = candidateMetadata?.slot.sides?.find(
      (side) => side.binarySide === identity.binarySide && side.token === balance.token,
    );
    // outcomeMeta 里已找不到的腿：question 的 fallback 腿产出专用行（SIGLA-1450）；其余（下架 /
    // 已结算）官方直接丢弃，不渲染垃圾行（SIGLA-1448 story 14）。
    if (sideMetadata === undefined || candidateMetadata === undefined) {
      const ownerKey = fallbackOwnerKeys.get(identity.outcomeId);
      return ownerKey === undefined ? [] : [buildFallbackRow(balance, identity, ownerKey)];
    }
    const metadata = candidateMetadata;
    const side = sideMetadata.side;
    const markPrice = parsePositivePrice(
      side === "yes" ? metadata.slot.yesMarkPx : metadata.slot.noMarkPx,
    );
    const orderMid = parsePositivePrice(
      side === "yes" ? metadata.slot.yesOrderMidPx : metadata.slot.noOrderMidPx,
    );
    const hasEntry = balance.entryNotional.gt(0);
    const entryPrice = hasEntry ? balance.entryNotional.dividedBy(balance.total) : null;
    const positionValue = markPrice?.multipliedBy(balance.total) ?? null;
    // entryNtl=0 官方口径强制 pnl=roe=0（避免除零/NaN），不代入 mark 缺失态的 null（父票 story 10）。
    const pnl = !hasEntry
      ? new BigNumber(0)
      : positionValue !== null
        ? positionValue.minus(balance.entryNotional)
        : null;
    const roePercent = !hasEntry
      ? new BigNumber(0)
      : pnl !== null
        ? pnl.dividedBy(balance.entryNotional).multipliedBy(100)
        : null;
    const closeInputs = assessCloseInputs(metadata.market, side, balance.available, orderMid);
    // question 按 questionId 合并其名下所有 slot，standalone 按自身 outcomeId（SIGLA-1452 story 21）。
    const marketKey = outcomePositionMarketKeyOf(metadata.browseMarket);
    return [
      {
        token: balance.token,
        coin: balance.coin,
        side,
        sideLabel: sideMetadata.label,
        marketKey,
        activeGroupKey: marketKey,
        // standalone / question 一律取一等市场自身的名字（官方命名口径，不再拼 `question · slot`）。
        marketLabel: metadata.browseMarket.name,
        tradeSlug: metadata.slot.sideSlugs?.[sideMetadata.binarySide],
        market: metadata.market,
        browseMarket: metadata.browseMarket,
        size: balance.total,
        availableSize: balance.available,
        entryNotional: balance.entryNotional,
        entryPrice,
        markPrice,
        orderMid,
        positionValue,
        pnl,
        roePercent,
        pnlDisplay:
          pnl === null || roePercent === null ? null : outcomePnlCellDisplay(pnl, roePercent),
        payoutIfWin: outcomePositionPayoutIfWin(balance.total),
        canClose: closeInputs?.assessment.canSubmit ?? false,
        closeIssue: closeIssueOf(metadata.market, balance.available, orderMid, closeInputs),
      },
    ];
  });
}

export function filterOutcomePositions(
  rows: ReadonlyArray<OutcomePosition>,
  filters: OutcomePositionFilters,
): ReadonlyArray<OutcomePosition> {
  return rows.filter(
    (row) =>
      (filters.side === "all" || (row.side !== null && row.side === filters.side)) &&
      (filters.market === "all" ||
        (filters.market === "active"
          ? // 无活跃市场语境（非 outcome 交易页 / Portfolio）时不命中任何行，而非回退成「不过滤」
            // （父票 story 22：Active 只聚焦当前交易页正在看的那个市场）；比对走 activeGroupKey
            // 而非 marketKey——question 的 fallback 腿两者不同值（见该字段注释）。
            filters.activeMarketKey !== undefined && row.activeGroupKey === filters.activeMarketKey
          : row.marketKey === filters.market)),
  );
}

/**
 * Market 过滤值的「无活跃语境自愈」：宿主没有活跃市场（非 outcome 交易页 / Portfolio）时，偏好里
 * 残留的 `active` 选择按 All 生效，不悄悄把表筛空（镜像 Positions/Orders 等表的 `offersActiveMarket`
 * 口径）。tab 计数（宿主）与表格渲染（`OutcomesView`）各自调一次，必须算出同一个值（SIGLA-1452
 * code review：此前两处各自判断，count 算出的「可见行数」与表里实际渲染的行不一致）。
 */
export function resolveOutcomePositionMarketFilter(
  market: OutcomePositionMarketFilter,
  activeMarketKey: OutcomePositionMarketKey | undefined,
): OutcomePositionMarketFilter {
  return market === "active" && activeMarketKey === undefined ? "all" : market;
}

export function outcomePositionMarketOptions(
  rows: ReadonlyArray<OutcomePosition>,
): ReadonlyArray<OutcomePositionMarketOption> {
  return [
    ...new Map(
      rows.map((row) => [row.marketKey, { value: row.marketKey, label: row.marketLabel }]),
    ).values(),
  ].sort((left, right) => left.label.localeCompare(right.label));
}

export function buildOutcomeClosePlans(
  rows: ReadonlyArray<OutcomePosition>,
): ReadonlyArray<OutcomeClosePlan> {
  return rows.flatMap((row): ReadonlyArray<OutcomeClosePlan> => {
    const closeInputs = assessCloseInputs(row.market, row.side, row.availableSize, row.orderMid);
    if (!row.canClose || closeInputs === null || !closeInputs.assessment.canSubmit) return [];
    return [
      {
        market: closeInputs.market,
        outcomeSide: closeInputs.outcomeSide,
        size: closeInputs.size,
        mid: closeInputs.mid,
      },
    ];
  });
}

/**
 * 持仓表的派生：Market 过滤器展示态（自愈后的有效值 + 全部持有市场候选项）与可见行的市价平仓计划
 * （Close All / 行内平仓）。行数据由宿主经 `useOutcomePositions` 取好传入。
 */
export function outcomePositionsTableOf(input: {
  readonly positions: ReadonlyArray<OutcomePosition>;
  readonly visibleRows: ReadonlyArray<OutcomePosition>;
  readonly market: OutcomePositionMarketFilter;
  readonly activeMarketKey: OutcomePositionMarketKey | undefined;
}): {
  readonly effectiveMarket: OutcomePositionMarketFilter;
  readonly marketOptions: ReadonlyArray<OutcomePositionMarketOption>;
  readonly closePlans: ReadonlyArray<OutcomeClosePlan>;
} {
  return {
    effectiveMarket: resolveOutcomePositionMarketFilter(input.market, input.activeMarketKey),
    marketOptions: outcomePositionMarketOptions(input.positions),
    closePlans: buildOutcomeClosePlans(input.visibleRows),
  };
}
