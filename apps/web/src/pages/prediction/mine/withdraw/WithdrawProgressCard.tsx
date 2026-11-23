/**
 * WithdrawProgressCard — 提现的分阶段进度：签名中 → 上链中 → 已完成 / 失败。
 *
 * 🔴 **进度来自持久化的在途记录、渲染期派生** ⇒ 关掉弹窗再打开它还在（一笔不可逆的资金移动关窗即
 * 失联，意味着用户只能去区块浏览器自己猜）。本组件是纯展示，不持有任何状态。
 *
 * 🔴 **失败态下不残留任何看起来能用的地址**：那个提现地址只为上一次的目的地配置，重试要重新申请
 * ——把它显示出来会诱使用户手动往一个已作废的地址转钱。
 *
 * **两种视觉角色**（由相位决定，对齐 `WithdrawDialogBody` 的用法）：
 * - `completed` = **表单上方的成功横幅**：紧凑左对齐 + subtle 背景，**无 border**（弹窗本身已是 panel，
 *   再套一个描边盒子 = 卡中卡，丑）。
 * - 其余（signing/submitting/bridging/failed）= **弹窗唯一内容**：居中、无边框、图标进柔和圆底，
 *   读作「设计过的状态」而不是「悬浮在空档里的报警盒」。
 */
import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";

import type { WithdrawalPhase, WithdrawalRecord } from "@sigla/prediction";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { classifyWithdrawalFailure } from "./withdrawalFailureReason";

/** Polygon 区块浏览器——用户自己核对那笔转账的去处。 */
const POLYGONSCAN_TX = "https://polygonscan.com/tx/";

export function WithdrawProgressCard({
  phase,
  record,
  error,
  onDismiss,
}: {
  readonly phase: WithdrawalPhase;
  readonly record: WithdrawalRecord | undefined;
  readonly error: Error | null;
  readonly onDismiss: () => void;
}): ReactElement | null {
  if (phase === "idle") return null;

  // —— 成功横幅（住表单上方）：无 border，subtle 背景把它与下方表单软性分隔。 ——
  if (phase === "completed") {
    return (
      <div
        className="bg-fill-2/60 rounded-container flex flex-col gap-2 p-3.5"
        data-testid="prediction-withdraw-progress"
      >
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="text-chart-5 size-[18px] shrink-0" />
          <span className="text-foreground text-body flex-1 font-bold">
            <Trans>Withdrawal sent</Trans>
          </span>
          <Button type="button" variant="ghost" size="small" onClick={onDismiss}>
            <Trans>Dismiss</Trans>
          </Button>
        </div>
        <p className="text-muted-foreground text-label m-0 leading-normal">
          <Trans>
            {record?.amountPusd ?? "—"} pUSD left your Polymarket account and is on its way to{" "}
            {record?.symbol ?? "—"}.
          </Trans>
        </p>
        <TxHashLink txHash={record?.txHash ?? null} />
      </div>
    );
  }

  // —— 弹窗唯一内容（pending / failed）：居中、无边框、图标进柔和圆底。 ——
  const failed = phase === "failed";
  // 🔴 已出账的失败 = 真·坏事；未出账 = 只是没成、钱还在（决策 = 有没有 txHash）。
  const alreadySent = failed && record?.txHash != null;

  return (
    <div
      className="flex flex-col items-center gap-4 px-2 text-center"
      data-testid="prediction-withdraw-progress"
    >
      <div
        className={cn(
          "flex size-12 items-center justify-center rounded-full",
          alreadySent ? "bg-destructive/10" : "bg-fill-2",
        )}
      >
        {failed ? (
          <AlertTriangle
            className={cn(
              "size-[22px]",
              alreadySent ? "text-destructive" : "text-muted-foreground",
            )}
          />
        ) : (
          <Loader2 className="text-muted-foreground size-[22px] animate-spin" />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-foreground text-title font-bold">
          <StatusTitle phase={phase} />
        </span>
        <p className="text-muted-foreground text-label m-0 max-w-[300px] leading-relaxed">
          <StatusBody
            phase={phase}
            symbol={record?.symbol ?? null}
            error={error}
            alreadySent={alreadySent}
          />
        </p>
      </div>

      <TxHashLink txHash={record?.txHash ?? null} />

      {/* 未出账的失败可原地重试（= 重新申请地址）；已出账的失败不给重试按钮（重来会再提一笔）。 */}
      {failed && !alreadySent && (
        <Button type="button" variant="secondary" size="small" onClick={onDismiss}>
          <Trans>Try again</Trans>
        </Button>
      )}
    </div>
  );
}

/** 各相位的标题——用户要知道现在卡在哪一步。 */
function StatusTitle({ phase }: { readonly phase: WithdrawalPhase }): ReactElement {
  if (phase === "signing") return <Trans>Confirm in your wallet</Trans>;
  if (phase === "submitting") return <Trans>Sending funds</Trans>;
  if (phase === "bridging") return <Trans>Bridging to your chain</Trans>;
  return <Trans>Withdrawal failed</Trans>;
}

function StatusBody({
  phase,
  symbol,
  error,
  alreadySent,
}: {
  readonly phase: WithdrawalPhase;
  readonly symbol: string | null;
  readonly error: Error | null;
  readonly alreadySent: boolean;
}): ReactElement {
  if (phase === "signing") {
    // 唯一的一次签名——说清楚它是什么，别让用户以为要授权什么别的东西。
    return (
      <Trans>
        One signature moves the funds out of your Polymarket account. Nothing has moved yet.
      </Trans>
    );
  }
  if (phase === "submitting") {
    // 上链完成的权威事实是**回执**，不是余额变化。
    return <Trans>Waiting for the transfer to confirm on Polygon.</Trans>;
  }
  if (phase === "bridging") {
    // 🔴 钱已离开账户 ⇒ 说清「已经走了，正在换币并送往目标链」，别再说「还没动」。
    return (
      <Trans>
        Your funds left your Polymarket account and are being swapped to {symbol ?? "—"} and sent to
        your address.
      </Trans>
    );
  }
  // —— failed ——
  if (alreadySent) {
    // 桥在途失败：钱已经出去了，给 txHash 与去链上核对的出路，别撒谎说「什么都没发生」。
    return (
      <Trans>
        Your funds left your Polymarket account but the bridge reported a failure. Check the
        transaction below and contact Polymarket support — don&apos;t withdraw again yet.
      </Trans>
    );
  }
  // 🔴 **绝不灌原始 error.message**（viem 串是给开发者的）——按类目说人话。
  switch (classifyWithdrawalFailure(error)) {
    case "rejected":
      return (
        <Trans>
          You declined the request in your wallet. Nothing was sent — your balance is unchanged.
        </Trans>
      );
    case "timeout":
      return (
        <Trans>
          Your wallet took too long to respond. Nothing was sent — your balance is unchanged.
        </Trans>
      );
    case "unknown":
      return <Trans>Nothing was sent — your balance is unchanged.</Trans>;
  }
}

/** Polygon 交易哈希——**可跳区块浏览器**，用户自己核对。没有哈希就不渲（不占位）。 */
function TxHashLink({ txHash }: { readonly txHash: string | null }): ReactElement | null {
  if (txHash === null) return null;
  return (
    <a
      href={`${POLYGONSCAN_TX}${txHash}`}
      target="_blank"
      rel="noreferrer"
      data-testid="prediction-withdraw-tx"
      className="text-muted-foreground hover:text-foreground text-label inline-flex items-center gap-1.5 font-mono font-medium break-all"
    >
      {txHash}
      <ExternalLink className="size-[13px] shrink-0" />
    </a>
  );
}
