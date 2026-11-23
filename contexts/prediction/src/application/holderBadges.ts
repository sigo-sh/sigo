/**
 * holderBadges — 评论作者的持仓徽章（稿里的 `2,370 Down`）。CONTEXT.md §Holder badge / PRD R-C6~R-C8。
 *
 * 🔴 **是外来投影，不是 `PredictionComment` 的派生**：上游只给 `{tokenId, positionSize}`，**没有 side、
 * 没有市场名** ⇒ 定侧要拿当前 event 的 markets 造 `tokenId → {label, 对手 tokenId}` 映射表。两个输入
 * ⇒ 算不成 entity 自身的 getter。
 *
 * 算法照官网 `addPositionsToUser` 扒（findings/01 §8.3），四条硬事实：**净额相减**（同 market 对手 token）·
 * **门槛 0.1 份额** · **最多 8 个** · side 靠映射表。两处与官网刻意不同：
 * - 🔴 **side = `OutcomeToken.label` 原样，绝不复刻 `outcomeIndex`**——仓内既有教条禁 index 定侧
 *   （非-Yes/No 盘两侧顺序不稳，实测同一对队伍两种顺序都出现，靠 index 会静默标反）。颜色走**行内位次**（壳的活）。
 * - 排序按**净额**降序（官网按毛额排完再算净额）。差别只在 >8 个徽章时露头，而净额才是印出来的那个数。
 *
 * 🔴 **映射只覆盖当前 event**：`CommentStream` 挂 series 时别的窗的持仓查不到 meta ⇒ 静默无徽章。
 * 官网同样 event-scoped ⇒ 行为平价；且上游 `positions` 已按 parent 子树收窄，数据侧不构成损失（findings/S1b）。
 *
 * 全程 BigNumber（金融算术硬规则——份额也算）。React-free（domain 铁律）。
 */
import BigNumber from "bignumber.js";

import type { OutcomeTokenIndex } from "../domain/calculators/market/outcomeTokenIndex";
import type { CommentPosition } from "../domain/entities/PredictionComment";

/** 门槛：**严格大于** 0.1 份额才出徽章（官网 `> 100000n`，6 位小数原始值）。 */
const MIN_BADGE_SHARES = new BigNumber("0.1");
/** 最多 8 个（壳侧 multi 面只渲 top 1，PRD R3——那是展示裁剪，不是这里的事）。 */
const MAX_BADGES = 8;

/** 徽章：一条净持仓。`side` 是 label 原样，`shares` 是净额（**已扣对手侧**）。 */
export interface HolderBadge {
  readonly tokenId: string;
  readonly side: string;
  readonly shares: BigNumber;
}

/**
 * 持仓 → 徽章：查得到 meta 的仓位逐条算净额 → 门槛 0.1 → 降序 → 至多 8 条。
 *
 * **负净额自然出局**（门槛判据是 `> 0.1`）——官网末尾那个 `filter(> MIN)` 已经吃掉它，蓝色「反向仓」
 * 分支在官网是死代码，我们不复刻。二元 market 的两侧因此只会剩净额为正的那一侧（非二元 market
 * 无对手可减 ⇒ 每侧各按毛额自负盈亏，可能出多条）。
 */
export function projectHolderBadges(
  positions: readonly CommentPosition[],
  index: OutcomeTokenIndex,
): HolderBadge[] {
  const sharesByTokenId = new Map(positions.map((position) => [position.tokenId, position.shares]));
  const badges: HolderBadge[] = [];

  for (const position of positions) {
    const meta = index.get(position.tokenId);
    if (meta === undefined) continue;

    const opposite =
      meta.oppositeTokenId === null ? undefined : sharesByTokenId.get(meta.oppositeTokenId);
    const net = opposite === undefined ? position.shares : position.shares.minus(opposite);
    if (!net.isGreaterThan(MIN_BADGE_SHARES)) continue;

    badges.push({ tokenId: position.tokenId, side: meta.label, shares: net });
  }

  badges.sort((a, b) => b.shares.comparedTo(a.shares) ?? 0);
  return badges.slice(0, MAX_BADGES);
}
