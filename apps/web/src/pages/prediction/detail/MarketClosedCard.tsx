import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Check, Hourglass } from "lucide-react";

import type { MarketLifecycle } from "@sigla/prediction";

/**
 * MarketClosedCard —— 盘已终结时**顶替下单票据**的侧栏卡（ADR-0065 Addendum 11）。
 *
 * 三种 kind（updown / binary / multi）**共用这一张**——官网实拍三页同构：✓ + `Outcome: {赢家 label}`
 * + 副标题（选中腿的标识）。`label` 一律来自赢家 token 自己（`70k` / `Yes` / `Up` 都出现过），
 * **不硬编码 Yes/No**（CONTEXT §isYesNo：靠 index / 靠名字猜侧 = 静默指错方向）。
 *
 * 两个变体由 `lifecycle.phase` 定：
 * - `resolved`           结果已定 → ✓ + Outcome
 * - `awaitingResolution` 交易已终结、结果未落地 → 沙漏 + 等待文案（**不给票据**：此时下单必被拒）
 *
 * 赢家判不出（平局 / 50-50 裁决 / 缺价）→ Outcome 显 `—`，**不猜任何一方赢**。
 */
export function MarketClosedCard({
  lifecycle,
  subtitle,
}: {
  readonly lifecycle: Exclude<MarketLifecycle, { phase: "open" }>;
  /** 选中腿的标识（multi = 候选名，updown = 窗口区间）；与页面 h1 重复时传 `null` 省略。 */
  readonly subtitle: string | null;
}): ReactElement {
  const resolved = lifecycle.phase === "resolved";

  return (
    /*
     * 尺寸照官网那张卡（实拍对齐）：**实心**圆盘 + 反色勾、结论词 20px、上下厚留白。
     * 之前是 44px 淡 tint + 15px 词 + p-6 —— 同样的信息量却显得扁，因为这张卡在侧栏是**独任**的
     * （它顶替了整张下单票据），四周没有别的块撑高度，留白不给够就只剩薄薄一条。
     */
    <section
      className="bg-card border-border rounded-container flex flex-col items-center gap-4 border px-6 py-10 text-center"
      data-testid="market-closed-card"
    >
      <span
        className="bg-primary text-primary-foreground flex size-12 items-center justify-center rounded-full"
        aria-hidden="true"
      >
        {resolved ? <Check size={26} strokeWidth={3} /> : <Hourglass size={24} strokeWidth={2.4} />}
      </span>
      <span
        className="text-primary text-headline leading-tight font-bold"
        data-testid="market-closed-outcome"
      >
        {resolved ? (
          <Trans>Outcome: {lifecycle.winner?.label ?? "—"}</Trans>
        ) : (
          <Trans>Trading closed</Trans>
        )}
      </span>
      {subtitle !== null && (
        <span className="text-muted-foreground text-body max-w-[240px] leading-relaxed">
          {subtitle}
        </span>
      )}
      {!resolved && (
        <span className="text-muted-foreground text-body max-w-[240px] leading-relaxed">
          <Trans>This market is awaiting its final result.</Trans>
        </span>
      )}
    </section>
  );
}
