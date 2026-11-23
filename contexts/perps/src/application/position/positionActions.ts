/**
 * positionActions —— 持仓行动作编排的纯决策核（CONTEXT.md「持仓行动作编排」）。
 *
 * 把「点某个行内动作 → 直接下发 vs 弹窗确认 + 读 mark 快照」这套分支从
 * PositionsView 的 render 闭包里拎出来，做成可单测的纯函数。副作用（下发 mutation、
 * 开/关弹窗）由 usePositionActions hook 按本函数返回的 effect 执行。
 *
 * 决策规则（对齐 CONTEXT「市价平仓」「逐仓保证金调整」词条）：
 * - market / reverse：勾了对应「免确认」开关 → 直接 fire（mid 取点击时刻 mark 快照）；
 *   否则开弹窗逐仓确认。
 * - adjust：恒开弹窗，但开窗时即命令式读一次 mark 快照锚预览（编辑时不实时订）。
 * - limit / trailing / tpsl / fixedTpsl：恒开弹窗（限价与回撤由用户输入、TP/SL 表单提交或管理，
 *   均不依赖 skip；官方持仓 Trailing 同样恒弹 `Set Trailing Stop` 面）。
 */
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import type { PositionTpslMode } from "./PositionTpsl";

/** 动作目标：弹窗与下发只需持仓 + 市场规格（summary 留给行内 cell，不进 target）。 */
export interface PositionActionTarget {
  readonly position: Position;
  readonly market: PerpMarket;
}

/** 行内可触发的持仓动作。 */
export type PositionActionKind =
  "market" | "limit" | "trailing" | "reverse" | "adjust" | "tpsl" | "fixedTpsl";

/** 当前激活的弹窗（判别联合：同一时刻至多一个，非法并存态类型层不可表达）。 */
export type ActiveDialog =
  | { readonly kind: "market"; readonly target: PositionActionTarget }
  | { readonly kind: "limit"; readonly target: PositionActionTarget }
  /** 持仓行 Trailing：HL 原生 `trailingStop` action 的 reduce-only 入口（SIGLA-541）。 */
  | { readonly kind: "trailing"; readonly target: PositionActionTarget }
  | { readonly kind: "reverse"; readonly target: PositionActionTarget }
  | {
      readonly kind: "tpsl";
      readonly target: PositionActionTarget;
      readonly defaultMode: PositionTpslMode | undefined;
    }
  | { readonly kind: "fixedTpsl"; readonly target: PositionActionTarget }
  | { readonly kind: "adjust"; readonly target: PositionActionTarget; readonly markPx: string }
  | null;

export interface PositionActionOptions {
  readonly tpslDefaultMode?: PositionTpslMode;
}

/** 决策产物：要么开某弹窗，要么免确认直接下发（带快照 mid）。 */
export type PositionActionEffect =
  | { readonly type: "open"; readonly dialog: NonNullable<ActiveDialog> }
  | {
      readonly type: "fireMarketClose";
      readonly target: PositionActionTarget;
      readonly mid: string;
    }
  | { readonly type: "fireReverse"; readonly target: PositionActionTarget; readonly mid: string };

/** 决策依赖：两个「免确认」开关 + mark 快照取数（注入以便纯测）。 */
export interface PositionActionPolicy {
  readonly skipMarketClose: boolean;
  readonly skipReverse: boolean;
  /** 命令式读某 coin 的当前 mark 快照（缺省回退 ""，由 caller 保证）。 */
  readonly resolveMark: (coin: string) => string;
}

/**
 * 纯决策：给定动作类型 + 目标 + 策略，算出该执行哪个 effect。
 * 不碰 React、不下发、不读 store——所有副作用留给 hook。
 */
export function resolvePositionAction(
  kind: PositionActionKind,
  target: PositionActionTarget,
  policy: PositionActionPolicy,
  options: PositionActionOptions = {},
): PositionActionEffect {
  switch (kind) {
    case "market":
      return policy.skipMarketClose
        ? { type: "fireMarketClose", target, mid: policy.resolveMark(target.position.coin) }
        : { type: "open", dialog: { kind: "market", target } };
    case "reverse":
      return policy.skipReverse
        ? { type: "fireReverse", target, mid: policy.resolveMark(target.position.coin) }
        : { type: "open", dialog: { kind: "reverse", target } };
    case "adjust":
      return {
        type: "open",
        dialog: { kind: "adjust", target, markPx: policy.resolveMark(target.position.coin) },
      };
    case "limit":
      return { type: "open", dialog: { kind: "limit", target } };
    case "trailing":
      return { type: "open", dialog: { kind: "trailing", target } };
    case "tpsl":
      return {
        type: "open",
        dialog: { kind, target, defaultMode: options.tpslDefaultMode },
      };
    case "fixedTpsl":
      return { type: "open", dialog: { kind, target } };
  }
}
