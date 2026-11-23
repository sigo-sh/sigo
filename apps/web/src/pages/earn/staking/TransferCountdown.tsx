import { Trans } from "@lingui/react/macro";

import { stakingTransferCountdown } from "@sigla/staking/shell";

import { useNow } from "./useNow";

interface TransferCountdownProps {
  readonly completionMs: number;
  /** 已被同额 finalized 配对掉 —— 队列已走完,不再倒计时。 */
  readonly isSettled: boolean;
}

/**
 * 7 天提取队列的倒计时(官方每秒刷)。
 * 「已完成」有两条判据:被配对掉,或本地时间已过 completionMs——任一成立就停表。
 */
export function TransferCountdown({
  completionMs,
  isSettled,
}: TransferCountdownProps): React.ReactElement {
  const now = useNow();
  const countdown = stakingTransferCountdown({ completionMs, isSettled }, now);

  if (countdown === null)
    return (
      <span className="text-muted-foreground">
        <Trans>Completed</Trans>
      </span>
    );
  return <span className="font-mono tabular-nums">{countdown}</span>;
}
