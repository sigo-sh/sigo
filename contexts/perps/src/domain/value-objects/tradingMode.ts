import type { MarginMode } from "../entities/Position";

export interface TradingModeSelection {
  readonly leverage: number;
  readonly marginMode: MarginMode;
}
