// 直接编辑规则的页面（SIG-210）——`/{locale}/strategies/{scriptId}/edit`，策略页 How it trades → Edit rules。编辑的是最新版本；纯代码版本
// 没有规则可改，回策略页（转写成规则走 Bot）。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useStrategy, useStrategyVersion, type StrategyOwnerSession } from "@sigla/strategy";
import { PageHeader } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";

import { StrategyErrorView, StrategyGuestView, StrategyLoadingView } from "../../StrategyChrome";
import { RuleEditor } from "./RuleEditor";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function Header({ scriptId }: { readonly scriptId: string }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <div className="bg-card sticky top-0 z-5">
      <PageHeader
        leading={
          <Button asChild variant="ghost" size="small" iconOnly>
            <Link
              to="/$locale/strategies/$scriptId"
              params={{ locale, scriptId }}
              aria-label={t`Back to strategy`}
            >
              <ChevronLeft aria-hidden="true" />
            </Link>
          </Button>
        }
        title={t`Edit rules`}
      />
    </div>
  );
}

function CodeOnlyView({ scriptId }: { readonly scriptId: string }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <div
      className="flex flex-1 items-center justify-center p-6"
      data-testid="rule-editor-code-only"
    >
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t`This strategy is written as code`}</EmptyTitle>
          <EmptyDescription>{t`Ask the bot to convert it to rules to edit them here.`}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline">
            <Link to="/$locale/strategies/$scriptId" params={{ locale, scriptId }}>
              {t`Back to strategy`}
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

function EditorBody({
  session,
  scriptId,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
}) {
  const strategy = useStrategy(session, scriptId, DEMAND);
  const latest = strategy.data?.versions.at(-1) ?? null;
  const version = useStrategyVersion(session, latest?.id ?? "", DEMAND);
  if (strategy.isError || version.isError) {
    return (
      <>
        <Header scriptId={scriptId} />
        <StrategyErrorView
          onRetry={() => void (strategy.isError ? strategy.refetch() : version.refetch())}
        />
      </>
    );
  }
  if (strategy.data === undefined || version.data === undefined) {
    return (
      <>
        <Header scriptId={scriptId} />
        <StrategyLoadingView />
      </>
    );
  }
  if (version.data.definition === undefined) {
    return (
      <>
        <Header scriptId={scriptId} />
        <CodeOnlyView scriptId={scriptId} />
      </>
    );
  }
  return (
    <RuleEditor
      session={session}
      scriptId={scriptId}
      scriptName={strategy.data.script.name}
      version={version.data}
    />
  );
}

export function RuleEditorPage() {
  const { scriptId } = useParams({ from: "/$locale/strategies_/$scriptId_/edit" });
  const { session } = useBotOwnerSession();
  const openLogin = useOpenLoginDialog();
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="rule-editor-page">
      {session === undefined || session === null ? (
        <>
          <Header scriptId={scriptId} />
          {session === undefined ? (
            <StrategyLoadingView />
          ) : (
            <StrategyGuestView onLogin={() => openLogin()} />
          )}
        </>
      ) : (
        <EditorBody session={session} scriptId={scriptId} />
      )}
    </main>
  );
}
