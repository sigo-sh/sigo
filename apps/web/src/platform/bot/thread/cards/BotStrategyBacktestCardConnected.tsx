// 对话里的回测卡接上策略页（SIGLA-2189，稿 `web-bot-chat` thread = strategy）：常用操作在对话里就能做完——Full report 进这次回测的
// 报告，Paper trade 拉起策略页同一个「启动模拟」弹窗（默认照这次回测的版本与运行配置），点卡片主体从右侧打开策略抽屉。失败的回测
// 只给 Full report（报告页能看出错位置；没有可用的配置，不给 Paper trade）。弹窗与抽屉打开才拉数据。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { StrategyBacktestCard } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import { Button } from "@sigla/uikit/ui/button";

import { BacktestPaperTradeDialog } from "@/platform/strategy/BacktestPaperTradeDialog";
import { StrategySummaryDrawer } from "@/platform/strategy/StrategySummaryDrawer";

import { BotStrategyBacktestCard } from "./BotStrategyCards";

export function BotStrategyBacktestCardConnected({
  card,
  session,
  botId,
}: {
  readonly card: StrategyBacktestCard;
  readonly session: BotOwnerSession;
  readonly botId: string;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paperTrading, setPaperTrading] = useState(false);
  return (
    <>
      <BotStrategyBacktestCard
        card={card}
        onOpen={() => setDrawerOpen(true)}
        actions={
          <>
            <Button asChild variant="secondary" size="small">
              <Link
                to="/$locale/strategies/$scriptId/backtest"
                params={{ locale, scriptId: card.strategyId }}
                search={{ id: card.backtestId }}
              >
                {t`Full report`}
              </Link>
            </Button>
            {card.status === "completed" ? (
              <Button variant="primary" size="small" onClick={() => setPaperTrading(true)}>
                {t`Paper trade`}
              </Button>
            ) : null}
          </>
        }
      />
      <StrategySummaryDrawer
        session={session}
        scriptId={card.strategyId}
        botId={botId}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
      />
      {paperTrading ? (
        <BacktestPaperTradeDialog
          session={session}
          scriptId={card.strategyId}
          backtestId={card.backtestId}
          onClose={() => setPaperTrading(false)}
        />
      ) : null}
    </>
  );
}
