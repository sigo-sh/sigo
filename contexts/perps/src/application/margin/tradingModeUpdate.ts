import type { MarginMode } from "../../domain/entities/Position";
import type { TradingModeSelection } from "../../domain/value-objects/tradingMode";

export type TradingModeUpdateCommand =
  | { readonly kind: "leverage"; readonly leverage: number }
  | { readonly kind: "marginMode"; readonly marginMode: MarginMode };

/** 同一命令 = 同维度同目标值（在飞去重的判据：只有同一命令才能共用一次提交的回执）。 */
export function isSameTradingModeCommand(
  a: TradingModeUpdateCommand,
  b: TradingModeUpdateCommand,
): boolean {
  if (a.kind === "leverage") return b.kind === "leverage" && a.leverage === b.leverage;
  return b.kind === "marginMode" && a.marginMode === b.marginMode;
}

export interface TradingModeUpdateRequest {
  readonly isCross: boolean;
  readonly leverage: number;
}

export interface TradingModeUpdatePlan {
  readonly selection: TradingModeSelection;
  readonly request: TradingModeUpdateRequest;
}

/** 用 HL 权威态补齐未编辑维度；权威态未就绪时不得猜测写 payload。 */
export function planTradingModeUpdate(
  authoritative: TradingModeSelection | undefined,
  command: TradingModeUpdateCommand,
): TradingModeUpdatePlan {
  if (!authoritative) throw new Error("Authoritative trading mode not ready");
  const selection: TradingModeSelection =
    command.kind === "leverage"
      ? { ...authoritative, leverage: command.leverage }
      : { ...authoritative, marginMode: command.marginMode };
  return {
    selection,
    request: { isCross: selection.marginMode === "cross", leverage: selection.leverage },
  };
}

/**
 * 未确认的写是否已被权威态收敛到目标（纯）。
 * 权威源只认 `(user, coin)` 的 `activeAssetData.leverage` 投影——不得拿本地 selection 或
 * 旧 Position 猜测结果。权威态未就绪时一律未收敛（宁可继续禁用，也不放行盲重试）。
 */
export function isTradingModeSettled(
  target: TradingModeSelection,
  authoritative: TradingModeSelection | undefined,
): boolean {
  if (!authoritative) return false;
  return (
    authoritative.leverage === target.leverage && authoritative.marginMode === target.marginMode
  );
}
