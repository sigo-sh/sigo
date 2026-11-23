// 设置页「Trading limits」区（SIGLA-1833，ADR-0218 §2 / §3）：所有者交易策略只读展示 + kill switch。
// Web / 桌面没有调松入口：切闸内自动、调高额度、解除 kill switch 都只在手机（服务端按会话再判一次，这里不给按钮）。
// 拉下 kill switch 三端都能：点下即拒全部新的 bot 写意图，不撤 Hyperliquid 上已挂的单。
// 连过自定义端点时告知「端点上的下单每笔确认，自动档不生效」（稿 `web-bot-trading-limits`，SIGLA-1997，ADR-0241 §5）。
import type { ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { useBotCredentials } from "@sigla/model-access";
import { hasCustomEndpoint } from "@sigla/model-access/shell";
import { withThousands, type MarketDataDemand } from "@sigla/shared-kernel";
import { useSetKillSwitch, useTradingPolicy, type TradingPolicy } from "@sigla/trade-execution";
import { Button } from "@sigla/uikit/ui/button";

import { SettingsSection } from "./SettingsSection";

function Row({ label, value, testId }: { label: string; value: ReactNode; testId: string }) {
  return (
    <div className="text-body flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

function usd(value: string): string {
  return `$${withThousands(value)}`;
}

export function TradingPolicySection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const view = useTradingPolicy(session, demand).data;
  const killSwitch = useSetKillSwitch(session);
  const endpoint = hasCustomEndpoint(useBotCredentials(session, demand).data ?? []);
  if (view === undefined) return null;
  const policy: TradingPolicy = view.policy;
  const stopped = view.killSwitch.engaged;
  const perDay = policy.dailyActionBudget;
  const perMinute = policy.perMinuteActionLimit;
  const usage =
    view.usage === null
      ? null
      : { value: usd(view.usage.dailyNotionalUsd), actions: view.usage.dailyActions };

  return (
    <SettingsSection title={t`Trading limits`} testId="bot-settings-trading-policy">
      <div className="flex items-start justify-between gap-4">
        <span className="flex flex-col gap-0.5">
          <span className="text-body font-medium">{t`Stop bot trading`}</span>
          <span
            className={stopped ? "text-warning text-label" : "text-muted-foreground text-label"}
            data-testid="bot-settings-kill-switch-status"
            data-engaged={stopped}
          >
            {stopped
              ? t`Stopped. No new bot orders, including automatic ones. Resume it on your phone in Bot settings.`
              : t`Blocks every new bot order right away. Orders already on Hyperliquid stay open.`}
          </span>
        </span>
        {!stopped && (
          <Button
            variant="destructive"
            size="regular"
            className="shrink-0"
            loading={killSwitch.isPending}
            onClick={() => killSwitch.mutate(true)}
            data-testid="bot-settings-kill-switch-engage"
          >
            {t`Stop now`}
          </Button>
        )}
      </div>
      {killSwitch.isError && (
        <span role="alert" className="text-destructive text-label">
          {t`Couldn’t reach Sigla. Check your connection and try again.`}
        </span>
      )}
      <div className="flex flex-col gap-1.5">
        <Row
          label={t`Mode`}
          value={policy.mode === "auto" ? t`Auto within limits` : t`Confirm each order`}
          testId="bot-settings-trading-mode"
        />
        <Row
          label={t`Per order`}
          value={usd(policy.maxOrderNotionalUsd)}
          testId="bot-settings-limit-order"
        />
        <Row
          label={t`Per day`}
          value={usd(policy.maxDailyNotionalUsd)}
          testId="bot-settings-limit-daily"
        />
        <Row
          label={t`Daily loss limit`}
          value={usd(policy.maxDailyLossUsd)}
          testId="bot-settings-limit-loss"
        />
        <Row
          label={t`Bot actions`}
          value={i18n._(
            msg({ message: `${ph({ perDay })} per day · ${ph({ perMinute })} per minute` }),
          )}
          testId="bot-settings-limit-actions"
        />
        <Row
          label={t`Price protection`}
          value={`${policy.maxAdverseDeviationPct}%`}
          testId="bot-settings-limit-price"
        />
        <Row
          label={t`Max leverage`}
          value={
            policy.maxLeverage === null ? t`Hyperliquid limit` : `${String(policy.maxLeverage)}x`
          }
          testId="bot-settings-limit-leverage"
        />
        <Row
          label={t`Allowed markets`}
          value={policy.marketAllowlist === null ? t`All` : policy.marketAllowlist.join(", ")}
          testId="bot-settings-limit-markets"
        />
        {usage !== null && (
          <Row
            label={t`Used today`}
            value={
              <>
                {`${usage.value} · `}
                <Plural value={usage.actions} one="# action" other="# actions" />
              </>
            }
            testId="bot-settings-limit-usage"
          />
        )}
      </div>
      {endpoint && (
        <div
          role="note"
          data-testid="bot-settings-custom-endpoint-note"
          className="bg-warning/12 text-warning rounded-control flex gap-2.5 px-3 py-2.5"
        >
          <AlertTriangle className="mt-px size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="text-label text-foreground flex flex-col gap-0.5">
            <span className="text-warning font-medium">
              {t`Custom endpoints: every order needs your confirmation`}
            </span>
            {t`Automatic orders don’t apply to models on a custom endpoint. Later orders in a chat where one replied wait for you too.`}
          </span>
        </div>
      )}
      <p
        className="text-muted-foreground text-label"
        data-testid="bot-settings-trading-policy-note"
      >
        {t`To change these limits, turn on automatic orders, or resume bot trading, use Bot settings on your phone.`}
      </p>
    </SettingsSection>
  );
}
