// Bot 设置页（SIGLA-1815，稿 `web-bot-settings`，路由 `/{locale}/bot/settings`）。
// 所有者级设置的总入口：交易授权 · 连接入口（SIGLA-2390）· 技能入口（SIGLA-2480）· 交易限额（SIGLA-1833，只读 + kill switch）· 画像 · 用量 · 每日额度 · 模型（自带 key，
// SIGLA-1991）· 危险区。入口判定与 Bot 页同一份（`useBotTab`）：未登录 → 登录 CTA；`/me` 失败 / 维护中 → 重试；对话态进设置体。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { SkillsEntrySection } from "@/pages/bot/settings/skills/SkillsEntrySection";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { BotAccessDevDiagnosis } from "@/platform/bot/dev/BotAccessDevDiagnosis";
import { useBotTab } from "@/platform/bot/useBotTab";

import { ComputerSection } from "./ComputerSection";
import { DelegationSection } from "./DelegationSection";
import { ExecutionSection } from "./ExecutionSection";
import { ModelsSection } from "./models/ModelsSection";
import { OwnerSection } from "./OwnerSection";
import { ProfileSection } from "./ProfileSection";
import { QuotaSection } from "./QuotaSection";
import { TradingPolicySection } from "./TradingPolicySection";
import { UsageSection } from "./UsageSection";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

export function BotSettingsPage() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const tab = useBotTab(DEMAND);

  return (
    <SettingsTemplate title={t`Bot settings`} data-testid="bot-settings-page">
      <Link
        to="/$locale/bot"
        params={{ locale }}
        className="text-muted-foreground hover:text-foreground text-label flex w-fit items-center gap-1"
      >
        <ChevronLeft className="size-3.5" aria-hidden="true" />
        {t`Bot`}
      </Link>
      <p className="text-muted-foreground text-body-lg">
        {t`Usage and models are shared by all your bots. Profile is what they know about you.`}
      </p>
      <BotSettingsGate tab={tab} render={(session) => <SettingsSections session={session} />} />
    </SettingsTemplate>
  );
}

/** Bot 设置类页面的入口判定（设置页与「连接」页共用）：未登录 / 失败 / 维护中出提示，对话态才渲染页体。 */
export function BotSettingsGate({
  tab,
  render,
}: {
  readonly tab: ReturnType<typeof useBotTab>;
  readonly render: (session: BotOwnerSession) => React.ReactNode;
}) {
  const { t } = useLingui();
  const openLogin = useOpenLoginDialog();
  const { state, session, retry, accessFailure } = tab;

  switch (state.kind) {
    case "loading":
      return (
        <div className="flex flex-col gap-4" data-testid="bot-settings-loading">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      );
    case "guest":
    case "signIn":
    case "unavailable":
      return (
        <StateNotice
          testId="bot-settings-guest"
          message={t`Log in to manage your bots and API keys.`}
          action={
            <Button variant="primary" onClick={() => openLogin()}>
              {t`Log in`}
            </Button>
          }
        />
      );
    case "accessError":
      return (
        <StateNotice
          testId="bot-settings-error"
          message={t`Couldn’t reach Bot. Check your connection and try again.`}
          action={
            <>
              <Button variant="secondary" onClick={retry}>
                {t`Retry`}
              </Button>
              <BotAccessDevDiagnosis failure={accessFailure} />
            </>
          }
        />
      );
    case "paused":
      return (
        <StateNotice
          testId="bot-settings-maintenance"
          message={t`Bot is under maintenance. Please try again later.`}
          action={
            <Button variant="secondary" onClick={retry}>
              {t`Retry`}
            </Button>
          }
        />
      );
    case "chat":
      // 会话在这一态恒有；兜底只为类型收窄
      return session === null ? null : render(session);
  }
}

function SettingsSections({ session }: { readonly session: BotOwnerSession }) {
  return (
    <>
      <DelegationSection session={session} demand={DEMAND} />
      <SkillsEntrySection />
      <TradingPolicySection session={session} demand={DEMAND} />
      <ProfileSection session={session} demand={DEMAND} />
      <UsageSection session={session} demand={DEMAND} />
      <ExecutionSection session={session} demand={DEMAND} />
      <ComputerSection session={session} demand={DEMAND} />
      <QuotaSection session={session} demand={DEMAND} />
      <ModelsSection session={session} demand={DEMAND} />
      <OwnerSection session={session} demand={DEMAND} />
    </>
  );
}

function StateNotice({
  message,
  action,
  testId,
}: {
  readonly message: string;
  readonly action: React.ReactNode;
  readonly testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="border-border rounded-container flex flex-col items-center gap-4 border p-8 text-center"
    >
      <p className="text-muted-foreground text-body-lg">{message}</p>
      {action}
    </div>
  );
}
