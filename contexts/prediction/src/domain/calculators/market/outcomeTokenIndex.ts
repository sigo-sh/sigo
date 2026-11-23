import type { PredictionEvent } from "../../entities/PredictionEvent";

/** 一个 outcome token 的定侧原料。 */
export interface OutcomeTokenMeta {
  /** 该侧标签（`"Yes"`/`"Down"`/队名…），原样不译。 */
  readonly label: string;
  /** 同 market 的对手 token（净额相减的另一半）；非二元 market → null。 */
  readonly oppositeTokenId: string | null;
  /** 该 token 在它自己那条腿内的位次（只服务壳的取色）。 */
  readonly sideIndex: number;
  /**
   * 该 token 所属 market 是否 `isYesNo`（canonical side 恰为 `{yes,no}`）。
   * ADR-0139 §10：isYesNo 家族是二元结果非价格方向，壳据此决定固定色（Yes/No）
   * 还是跟随冷暖轴（Up/Down）——不看 `sideIndex`，也不猜 `label`。
   */
  readonly isYesNo: boolean;
}

/** `tokenId → meta`。只覆盖建表时那个 event。 */
export type OutcomeTokenIndex = ReadonlyMap<string, OutcomeTokenMeta>;

/** 用当前 event 的 markets 建定侧映射表。 */
export function buildOutcomeTokenIndex(event: PredictionEvent): OutcomeTokenIndex {
  const index = new Map<string, OutcomeTokenMeta>();

  for (const market of event.markets) {
    for (const [sideIndex, token] of market.tokens.entries()) {
      index.set(token.clobTokenId, {
        label: token.label,
        sideIndex,
        isYesNo: market.isYesNo,
        oppositeTokenId:
          market.tokens.length === 2
            ? (market.tokens.find((other) => other.clobTokenId !== token.clobTokenId)
                ?.clobTokenId ?? null)
            : null,
      });
    }
  }

  return index;
}
