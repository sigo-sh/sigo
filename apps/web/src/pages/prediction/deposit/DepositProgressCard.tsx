/**
 * DepositProgressCard — 充值进度 / 到账确认 / 失败告知。
 *
 * 🔴 **「完成」只由 `credited` 说了算**（= 链上 pUSD 余额涨了）。`/status` 说 COMPLETED 时我们只敢说
 * 「桥走完了，正在入账」——因为它的腿终点是 **USDC.e 不是 pUSD**，包装那步不在它里头
 * （findings §9.5）。把 `bridged` 渲成「充值完成」就是在包装步失败时对用户撒谎。
 *
 * 处理时长随源链和资产变化；只渲染真实阶段，不从单次实测外推静态 ETA。
 */
import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";

import type { DepositPhase } from "@sigla/prediction";
import { Button } from "@sigla/uikit/ui/button";

export function DepositProgressCard({
  phase,
  onAcknowledge,
}: {
  readonly phase: DepositPhase;
  readonly onAcknowledge: () => void;
}): ReactElement | null {
  // 无在途充值 → 什么都不渲（页面保持干净）。
  if (phase === "idle") return null;

  if (phase === "credited") {
    return (
      <div className="border-border bg-card rounded-container flex items-center gap-2.5 border p-4">
        <CheckCircle2 className="text-chart-5 size-[18px] shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-foreground text-body font-bold">
            <Trans>Funds credited</Trans>
          </span>
          {/* 诚实：钱**到账了**是真的；「能不能立刻下单」是另一回事（Phase-2b）——不许混成一句。 */}
          <span className="text-muted-foreground text-label">
            <Trans>Your pUSD balance is updated. Sigla can&apos;t place orders yet.</Trans>
          </span>
        </div>
        <Button type="button" variant="ghost" size="small" onClick={onAcknowledge}>
          <Trans>Dismiss</Trans>
        </Button>
      </div>
    );
  }

  if (phase === "failed") {
    return (
      <div className="border-border bg-card rounded-container flex items-center gap-2.5 border p-4">
        <AlertTriangle className="text-muted-foreground size-[18px] shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-foreground text-body font-bold">
            <Trans>Transfer failed</Trans>
          </span>
          {/* 明确告知 + 给出路（PRD user story 18：不让用户无限等待）。 */}
          <span className="text-muted-foreground text-label">
            <Trans>
              The bridge reported a failure. Your funds weren&apos;t credited — contact Polymarket
              support with your transaction hash.
            </Trans>
          </span>
        </div>
        <Button type="button" variant="ghost" size="small" onClick={onAcknowledge}>
          <Trans>Dismiss</Trans>
        </Button>
      </div>
    );
  }

  return (
    <div className="border-border bg-card rounded-container flex items-center gap-2.5 border p-4">
      <Loader2 className="text-muted-foreground size-[18px] shrink-0 animate-spin" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-foreground text-body font-bold">
          <Trans>Deposit in progress</Trans>
        </span>
        <span className="text-muted-foreground text-label">
          {phase === "bridging" ? (
            <Trans>We detected your transfer. The bridge is processing it.</Trans>
          ) : (
            // 🔴 `bridged` ≠ 完成：桥走完了，但 pUSD 还没出现在账户上。
            <Trans>The bridge finished. Waiting for your pUSD balance to update.</Trans>
          )}
        </span>
      </div>
    </div>
  );
}
