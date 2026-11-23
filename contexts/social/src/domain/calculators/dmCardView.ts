// 分享卡片的派生数值（SIGLA-2145）：名义价值、总 token 数、带符号收益率等。
// 公式住这里，壳只负责格式化（ADR-0132 / 铁律 3）。输入输出都是十进制字符串或整数，不经过 Number 中转。
import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import type { DmCard } from "../dm/dmCard";

export interface DmCardDerived {
  /** order：size × price（市价触发单无真实限价 → null）。 */
  readonly notional: string | null;
  /** bot_run：inputTokens + outputTokens。 */
  readonly totalTokens: number | null;
  /** position：带符号的 ROE 百分比（不含 `%`）；mark 未到 → null。 */
  readonly roeSignedPct: string | null;
}

function decimalOrNull(value: NumericInput | null): string | null {
  if (value === null) return null;
  const parsed = safeBN(value);
  return parsed.isFinite() ? parsed.toFixed() : null;
}

export function dmCardDerivedOf(card: DmCard): DmCardDerived {
  const payload = card.payload;
  switch (payload.kind) {
    case "order": {
      if (payload.price === null) return { notional: null, totalTokens: null, roeSignedPct: null };
      const notional = safeBN(payload.size).multipliedBy(safeBN(payload.price));
      return {
        notional: notional.isFinite() ? notional.toFixed() : null,
        totalTokens: null,
        roeSignedPct: null,
      };
    }
    case "bot_run": {
      const total = payload.inputTokens + payload.outputTokens;
      return {
        notional: null,
        totalTokens: Number.isSafeInteger(total) ? total : null,
        roeSignedPct: null,
      };
    }
    case "position": {
      const roe = decimalOrNull(payload.roePct);
      return {
        notional: null,
        totalTokens: null,
        roeSignedPct: roe === null ? null : safeBN(roe).isPositive() ? `+${roe}` : roe,
      };
    }
    case "strategy":
    case "market":
      return { notional: null, totalTokens: null, roeSignedPct: null };
  }
}
