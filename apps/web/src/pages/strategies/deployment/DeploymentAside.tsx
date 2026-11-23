// 部署页侧栏（SIGLA-1882，稿 `web-deployment`；2026-11-18 策略 UI 评审第 1 批）：运行配置与费用 / 资金费合成一个 uikit Panel「Setup」
//（初始资金 · 回撤上限与触发权益 · 下一根收盘 · 通知 · 费用（实盘 HL 费 / builder 费分列，模拟给合计）· 资金费）。模式、市场、杠杆
// 已在页头、版本在出处行，不重复；引擎版本收起（引擎更新在 Events 里）；「与回测的口径差」并进 Performance 的 ⓘ。
import type { ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatChartDate, formatClockTime, formatOfficialQuote } from "@sigla/shared-kernel";
import type { Deployment, DeploymentAccount, DeploymentStanding } from "@sigla/strategy";
import { nextCandleCloseOf, totalFees } from "@sigla/strategy/shell";
import { cn, Panel } from "@sigla/uikit";

import { pnlTone, signedQuote } from "@/platform/strategy/strategyDisplay";

import { capLabel } from "./deploymentCopy";

function Row({
  label,
  children,
  tone,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
  readonly tone?: string;
}) {
  return (
    <div className="text-label px-panel-p flex items-center justify-between gap-3 py-1.75">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("m-0 min-w-0 truncate text-right", tone)}>{children}</dd>
    </div>
  );
}

/** 两个时刻是不是本地同一天。 */
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export function DeploymentAside({
  deployment,
  account,
  standing,
  now,
}: {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly standing: DeploymentStanding;
  /** 打开页面的时刻（算下一根收盘）。 */
  readonly now: number;
}) {
  const { t, i18n } = useLingui();
  const live = deployment.mode === "live";
  const { config, maxDrawdownPct } = deployment;
  // 下一根收盘：今天之内「Today, 19:00」，跨天带日期；不在运行为「—」
  const close = nextCandleCloseOf(deployment.status === "running" ? config.interval : null, now);
  const fees = totalFees(account.fees.hl, account.fees.builder);
  const nextClose =
    close === null
      ? "—"
      : sameDay(close, now)
        ? i18n._(msg({ message: `Today, ${ph({ time: formatClockTime(close, i18n.locale) })}` }))
        : formatChartDate(close, i18n.locale, { withTime: true });
  return (
    <aside className="flex min-w-0 flex-col gap-4" data-testid="deployment-aside">
      <Panel flush title={t`Setup`} data-testid="deployment-setup">
        <dl className="m-0 flex flex-col py-1.5">
          <Row label={t`Initial capital`}>
            {`${formatOfficialQuote(config.initialCapital)} USDC`}
          </Row>
          <Row label={t`Drawdown cap`}>
            {maxDrawdownPct === null
              ? t`No cap`
              : standing.stopEquity === null
                ? `${capLabel(maxDrawdownPct)}%`
                : i18n._(
                    msg({
                      message: `${ph({ cap: capLabel(maxDrawdownPct) })}% · stops at ${ph({ stop: formatOfficialQuote(standing.stopEquity) })}`,
                    }),
                  )}
          </Row>
          <Row label={t`Next close`}>{nextClose}</Row>
          <Row label={t`Notifications`}>{deployment.muted ? t`Muted` : t`On`}</Row>
          {live ? (
            <>
              <Row
                label={t`Hyperliquid fees`}
              >{`${formatOfficialQuote(account.fees.hl)} USDC`}</Row>
              <Row label={t`Builder fees`}>
                {`${formatOfficialQuote(account.fees.builder)} USDC`}
              </Row>
            </>
          ) : (
            <Row label={t`Fees`}>{`${formatOfficialQuote(fees)} USDC`}</Row>
          )}
          <Row label={t`Funding`} tone={pnlTone(account.funding)}>
            {`${signedQuote(account.funding)} USDC`}
          </Row>
        </dl>
      </Panel>
    </aside>
  );
}
