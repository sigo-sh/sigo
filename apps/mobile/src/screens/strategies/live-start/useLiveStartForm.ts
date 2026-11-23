// 开实盘流程的表单（SIGLA-2053）：初始资金与回撤上限的草稿（预填后端给的值）、即时校验、风险确认、提交与没开成的一行原因。
// 校验用 strategy 内核的同一份判定（`liveStartInputCheck`），这里只挑文案。改了资金或回撤上限，风险确认要重勾。
// 所用回测样本偏少（后端判定，SIGLA-2271）时多一项确认，两项都勾上才能开。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { withThousands } from "@sigla/shared-kernel";
import {
  useStartLiveDeployment,
  type LiveStartReport,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { liveStartInputCheck, readStrategyError } from "@sigla/strategy/shell";

import { liveStartFailure } from "./liveStartCopy";

export interface LiveStartForm {
  readonly capital: string;
  readonly setCapital: (value: string) => void;
  readonly capitalError: string | null;
  /** 不挡继续的提醒（当日额度装不下一次开平）。 */
  readonly capitalNote: string | null;
  readonly drawdown: string;
  readonly setDrawdown: (value: string) => void;
  readonly drawdownError: string | null;
  /** 设置步能不能往下走。 */
  readonly valid: boolean;
  readonly ack: boolean;
  readonly toggleAck: () => void;
  /** 所用回测样本偏少：要多勾一项「回测太短、参考价值有限」。 */
  readonly needsSampleAck: boolean;
  readonly sampleAck: boolean;
  readonly toggleSampleAck: () => void;
  /** 要勾的都勾上了，能开。 */
  readonly confirmed: boolean;
  readonly starting: boolean;
  /** 没开成的一行原因。 */
  readonly failure: string | null;
  /** 开实盘；开成了交回部署 id。 */
  readonly submit: (onStarted: (deploymentId: string) => void) => void;
}

export function useLiveStartForm(
  session: StrategyOwnerSession,
  report: LiveStartReport,
): LiveStartForm {
  const { t, i18n } = useLingui();
  const start = useStartLiveDeployment(session);
  const { subject, facts } = report;
  const { config } = subject;
  const [capital, setCapitalDraft] = useState(config.initialCapital);
  const [drawdown, setDrawdownDraft] = useState(subject.maxDrawdownPct);
  const [ack, setAck] = useState(false);
  const [sampleAck, setSampleAck] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const needsSampleAck = facts.backtestSample?.small === true;
  const confirmed = ack && (!needsSampleAck || sampleAck);

  const { funds, drawdownInRange } = liveStartInputCheck(capital, drawdown, config.leverage, {
    availableUsdc: facts.account?.availableUsdc ?? null,
    maxOrderNotionalUsd: facts.bot?.maxOrderNotionalUsd ?? null,
    maxDailyNotionalUsd: facts.bot?.maxDailyNotionalUsd ?? null,
  });
  const capitalError = capitalProblem();
  const capitalNote =
    funds?.dailyNotionalLow === true && facts.bot !== null
      ? i18n._(
          msg({
            message: `A round trip of ${ph({ roundTrip: withThousands(funds.roundTripNotional) })} USD is over your ${ph({ limit: withThousands(facts.bot.maxDailyNotionalUsd) })} USD daily limit. Orders over it are skipped.`,
          }),
        )
      : null;
  const drawdownError = drawdownInRange ? null : t`Enter a percentage between 5 and 90`;

  function capitalProblem(): string | null {
    if (funds === null) return t`Enter an amount above 0`;
    if (funds.insufficientUsdc) return t`More than your available balance`;
    if (funds.orderNotionalExceeded && facts.bot !== null)
      return i18n._(
        msg({
          message: `Initial capital × ${ph({ leverage: config.leverage })} is over your ${ph({ limit: withThousands(facts.bot.maxOrderNotionalUsd) })} USD per-order limit`,
        }),
      );
    return null;
  }

  return {
    capital,
    setCapital: (value) => {
      setCapitalDraft(value);
      setAck(false);
    },
    capitalError,
    capitalNote,
    drawdown,
    setDrawdown: (value) => {
      setDrawdownDraft(value);
      setAck(false);
    },
    drawdownError,
    valid: capitalError === null && drawdownError === null,
    ack,
    toggleAck: () => setAck((checked) => !checked),
    needsSampleAck,
    sampleAck,
    toggleSampleAck: () => setSampleAck((checked) => !checked),
    confirmed,
    starting: start.isPending,
    failure,
    submit: (onStarted) => {
      if (!confirmed || start.isPending) return;
      setFailure(null);
      const from =
        subject.fromDeploymentId === null
          ? { versionId: subject.versionId, runConfigId: subject.runConfigId }
          : { fromDeploymentId: subject.fromDeploymentId };
      void start.mutateAsync({ mode: "live", ...from, capital, maxDrawdownPct: drawdown }).then(
        (deployment) => onStarted(deployment.id),
        (error: unknown) => setFailure(liveStartFailure(i18n, readStrategyError(error))),
      );
    },
  };
}
