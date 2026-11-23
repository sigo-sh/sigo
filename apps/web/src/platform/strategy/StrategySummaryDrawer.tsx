// 策略抽屉（SIGLA-2189，稿 `web-bot-chat` drawer）：在对话里点回测卡主体，从右侧打开，不离开对话看一眼这个策略——谁建的、运行表现
//（模式合计）、最新一次回测（整块进完整报告）；底部 Open strategy 进策略页。抽屉打开才拉数据（策略详情、回测历史首页、Bot 列表）；
// 完整的版本、代码、部署管理都在策略页（2026-11-18 策略 UI 评审第 4 批：与 mobile 策略摘要 sheet 同结构，不再列版本）。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import { useBots, type BotOwnerSession, type BotView } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBacktestHistory, useStrategy } from "@sigla/strategy";
import { strategySummaryOf } from "@sigla/strategy/shell";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@sigla/uikit/ui/sheet";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { SummaryCreatedBy } from "./summary/SummaryCreatedBy";
import { SummaryLatestBacktest } from "./summary/SummaryLatestBacktest";
import { SummaryRuns } from "./summary/SummaryRuns";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export function StrategySummaryDrawer({
  session,
  scriptId,
  botId,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly scriptId: string;
  /** 卡片所在对话的 Bot（判断是不是这段对话建的）。 */
  readonly botId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        aria-describedby={undefined}
        data-testid="strategy-summary-drawer"
        className="gap-0"
      >
        {open ? <DrawerBody session={session} scriptId={scriptId} botId={botId} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function DrawerBody({
  session,
  scriptId,
  botId,
}: {
  readonly session: BotOwnerSession;
  readonly scriptId: string;
  readonly botId: string;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const strategy = useStrategy(session, scriptId, DEMAND);
  const history = useBacktestHistory(session, scriptId, {}, DEMAND);
  const bots = useBots(session, DEMAND);
  const [openedAt] = useState(() => Date.now());
  const latest = history.data?.pages[0]?.items[0] ?? null;
  const summary = strategySummaryOf(strategy.data, latest, { botId, now: openedAt });

  if (strategy.data === undefined || summary === null) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>{t`Strategy`}</SheetTitle>
        </SheetHeader>
        <SheetBody className="items-center justify-center">
          {strategy.isError ? (
            <Alert variant="destructive">
              <AlertDescription className="flex items-center justify-between gap-2">
                {t`Couldn’t load this strategy.`}
                <Button variant="outline" size="small" onClick={() => void strategy.refetch()}>
                  {t`Retry`}
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <Spinner />
          )}
        </SheetBody>
      </>
    );
  }

  const detail = strategy.data;
  const botsById = new Map<string, BotView>((bots.data ?? []).map((bot) => [bot.botId, bot]));
  // Bot 列表还没到时为 undefined（不能说成「已删」）
  const creator =
    summary.createdBy === null || bots.data === undefined
      ? undefined
      : (botsById.get(summary.createdBy.botId) ?? null);

  return (
    <>
      <SheetHeader className="border-hair border-b">
        <SheetTitle className="pr-8">{detail.script.name}</SheetTitle>
      </SheetHeader>
      <SheetBody className="gap-5">
        <SummaryCreatedBy detail={detail} bot={creator} />
        <SummaryRuns performance={detail.performance} pausedCount={summary.pausedCount} />
        {latest === null ? null : (
          <SummaryLatestBacktest
            scriptId={scriptId}
            record={latest}
            versionNumber={summary.latestBacktestVersion}
          />
        )}
      </SheetBody>
      <SheetFooter className="border-hair flex-row items-center border-t">
        <span className="flex-1" />
        <Button asChild variant="primary">
          <Link to="/$locale/strategies/$scriptId" params={{ locale, scriptId }}>
            {t`Open strategy`}
          </Link>
        </Button>
      </SheetFooter>
    </>
  );
}
