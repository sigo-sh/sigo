/**
 * tradingModePolicy —— 交易模式（保证金模式 + 杠杆）的 per-coin 权威态编排与切换闸门。
 *
 * HL 语义：marginMode / leverage 是「用户账户-交易对」维度的设置，开仓时选定。
 * - `activeAssetData.leverage` 是当前 `(user, coin)` 的权威配置，无持仓时同样返回。
 * - Position / per-coin 缓存只在权威帧未就绪时提供只读占位，不得据此补齐写 payload。
 * 见 HL 官方文档 https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining
 *
 * 本模块纯函数、React-free，供 UI store / 弹窗消费。
 */
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { MarginMode, Position } from "../../domain/entities/Position";
import type { TradingModeSelection } from "../../domain/value-objects/tradingMode";

export type { TradingModeSelection } from "../../domain/value-objects/tradingMode";

/** 全新 coin 首次默认杠杆（HL 文档未规定具体值，取保守默认；消费侧再钳到 maxLeverage）。 */
export const DEFAULT_LEVERAGE = 20;

export interface ResolvedTradingMode extends TradingModeSelection {
  /** true 表示值来自当前 `(user, coin)` 的 HL `activeAssetData`。 */
  readonly isAuthoritative: boolean;
}

export interface ResolveTradingModeInput {
  readonly market: PerpMarket;
  /** `activeAssetData.leverage`，当前用户与 coin 的最新权威配置。 */
  readonly authoritative?: TradingModeSelection;
  /** 该 coin 的持仓（若有）；权威帧未就绪时的只读占位。 */
  readonly position?: Position;
  /** per-coin 持久化的 UI 选择；权威帧未就绪时的只读占位。 */
  readonly cached?: TradingModeSelection;
}

/** margin mode 不可切换的结构性原因（HL 约束）。 */
export type MarginModeSwitchBlock = "onlyIsolated" | "hasPosition";

export interface AssessMarginModeSwitchInput {
  readonly market: PerpMarket;
  /** 该 coin 的持仓（若有）。 */
  readonly position?: Position | undefined;
}

export interface MarginModeSwitchAssessment {
  readonly disabled: boolean;
  readonly reason: MarginModeSwitchBlock | null;
}

/**
 * 判定某 coin 的 margin mode 是否可切换。
 * HL：margin mode 开仓时选定，有持仓时不可改；onlyIsolated market 锁死 isolated。
 * 挂单不阻塞切换，HL 接受切换且保留原挂单。
 */
export function assessMarginModeSwitch(
  input: AssessMarginModeSwitchInput,
): MarginModeSwitchAssessment {
  const { market, position } = input;
  if (market.onlyIsolated) return { disabled: true, reason: "onlyIsolated" };
  if (position !== undefined && !position.isFlat) return { disabled: true, reason: "hasPosition" };
  return { disabled: false, reason: null };
}

function clampLeverage(lev: number, maxLeverage: number): number {
  if (lev < 1) return 1;
  if (lev > maxLeverage) return maxLeverage;
  return lev;
}

/** 解析某 coin 当前应展示/采用的权威 marginMode + leverage。 */
export function resolveTradingMode(input: ResolveTradingModeInput): ResolvedTradingMode {
  const { market, position } = input;
  // activeAssetData 是 per-coin 配置权威源；未就绪时才用持仓 / 缓存提供只读占位。
  const base: TradingModeSelection =
    input.authoritative ??
    (position !== undefined && !position.isFlat
      ? { leverage: position.leverage, marginMode: position.marginMode }
      : (input.cached ?? { leverage: DEFAULT_LEVERAGE, marginMode: "cross" }));
  // onlyIsolated market 不允许 cross，强制 isolated。
  const marginMode: MarginMode = market.onlyIsolated ? "isolated" : base.marginMode;
  return {
    leverage: clampLeverage(base.leverage, market.maxLeverage),
    marginMode,
    isAuthoritative: input.authoritative !== undefined,
  };
}
