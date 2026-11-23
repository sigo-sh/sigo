/**
 * Order Draft 派生 selector —— 纯函数谓词（不是 domain class，见 CONTEXT「下单草稿」词条）。
 * 供面板做条件渲染 / 提交门控；金融数值不在此（那走 MarginService / Mapper）。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { OrderSide, OrderTypeTab } from "../value-objects/orderDraftTypes";

/** 已接写路径的 tab——Chase 是客户端循环，其余均有 HL 撮合 action 背书。 */
export function isFunctionalTab(tab: OrderTypeTab): boolean {
  return (
    tab === "limit" ||
    tab === "market" ||
    tab === "twap" ||
    tab === "scale" ||
    tab === "trailingStop" ||
    tab === "chase" ||
    triggerSpec(tab) !== null
  );
}

/** TWAP tab：运行时长输入 / Randomize 勾选 / SCHEDULE 摘要专属渲染。 */
export function isTwap(tab: OrderTypeTab): boolean {
  return tab === "twap";
}

/** Scale tab：区间价 / 子单数 / Size Skew 输入 + LADDER 摘要专属渲染。 */
export function isScale(tab: OrderTypeTab): boolean {
  return tab === "scale";
}

/** Trailing Stop tab：回撤（含单位切换）/ 可选激活价专属渲染（HL 原生 `trailingStop` action）。 */
export function isTrailingStop(tab: OrderTypeTab): boolean {
  return tab === "trailingStop";
}

/** 需要限价输入：限价 / 止损限价 / 止盈限价（market 类不让用户填限价，由提交层算保护限价）。 */
export function needsLimitPrice(tab: OrderTypeTab): boolean {
  return tab === "limit" || tab === "stopLimit" || tab === "takeLimit";
}

/** 需要触发价输入：4 个条件单全有触发价。 */
export function needsTriggerPrice(tab: OrderTypeTab): boolean {
  return tab === "stopLimit" || tab === "stopMarket" || tab === "takeLimit" || tab === "takeMarket";
}

export function isBuy(side: OrderSide): boolean {
  return side === "buy";
}

/** trigger 子类型（HL `order` action 的 trigger）：`tpsl`(sl/tp) × `isMarket`。 */
export interface TriggerSpec {
  readonly tpsl: "sl" | "tp";
  readonly isMarket: boolean;
}

/**
 * tab → trigger 子类型映射（非 trigger tab 回 null）。条件单 4 类型 = `tpsl × isMarket`
 * 笛卡尔积；映射是纯数据，stopMarket / take 两类的枚举随各自 issue 接入后自然命中。
 */
export function triggerSpec(tab: OrderTypeTab): TriggerSpec | null {
  switch (tab) {
    case "stopLimit":
      return { tpsl: "sl", isMarket: false };
    case "stopMarket":
      return { tpsl: "sl", isMarket: true };
    case "takeLimit":
      return { tpsl: "tp", isMarket: false };
    case "takeMarket":
      return { tpsl: "tp", isMarket: true };
    default:
      return null;
  }
}

/**
 * trigger 单方向合法性（per-side 双按钮硬拦 + 提交防御共用，见 CONTEXT「条件单」词条）。
 * 触发基准 = mark price。方向按 tpsl + side 实测钉死（stop 追势 / take 逆势）：
 * - `sl`：buy → `triggerPx > mark`；sell → `triggerPx < mark`
 * - `tp`：buy → `triggerPx < mark`；sell → `triggerPx > mark`
 * degrade：非 trigger tab、或 mark / triggerPx 缺失非正 → 返回 true（不拦，交服务端）。
 */
export function triggerDirectionValid(
  tab: OrderTypeTab,
  side: OrderSide,
  triggerPx: string,
  mark: string | undefined,
): boolean {
  const spec = triggerSpec(tab);
  if (spec === null) return true;
  if (mark === undefined) return true;
  const t = safeBN(triggerPx);
  const m = safeBN(mark);
  if (t.lte(0) || m.lte(0)) return true;

  const triggerAboveMark = t.gt(m);
  // stop 追势：buy 要求触发价在上、sell 在下；take 逆势整体取反。
  const buyWantsAbove = spec.tpsl === "sl";
  const wantAbove = side === "buy" ? buyWantsAbove : !buyWantsAbove;
  return triggerAboveMark === wantAbove;
}
