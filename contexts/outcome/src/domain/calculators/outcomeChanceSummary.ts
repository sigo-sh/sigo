/**
 * 选择器概率摘要（spec §6 / ADR-0142 §1）：一张 outcome 市场在选择器行里的概率事实。
 *
 * - 标准 Yes / No standalone 二元 → 只给 Yes 概率；
 * - 其余（具名对抗 standalone、question 含单结果）→ 按概率降序的前 N 项 + 剩余项数，
 *   壳格式化成 `SF 78% · ARI 22% +N`；
 * - 混排视图 Last Price 格用 {@link outcomeLeadingChance}（领先项概率）。
 *
 * 概率是各侧 markPx 独立隐含的值，不归一化（CONTEXT.md §Outcome 卡片投影）。
 * 全程 BigNumber，壳只做格式化。
 */
import type BigNumber from "bignumber.js";

import type { OutcomeBrowseMarket, OutcomeSlot } from "../entities/OutcomeQuestion";
import { hasStandardYesNoSides } from "../value-objects/OutcomeSide";
import { outcomeSideChance } from "./outcomeCardCalculators";

/** 摘要展示的选项数；超出部分只计数（`+N`）。 */
export const OUTCOME_CHANCE_SUMMARY_TOP_N = 2;

/** 一个可展示概率的选项：question = slot，具名对抗 standalone = 一侧。 */
export interface OutcomeChanceEntry {
  /** 选项名（slot.name 或 sideSpecs label），数据原样不译。 */
  readonly label: string;
  /** 各侧 markPx 概率 0~1；缺该侧 asset ctx → undefined。 */
  readonly chance: BigNumber | undefined;
}

export type OutcomeChanceSummary =
  | { readonly kind: "yesNo"; readonly yesChance: BigNumber | undefined }
  | {
      readonly kind: "ranked";
      /** 概率降序的前 {@link OUTCOME_CHANCE_SUMMARY_TOP_N} 项；缺概率沉底，同概率守 wire 原序。 */
      readonly top: ReadonlyArray<OutcomeChanceEntry>;
      /** 未进 `top` 的选项数（`+N` 的 N）；0 表示不追加。 */
      readonly remainingCount: number;
    };

/** 概率降序；缺概率沉底；相等返回 0（配合稳定排序守原序）。 */
export function compareOutcomeChanceDescending(
  a: BigNumber | undefined,
  b: BigNumber | undefined,
): number {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  return b.comparedTo(a) ?? 0;
}

function singleSlotEntries(slot: OutcomeSlot): OutcomeChanceEntry[] {
  const slotSides = slot.sides ?? [];
  // side metadata 缺失：不猜两侧名，只以 slot 名给一个选项。
  if (slotSides.length === 0) return [{ label: slot.name, chance: slot.yesChance }];
  return slotSides.map((side) => ({
    label: side.label,
    chance: outcomeSideChance(slot, side.binarySide),
  }));
}

/**
 * 市场的全部可展示选项（未排序，wire 原序）。多选项按 `market.slots` 全量计：
 * 缺 side metadata 的 slot 不可导航（卡片行不含它），但它的概率仍是市场事实，照样计入前 N 与 `+N`。
 */
function chanceEntriesOf(market: OutcomeBrowseMarket): OutcomeChanceEntry[] {
  const [only] = market.slots;
  if (market.identity.kind === "standalone" && only !== undefined) return singleSlotEntries(only);
  return market.slots.map((slot) => ({ label: slot.name, chance: slot.yesChance }));
}

/**
 * 派生选择器概率摘要。全部已结算（无 active slot）→ `null`，与 `projectOutcomeCard` 同口径不进列表。
 */
export function outcomeChanceSummary(market: OutcomeBrowseMarket): OutcomeChanceSummary | null {
  const [first] = market.slots;
  if (first === undefined) return null;
  if (market.identity.kind === "standalone" && hasStandardYesNoSides(first.sides)) {
    return { kind: "yesNo", yesChance: first.yesChance };
  }

  const ranked = chanceEntriesOf(market).sort((a, b) =>
    compareOutcomeChanceDescending(a.chance, b.chance),
  );
  return {
    kind: "ranked",
    top: ranked.slice(0, OUTCOME_CHANCE_SUMMARY_TOP_N),
    remainingCount: Math.max(0, ranked.length - OUTCOME_CHANCE_SUMMARY_TOP_N),
  };
}

/** 领先项概率：标准二元 = Yes 概率；其余 = 概率最高的选项。无从派生 → undefined。 */
export function outcomeLeadingChance(summary: OutcomeChanceSummary): BigNumber | undefined {
  return summary.kind === "yesNo" ? summary.yesChance : summary.top[0]?.chance;
}
