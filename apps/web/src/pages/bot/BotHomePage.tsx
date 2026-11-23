// Bot 首页路由页（SIGLA-1815）：按 `useBotTab` 的八态分流；未登录 → 可浏览的访客首页（SIGLA-1952）；对话态里 bot 列表为空 → 空态，否则首页。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";

import type { KeyFailure } from "@sigla/agent-tooling";
import { useBots, useResumePendingBotIntent, type BotOwnerSession } from "@sigla/bot";
import { TEMPLATE_INSTANTIATION_CLIENT } from "@sigla/routines/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { PageHeader } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { useBotTab } from "@/platform/bot/useBotTab";

import { BotFormDialog } from "./BotFormDialog";
import { BotEmptyState } from "./home/BotEmptyState";
import { BotGuestHome } from "./home/BotGuestHome";
import { BotHomeView } from "./home/BotHomeView";
import {
  BotAccessErrorView,
  BotHomeSkeleton,
  BotLoadingView,
  BotPausedView,
} from "./home/BotTabGates";
import { useTemplateCopy } from "./useTemplateCopy";

export function BotHomePage() {
  const tab = useBotTab(ACTIVE_MARKET_DATA_DEMAND);
  const { state, session } = tab;
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="bot-page">
      <PageHeader
        title={t`Bot`}
        actions={
          <Button asChild variant="ghost" size="small" className="text-muted-foreground">
            <Link to="/$locale/bot/settings" params={{ locale }}>
              {t`Bot settings`}
            </Link>
          </Button>
        }
      />
      {(() => {
        switch (state.kind) {
          case "loading":
            return <BotLoadingView />;
          // web 只有扫码配对登录，没有「观察账户 / 原生签名」态；这些态一律按未登录：可浏览，发送时才登录（SIGLA-1952）
          case "guest":
          case "signIn":
          case "unavailable":
            return <BotGuestHome />;
          case "accessError":
            return <BotAccessErrorView onRetry={tab.retry} accessFailure={tab.accessFailure} />;
          case "paused":
            return <BotPausedView onRetry={tab.retry} />;
          case "chat":
            return session === null ? null : (
              <BotBody session={session} keyFailures={state.keyFailures} />
            );
        }
      })()}
    </main>
  );
}

function BotBody({
  session,
  keyFailures,
}: {
  readonly session: BotOwnerSession;
  readonly keyFailures: readonly KeyFailure[] | null;
}) {
  const { t } = useLingui();
  const bots = useBots(session, ACTIVE_MARKET_DATA_DEMAND);
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  // 未登录时被登录门拦下的发送 / 启用模板：列表到手后补执行
  // 只认后台对账完的列表：快照里的 bot 可能已被删，不能拿它决定把草稿发给谁（ADR-0240）
  // web 没有 Ask Bot 入口（SIGLA-2080 只在 mobile），不声明 ask：取到也不该当「发消息」自动发出，留给能处理的入口
  const { resuming } = useResumePendingBotIntent({
    session,
    bots: bots.fetchStatus === "idle" ? bots.data : undefined,
    kinds: ["send", "template"],
    templateCopy: useTemplateCopy(),
    templateClient: TEMPLATE_INSTANTIATION_CLIENT,
    open: (botId, draft) =>
      void navigate({
        to: "/$locale/bot/$botId",
        params: { locale, botId },
        search: {
          ...(draft === undefined ? {} : { draft: draft.text }),
          ...(draft?.send === true ? { send: true as const } : {}),
        },
      }),
    onFailed: () => toast.error(t`Couldn’t create the bot. Please try again.`),
  });
  if (bots.data === undefined || resuming) {
    return bots.isError ? (
      <div
        className="flex flex-1 flex-col items-center justify-center gap-3 p-6"
        data-testid="bot-list-error"
      >
        <p className="text-muted-foreground text-body-lg">
          {t`Couldn’t load your bots. Check your connection and try again.`}
        </p>
        <Button variant="outline" onClick={() => void bots.refetch()}>
          {t`Try again`}
        </Button>
      </div>
    ) : (
      <BotHomeSkeleton />
    );
  }
  return (
    <>
      {bots.isError && (
        // 有列表（快照或上次的）但这次没刷上：内容留在原地，只说一句
        <div
          className="text-muted-foreground text-body flex items-center justify-center gap-3 px-6 pt-3"
          data-testid="bot-list-stale"
        >
          <span>{t`Couldn’t load your bots. Check your connection and try again.`}</span>
          <Button variant="ghost" size="small" onClick={() => void bots.refetch()}>
            {t`Try again`}
          </Button>
        </div>
      )}
      {bots.data.length === 0 ? (
        <BotEmptyState session={session} onCreate={() => setCreating(true)} />
      ) : (
        <BotHomeView bots={bots.data} keyFailures={keyFailures} />
      )}
      <BotFormDialog
        session={session}
        open={creating}
        onOpenChange={setCreating}
        onSaved={(botId) => void navigate({ to: "/$locale/bot/$botId", params: { locale, botId } })}
      />
    </>
  );
}
