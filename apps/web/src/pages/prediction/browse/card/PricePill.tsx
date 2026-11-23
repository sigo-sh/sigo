import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import { cn } from "@sigla/uikit";

/**
 * PricePill — Yes/No 侧的只读价格胶囊（照 mockup `PredBuyBtn` 还原形态：涨/跌淡底 + 涨/跌字色、
 * 等宽、圆角 8；`lg` 对应稿的 big=40px，`sm` 对应 mini=28px）。
 *
 * **一处刻意偏离稿子**（记在 PRD 判据 4 / user story 12）：稿写 `Buy Yes 58¢`，此处只写 `Yes 58¢`
 * ——下单是 Phase-2（ADR-0065 决策 8），详情页今天亦只读；承诺一个兑现不了的动词与编造数字同罪。
 * 形态照稿、动词让位（ADR-0061 两轴分治）。
 *
 * 🔴 **`cents` 是可选的，与 `size` 正交**：稿把胶囊分了两档——`mini` 不显价（网格多候选卡的行），
 * 默认档显价（头条横幅的候选行）。两者高度同为 28px ⇒ **不能拿 `size` 兼任「显不显价」的开关**，
 * 绑死它们下一次就得为「sm 但要显价」新开一个 size。
 *
 * ⚠️ 曾经的写法是网格卡那档也显价，理由记作「多候选行不点进详情也要能比价」——**那条理由不成立**：
 * 该行的 `Yes` 价就是同行那个 `%` 本身（`priceToCents(chance)`）、`No` 是它的补数，比不出任何东西。
 * 现已回归稿的 mini 档（闸：`MultiPredictionCard.test.tsx` 那对断言）。
 */
export function PricePill({
  side,
  cents,
  size = "lg",
}: {
  readonly side: "yes" | "no";
  /** 省略 = 稿的 mini 档：只出 `Yes`/`No` 不出价。 */
  readonly cents?: string;
  readonly size?: "lg" | "sm";
}): ReactElement {
  return (
    <div
      className={cn(
        // min-w-0：容器给的是 flex-1 等分宽，内容超宽时须允许收缩（min-width:auto 会改为溢出）
        "rounded-container flex min-w-0 flex-1 items-center justify-center gap-1 font-bold tabular-nums",
        size === "lg" ? "text-body h-10 gap-1.5" : "text-caption h-7",
        // 稿的 mini 档内边距 6px；带价那档留 4px——`Yes 100¢` 在 62px 半轨里得省出这 2px。
        size === "sm" && (cents === undefined ? "px-1.5" : "px-1"),
        // Yes/No 是二元结果非价格方向，恒定不随冷暖轴翻转（ADR-0139 §10）
        side === "yes" ? "bg-outcome-yes/15 text-outcome-yes" : "bg-outcome-no/15 text-outcome-no",
      )}
    >
      <span className="truncate">{side === "yes" ? <Trans>Yes</Trans> : <Trans>No</Trans>}</span>
      {cents !== undefined && <span>{cents}</span>}
    </div>
  );
}
