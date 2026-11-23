// 线程卡片的 `kind → 组件` 表（SIGLA-1821，ADR-0221 §6）：解码在 `@sigla/bot` 的 `threadCardsOf`，这里只按 kind 分派；
// 新 kind 先在解码器登记，tsc 逼着这里补组件；解码器认不出的 kind 走兜底卡。
// 卡片外壳（SIGLA-2244，ADR-0261 §8）：带 `executionTarget` 的卡在卡头标「在 <名字> 上」，所有 kind 共用这一个渲染位。
import type { ReactNode } from "react";
import { View } from "react-native";

import type { BotOwnerSession } from "@sigla/bot";
import type { ExecutionTarget } from "@sigla/execution-target";
import { executionTargetOf } from "@sigla/execution-target/shell";

import type { ThreadCard } from "../threadCards";
import { BotExecutionTargetLabel } from "./BotExecutionTargetLabel";
import { BotFallbackCard } from "./BotFallbackCard";
import { BotStrategyBacktestCardConnected } from "./BotStrategyCards";
import { BotComputerArtifactCardConnected } from "./computer/BotComputerArtifactCard";
import { BotConnectionGrantPermissionCard } from "./connections/BotConnectionGrantPermissionCard";
import { BotConnectionReconnectCard } from "./connections/BotConnectionReconnectCard";
import { BotDriveRequestFilesCard } from "./connections/BotDriveRequestFilesCard";
import { BotHlAccountCard } from "./hl/BotHlAccountCard";
import { BotHlFillsCard, BotHlOrdersCard } from "./hl/BotHlActivityCards";
import { BotHlMarketCard, BotHlMarketsCard } from "./hl/BotHlMarketCards";
import { BotHlTradersCard } from "./hl/BotHlTradersCard";
import { BotHlCandlesCard, BotHlPerformanceCard } from "./hl/BotHlTrendCards";
import { BotSettingsCard } from "./settings/BotSettingsCard";

interface BotThreadCardProps {
  card: ThreadCard;
  /** 产物卡按会话鉴权取字节；其余卡不需要，测试可省略。 */
  session?: BotOwnerSession;
  botId?: string;
}

export function BotThreadCard({ card, session, botId }: BotThreadCardProps) {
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
    <View className="gap-1">
      <BotExecutionTargetLabel target={target} />
      {children}
    </View>
  );
}

function BotCardBody({ card, session, botId }: BotThreadCardProps) {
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
      // 对话屏有策略卡 sheet 宿主时可点、带按钮（SIGLA-2189）；模板示例没有宿主，照旧只出卡片
      return <BotStrategyBacktestCardConnected card={card} />;
    case "computer.artifact":
      // 产物卡（SIGLA-2210）：图片预览与下载都要会话鉴权；没有会话（测试 / 异常装配）走兜底卡。
      return session !== undefined && botId !== undefined ? (
        <BotComputerArtifactCardConnected card={card} session={session} botId={botId} />
      ) : (
        <BotFallbackCard
          card={{ kind: "unknown", cardKind: card.kind, tool: "computer__export_artifact" }}
        />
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
