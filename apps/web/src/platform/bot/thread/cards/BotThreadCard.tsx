// 线程卡片的 `kind → 组件` 表（SIGLA-1821，ADR-0221 §6）：解码在 `@sigla/bot` 的 `threadCardsOf`，这里只按 kind 分派；
// 新 kind 先在解码器登记，tsc 逼着这里补组件；解码器认不出的 kind 走兜底卡。
// 产物卡（SIGLA-2203）要按会话取字节（预览 / 下载），所以带上 `session` + `botId`；没给（如纯展示测试）就只出文件行。
// 卡片外壳（SIGLA-2244，ADR-0261 §8）：带 `executionTarget` 的卡在卡头标「在 <名字> 上」，所有 kind 共用这一个渲染位。
import type { ReactNode } from "react";

import type { BotOwnerSession } from "@sigla/bot";
import type { ExecutionTarget } from "@sigla/execution-target";
import { executionTargetOf } from "@sigla/execution-target/shell";

import type { ThreadCard } from "../threadCards";
import {
  BotComputerArtifactCard,
  BotComputerArtifactCardConnected,
} from "./BotComputerArtifactCard";
import { BotConnectionGrantPermissionCard } from "./BotConnectionGrantPermissionCard";
import { BotConnectionReconnectCard } from "./BotConnectionReconnectCard";
import { BotDriveRequestFilesCard } from "./BotDriveRequestFilesCard";
import { BotExecutionTargetLabel } from "./BotExecutionTargetLabel";
import { BotFallbackCard } from "./BotFallbackCard";
import { BotHlAccountCard } from "./BotHlAccountCard";
import { BotHlFillsCard, BotHlOrdersCard } from "./BotHlActivityCards";
import { BotHlMarketCard, BotHlMarketsCard } from "./BotHlMarketCards";
import { BotHlTradersCard } from "./BotHlTradersCard";
import { BotHlCandlesCard, BotHlPerformanceCard } from "./BotHlTrendCards";
import { BotSettingsCard } from "./BotSettingsCard";
import { BotStrategyBacktestCardConnected } from "./BotStrategyBacktestCardConnected";
import { BotStrategyBacktestCard } from "./BotStrategyCards";

export function BotThreadCard({
  card,
  session,
  botId,
}: {
  readonly card: ThreadCard;
  readonly session?: BotOwnerSession;
  readonly botId?: string;
}) {
  return (
    <BotCardShell target={executionTargetOf(card)}>
      <BotCardBody card={card} session={session} botId={botId} />
    </BotCardShell>
  );
}

function BotCardShell({
  target,
  children,
}: {
  target: ExecutionTarget | null;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <BotExecutionTargetLabel target={target} />
      {children}
    </div>
  );
}

function BotCardBody({
  card,
  session,
  botId,
}: {
  readonly card: ThreadCard;
  readonly session?: BotOwnerSession | undefined;
  readonly botId?: string | undefined;
}) {
  switch (card.kind) {
    case "hl.account":
      return <BotHlAccountCard card={card} />;
    case "hl.markets":
      return <BotHlMarketsCard card={card} />;
    case "hl.market":
      return <BotHlMarketCard card={card} />;
    case "hl.orders":
      return <BotHlOrdersCard card={card} />;
    case "hl.fills":
      return <BotHlFillsCard card={card} />;
    case "hl.candles":
      return <BotHlCandlesCard card={card} />;
    case "hl.performance":
      return <BotHlPerformanceCard card={card} />;
    case "hl.traders":
      return <BotHlTradersCard card={card} />;
    case "strategy.backtest":
      // 有会话（SIGLA-2189）：常用操作 + 点开策略抽屉；纯展示（模板示例）只出卡片
      return session !== undefined && botId !== undefined ? (
        <BotStrategyBacktestCardConnected card={card} session={session} botId={botId} />
      ) : (
        <BotStrategyBacktestCard card={card} />
      );
    case "computer.artifact":
      return session !== undefined && botId !== undefined ? (
        <BotComputerArtifactCardConnected card={card} session={session} botId={botId} />
      ) : (
        // 没有会话（纯展示 / 旧壳）：只出文件名 / 大小，不给预览与下载。
        <BotComputerArtifactCard card={card} previewFailed />
      );
    case "connection.reconnect":
      return <BotConnectionReconnectCard card={card} session={session} />;
    case "connection.grant_permission":
      return <BotConnectionGrantPermissionCard card={card} session={session} />;
    case "google_drive.request_files":
      return <BotDriveRequestFilesCard card={card} session={session} />;
    case "core.settings":
      return <BotSettingsCard card={card} />;
    case "unknown":
      return <BotFallbackCard card={card} />;
  }
}
