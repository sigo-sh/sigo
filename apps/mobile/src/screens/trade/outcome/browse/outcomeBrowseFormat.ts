// Outcome 浏览页（SIGLA-2166）的展示格式化 + 文案映射（纯函数部分可单测）。
//
// 判官是钉住的 canvas 稿 `mobile-trade-outcome.dc.html`；数字口径沿用详情页与 web browse
// （概率 = 隐含 mark × 100，成交量走 `compactUsd`，倒计时按设计稿的紧凑档 `42m / 1h 12m / 1d 4h`）。
// 分类 / 排序文案是壳的稳定令牌 → 译文映射（同 `activityFilterLabels` 的口径），不直印令牌。
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import type {
  OutcomeBrowseCategoryFilter,
  OutcomeBrowseProjection,
  OutcomeBrowseSort,
  OutcomeCard,
  OutcomeCategory,
  OutcomeProbabilityPoint,
} from "@sigla/outcome";

/** 二级分类（如 `english-premier-league`）→ 最多 3 个词的首字母缩写（`EPL`）；判不出 → undefined。 */
export function outcomeSubCategoryGlyph(subCategory: string | undefined): string | undefined {
  if (subCategory === undefined) return undefined;
  const words = subCategory.split(/[^a-zA-Z0-9]+/).filter((word) => word.length > 0);
  if (words.length === 0) return undefined;
  return words
    .slice(0, 3)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const MINUTES_PER_DAY = DAY_MS / MINUTE_MS;

/**
 * 结算倒计时（照稿的紧凑档）：`42m` / `1h 12m` / `3h` / `1d 4h` / `3d`。
 * 已到期（≤ 0）返回 undefined，调用方不画倒计时（到期只认 `settlesAt`，见设计规格 §2-6）。
 */
export function outcomeCountdownText(remainingMs: number): string | undefined {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return undefined;
  const totalMinutes = Math.max(1, Math.floor(remainingMs / MINUTE_MS));
  const days = Math.floor(totalMinutes / MINUTES_PER_DAY);
  const hours = Math.floor((totalMinutes % MINUTES_PER_DAY) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${String(days)}d ${String(hours)}h` : `${String(days)}d`;
  if (hours > 0) return minutes > 0 ? `${String(hours)}h ${String(minutes)}m` : `${String(hours)}h`;
  return `${String(minutes)}m`;
}

/** 剩余毫秒；无 `settlesAt` → null。到期后按 0 计（不返回负数）。 */
export function outcomeRemainingMs(settlesAt: number | undefined, now: number): number | null {
  if (settlesAt === undefined || !Number.isFinite(settlesAt)) return null;
  return Math.max(0, settlesAt - now);
}

/** 未到期才给倒计时串（卡片次行 / 即将到期卡共用同一判据）。 */
export function outcomeSettlesInText(
  settlesAt: number | undefined,
  now: number,
): string | undefined {
  const remaining = outcomeRemainingMs(settlesAt, now);
  return remaining === null ? undefined : outcomeCountdownText(remaining);
}

export {
  outcomeChanceText,
  outcomeSettlementDateText,
  outcomeVolumeText,
} from "../../../../platform/format/outcome";

/**
 * Hero 迷你阶梯线（稿里是 step-after 折线）：点序均匀铺 x，概率 0~1 映射 y（顶=1、底=0）。
 * 少于 2 点返回空串（单点不拉假线）；输出是 SVG 像素路径，不做金融舍入。
 */
export function buildOutcomeStepPath(
  points: ReadonlyArray<OutcomeProbabilityPoint>,
  width: number,
  height: number,
  pad = 4,
): string {
  if (points.length < 2 || width <= 0 || height <= 0) return "";
  const inner = Math.max(0, height - pad * 2);
  const coords = points.map((point, index) => {
    const clamped = BigNumber.min(1, BigNumber.max(0, point.probability));
    // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- SVG 像素坐标，非金额
    const x = new BigNumber(index)
      .div(points.length - 1)
      .times(width)
      .toFixed(1);
    // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- SVG 像素坐标，非金额
    const y = new BigNumber(1).minus(clamped).times(inner).plus(pad).toFixed(1);
    return { x, y };
  });
  const first = coords[0];
  if (first === undefined) return "";
  let path = `M${first.x},${first.y}`;
  for (const point of coords.slice(1)) {
    path += `H${point.x}V${point.y}`;
  }
  return path;
}

export interface OutcomeBrowseLabels {
  readonly category: Readonly<Record<OutcomeBrowseCategoryFilter, string>>;
  readonly sort: Readonly<Record<OutcomeBrowseSort, string>>;
}

/** 浏览列表的行：All 视图按分类分段（段头 + 截断后的卡）；单分类视图是纯卡片序列。 */
export type OutcomeBrowseListRow =
  | {
      readonly kind: "section";
      readonly category: OutcomeCategory;
      readonly cards: ReadonlyArray<OutcomeCard>;
      readonly hasMore: boolean;
    }
  | { readonly kind: "card"; readonly card: OutcomeCard };

/** 投影 → 列表行（纯函数：All 分段 / 单分类拍平，供 FlashList 的 data 与 keyExtractor 共用）。 */
export function outcomeBrowseListRows(
  projection: OutcomeBrowseProjection,
): ReadonlyArray<OutcomeBrowseListRow> {
  if (projection.kind === "category") {
    return projection.cards.map((card) => ({ kind: "card", card }));
  }
  return projection.sections.map((section) => ({
    kind: "section",
    category: section.category,
    cards: section.cards,
    hasMore: section.hasMore,
  }));
}

/** 当前排序的方向记号（稿：`24h volume ↓`）；即将到期是升序。 */
export function outcomeSortArrow(sort: OutcomeBrowseSort): "↑" | "↓" {
  return sort === "endingSoon" ? "↑" : "↓";
} /** 分类胶囊 / 筛选 sheet 的文案（All + 五个分类）。 */
export function useOutcomeBrowseLabels(): OutcomeBrowseLabels {
  const { t } = useLingui();
  return {
    category: {
      all: t`All`,
      crypto: t`Crypto`,
      economics: t`Economics`,
      tradfi: t`Tradfi`,
      sports: t`Sports`,
      other: t`Other`,
    },
    sort: {
      volume: t`24h volume`,
      endingSoon: t`Ending soon`,
      probability: t`Chance`,
    },
  };
}
