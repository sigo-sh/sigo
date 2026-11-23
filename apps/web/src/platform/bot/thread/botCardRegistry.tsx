// Bot 线程的卡片渲染器登记（ADR-0365 §4，SIG-247）：统一界面按 `kind` 从 `CardSlot` 取渲染器，壳在这里把
// 各能力 context 的卡片组件接进去。载荷由 `botChatContent` 组装；交互态（答复中 / 撤销 / 会话）经闭包带入，
// 渲染器本身只是把载荷交回既有卡片组件（不在渲染器里调 hook）。
import { useLingui } from "@lingui/react/macro";

import type { SkillRef } from "@sigla/agent-tooling";
import type {
  BotOwnerSession,
  DesktopCommandInputMetadata,
  ProfileMemoryNote,
  RunSummaryMetadata,
  StrategyDeploymentApprovalCard,
  WebSource,
} from "@sigla/bot";
import type {
  CalendarEventApprovalCard,
  DriveFileApprovalCard,
  GmailApprovalCard,
  McpWriteApprovalCard,
  NotionPageApprovalCard,
  TelegramMessageApprovalCard,
} from "@sigla/connectors";
import type { ComputerThreadCard, DesktopThreadCard } from "@sigla/execution-target";
import type { ProposedRoutine, RunDelivery, RunHit } from "@sigla/routines";
import type { SkillWriteCard, SkillWriteNote } from "@sigla/skills";
import type {
  BatchOrderApprovalCard,
  CancelApprovalCard,
  ModifyApprovalCard,
  OrderApprovalCard,
  PositionTpslApprovalCard,
  SingleActionWriteCard,
} from "@sigla/trade-execution";
import type { ChatCardRegistry } from "@sigla/widgets/chat";

import { BotMemoryNotes, type MemoryUndo } from "./BotMemoryNote";
import { BotSkillWriteCards, UsedSkillsLine } from "./BotSkillBlocks";
import { BotSkillNotes, type SkillWriteUndo } from "./BotSkillNote";
import { BotBatchOrderApprovalCard, BotBatchOrderReceipt } from "./cards/BotBatchOrderCard";
import { BotCalendarEventCard } from "./cards/BotCalendarEventCard";
import { BotCancelApprovalCard, BotCancelReceipt } from "./cards/BotCancelCard";
import { BotComputerExecCard } from "./cards/BotComputerExecCard";
import { BotComputerFileCard } from "./cards/BotComputerFileCard";
import { BotDeliveryCard } from "./cards/BotDeliveryCard";
import { BotDesktopThreadCard } from "./cards/BotDesktopCards";
import { BotDriveFileCard } from "./cards/BotDriveFileCard";
import { BotGmailCard } from "./cards/BotGmailCard";
import { BotMcpWriteCard } from "./cards/BotMcpWriteCard";
import { BotModifyApprovalCard, BotModifyReceipt } from "./cards/BotModifyCard";
import { BotNotionPageCard } from "./cards/BotNotionPageCard";
import { BotOrderApprovalCard, BotOrderReceipt } from "./cards/BotOrderCard";
import { BotPositionTpslApprovalCard, BotPositionTpslReceipt } from "./cards/BotPositionTpslCard";
import { BotApprovalReceipt, BotProposalCard } from "./cards/BotProposalCard";
import {
  BotSingleActionWriteApprovalCard,
  BotSingleActionWriteReceipt,
} from "./cards/BotSingleActionWriteCard";
import { BotSourceCard } from "./cards/BotSourceCard";
import { BotStrategyDeploymentCard } from "./cards/BotStrategyDeploymentCard";
import { BotTelegramMessageCard } from "./cards/BotTelegramMessageCard";
import { BotThreadCard } from "./cards/BotThreadCard";
import { DesktopCommandInput } from "./DesktopCommandInput";
import { HitList } from "./HitList";
import type { ProposalAnswering } from "./proposalAnswering";
import type { ProposalCard } from "./proposalCards";
import { RunDetails } from "./RunDetails";
import { SkillRefChips } from "./SkillMention";
import type { ThreadCard } from "./threadCards";
import { TraderChip } from "./TraderChip";
import { WebhookAddressHiddenNotice } from "./WebhookAddressHiddenNotice";

/** 统一界面渲染 bot 卡片要用到的会话态（答复 / 撤销 / 打开 Routine / 云电脑）。 */
export interface BotCardRenderContext {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly botName: string;
  readonly ownerId: string;
  readonly answering: ProposalAnswering;
  readonly memoryUndo: MemoryUndo;
  readonly skillUndo: SkillWriteUndo;
  readonly onStopComputer: () => void;
  readonly onEditRoutine: (routine: ProposedRoutine, approvalId: string) => void;
  readonly onOpenComputers?: () => void;
  readonly onOpenRoutine?: (routineId: string) => void;
}

function approvalState(
  answering: ProposalAnswering,
  approvalId: string,
): "approve" | "decline" | null {
  if (answering.approvalId !== approvalId) return null;
  return answering.approved ? "approve" : "decline";
}

function approvalError(answering: ProposalAnswering, approvalId: string): string | null {
  return answering.errorFor === approvalId ? answering.error : null;
}

/** 把一份卡片载荷收窄成某个形状（载荷由本壳的 `botChatContent` 给出，只做数组 / 对象核验）。 */
function as<T>(payload: unknown): T {
  return payload as T;
}

function RoutineBadge() {
  const { t } = useLingui();
  return (
    <span className="bg-fill-2 text-muted-foreground rounded-control text-caption w-fit px-1.5 leading-4">
      {t({ message: "Routine", context: "bot-run-source" })}
    </span>
  );
}

function EntryNote({
  entry,
  forwarded,
  voice,
}: {
  readonly entry: "app" | "telegram";
  readonly forwarded: boolean;
  readonly voice: boolean;
}) {
  const { t } = useLingui();
  return (
    <>
      {forwarded && (
        <span className="text-muted-foreground text-caption leading-4">
          {t({ message: "Includes forwarded or quoted content", context: "bot-message-entry" })}
        </span>
      )}
      {voice && (
        <span className="text-muted-foreground text-caption leading-4">
          {t({ message: "Voice transcript", context: "bot-message-entry" })}
        </span>
      )}
      {entry === "telegram" && (
        <span className="text-muted-foreground text-caption leading-4">
          {t({ message: "via Telegram", context: "bot-message-entry" })}
        </span>
      )}
    </>
  );
}

/** 统一界面的 `CardSlot` 登记表。 */
export function botCardRegistryOf(context: BotCardRenderContext): ChatCardRegistry {
  const { answering } = context;
  const renderers: Record<string, (payload: unknown) => React.ReactNode> = {
    "bot/routine-badge": () => <RoutineBadge />,
    "bot/trader-chip": (payload) => (
      <TraderChip attachment={as<Parameters<typeof TraderChip>[0]["attachment"]>(payload)} />
    ),
    "bot/skill-refs": (payload) => (
      <SkillRefChips session={context.session} refs={as<readonly SkillRef[]>(payload)} />
    ),
    "bot/entry-note": (payload) => {
      const note = as<{ entry: "app" | "telegram"; forwarded: boolean; voice: boolean }>(payload);
      return <EntryNote entry={note.entry} forwarded={note.forwarded} voice={note.voice} />;
    },
    "bot/webhook-hidden": () => <WebhookAddressHiddenNotice />,
    "bot/desktop-command": (payload) => (
      <DesktopCommandInput input={as<DesktopCommandInputMetadata | null>(payload)} />
    ),
    "bot/hits": (payload) => <HitList hits={as<readonly RunHit[]>(payload)} />,
    "bot/delivery": (payload) => {
      const entry = as<{ messageId: string; delivery: RunDelivery }>(payload);
      return <BotDeliveryCard id={entry.messageId} delivery={entry.delivery} />;
    },
    "bot/memory-notes": (payload) => (
      <BotMemoryNotes notes={as<readonly ProfileMemoryNote[]>(payload)} undo={context.memoryUndo} />
    ),
    "bot/skill-notes": (payload) => (
      <BotSkillNotes
        notes={as<readonly SkillWriteNote[]>(payload)}
        undo={context.skillUndo}
        botId={context.botId}
      />
    ),
    "bot/computer-card": (payload) => {
      const entry = as<{
        card: ComputerThreadCard;
        liveTail: string | undefined;
        starting: boolean;
        stoppedByRun: boolean;
      }>(payload);
      return entry.card.kind === "exec" ? (
        <BotComputerExecCard
          view={entry.card.view}
          {...(entry.liveTail === undefined ? {} : { liveTail: entry.liveTail })}
          starting={entry.starting}
          stoppedByRun={entry.stoppedByRun}
          onStop={context.onStopComputer}
          {...(context.onOpenComputers === undefined
            ? {}
            : { onOpenComputers: context.onOpenComputers })}
        />
      ) : (
        <BotComputerFileCard view={entry.card.view} />
      );
    },
    "bot/desktop-card": (payload) => {
      const entry = as<{ card: DesktopThreadCard; showTargetLabel: boolean }>(payload);
      return (
        <BotDesktopThreadCard
          card={entry.card}
          session={context.session}
          showTargetLabel={entry.showTargetLabel}
          {...(context.onOpenComputers === undefined
            ? {}
            : { onOpenComputers: context.onOpenComputers })}
        />
      );
    },
    "bot/thread-card": (payload) => (
      <BotThreadCard
        card={as<ThreadCard>(payload)}
        session={context.session}
        botId={context.botId}
      />
    ),
    "bot/sources": (payload) => {
      const entry = as<{ messageId: string; sources: readonly WebSource[] }>(payload);
      return (
        <div data-testid={`bot-sources-${entry.messageId}`} className="flex flex-col gap-1.5">
          {entry.sources.map((source, index) => (
            <BotSourceCard key={source.url} source={source} index={index} />
          ))}
        </div>
      );
    },
    "bot/proposal": (payload) => {
      const entry = as<{ card: ProposalCard; untrustedDomains: readonly string[] | null }>(payload);
      const { approvalId } = entry.card;
      return (
        <BotProposalCard
          card={entry.card}
          botName={context.botName}
          ownerId={context.ownerId}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalId === null ? null : approvalState(answering, approvalId)}
          error={approvalId === null ? null : approvalError(answering, approvalId)}
          onAnswer={(approved) => {
            if (approvalId !== null) answering.onAnswer(approvalId, approved);
          }}
          onEditFirst={(routine) => {
            if (approvalId !== null) context.onEditRoutine(routine, approvalId);
          }}
          session={context.session}
          botId={context.botId}
        />
      );
    },
    "bot/skill-write": (payload) => (
      <BotSkillWriteCards
        cards={[as<SkillWriteCard>(payload)]}
        botName={context.botName}
        answering={answering}
      />
    ),
    "bot/order": (payload) => {
      const entry = as<{ card: OrderApprovalCard; untrustedDomains: readonly string[] | null }>(
        payload,
      );
      return (
        <BotOrderApprovalCard
          card={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved) => answering.onAnswer(entry.card.approvalId, approved)}
        />
      );
    },
    "bot/cancel": (payload) => {
      const entry = as<{ card: CancelApprovalCard; untrustedDomains: readonly string[] | null }>(
        payload,
      );
      return (
        <BotCancelApprovalCard
          card={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved) => answering.onAnswer(entry.card.approvalId, approved)}
        />
      );
    },
    "bot/modify": (payload) => {
      const entry = as<{ card: ModifyApprovalCard; untrustedDomains: readonly string[] | null }>(
        payload,
      );
      return (
        <BotModifyApprovalCard
          card={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved) => answering.onAnswer(entry.card.approvalId, approved)}
        />
      );
    },
    "bot/tpsl": (payload) => {
      const entry = as<{
        card: PositionTpslApprovalCard;
        untrustedDomains: readonly string[] | null;
      }>(payload);
      return (
        <BotPositionTpslApprovalCard
          card={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved) => answering.onAnswer(entry.card.approvalId, approved)}
        />
      );
    },
    "bot/single-write": (payload) => {
      const entry = as<{ card: SingleActionWriteCard; untrustedDomains: readonly string[] | null }>(
        payload,
      );
      return (
        <BotSingleActionWriteApprovalCard
          card={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved) => answering.onAnswer(entry.card.approvalId, approved)}
        />
      );
    },
    "bot/batch-order": (payload) => {
      const entry = as<{
        card: BatchOrderApprovalCard;
        untrustedDomains: readonly string[] | null;
      }>(payload);
      return (
        <BotBatchOrderApprovalCard
          card={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved) => answering.onAnswer(entry.card.approvalId, approved)}
        />
      );
    },
    "bot/strategy-deployment": (payload) => {
      const entry = as<{
        card: StrategyDeploymentApprovalCard;
        untrustedDomains: readonly string[] | null;
      }>(payload);
      return (
        <BotStrategyDeploymentCard
          approval={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved) => answering.onAnswer(entry.card.approvalId, approved)}
        />
      );
    },
    "bot/calendar-event": (payload) => {
      const entry = as<{
        card: CalendarEventApprovalCard;
        untrustedDomains: readonly string[] | null;
      }>(payload);
      return (
        <BotCalendarEventCard
          approval={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved, fields, autoOwn) =>
            answering.onAnswer(entry.card.approvalId, approved, fields, autoOwn)
          }
        />
      );
    },
    "bot/notion-page": (payload) => {
      const entry = as<{
        card: NotionPageApprovalCard;
        untrustedDomains: readonly string[] | null;
      }>(payload);
      return (
        <BotNotionPageCard
          approval={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved, fields, autoOwn) =>
            answering.onAnswer(entry.card.approvalId, approved, fields, autoOwn)
          }
        />
      );
    },
    "bot/mcp-write": (payload) => {
      const entry = as<{ card: McpWriteApprovalCard; untrustedDomains: readonly string[] | null }>(
        payload,
      );
      return (
        <BotMcpWriteCard
          approval={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved, _fields, autoOwn) =>
            answering.onAnswer(entry.card.approvalId, approved, undefined, autoOwn)
          }
        />
      );
    },
    "bot/drive-file": (payload) => {
      const entry = as<{ card: DriveFileApprovalCard; untrustedDomains: readonly string[] | null }>(
        payload,
      );
      return (
        <BotDriveFileCard
          approval={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved, fields, autoOwn) =>
            answering.onAnswer(entry.card.approvalId, approved, fields, autoOwn)
          }
        />
      );
    },
    "bot/telegram-message": (payload) => {
      const entry = as<{
        card: TelegramMessageApprovalCard;
        untrustedDomains: readonly string[] | null;
      }>(payload);
      return (
        <BotTelegramMessageCard
          approval={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved, fields, autoOwn) =>
            answering.onAnswer(entry.card.approvalId, approved, fields, autoOwn)
          }
        />
      );
    },
    "bot/gmail-email": (payload) => {
      const entry = as<{ card: GmailApprovalCard; untrustedDomains: readonly string[] | null }>(
        payload,
      );
      return (
        <BotGmailCard
          approval={entry.card}
          untrustedDomains={entry.untrustedDomains}
          answering={approvalState(answering, entry.card.approvalId)}
          error={approvalError(answering, entry.card.approvalId)}
          onAnswer={(approved, fields, autoOwn) =>
            answering.onAnswer(entry.card.approvalId, approved, fields, autoOwn)
          }
        />
      );
    },
    "bot/receipt": (payload) => {
      const entry = as<{ kind: string; card: unknown }>(payload);
      switch (entry.kind) {
        case "approval":
          return (
            <BotApprovalReceipt
              card={as<Parameters<typeof BotApprovalReceipt>[0]["card"]>(entry.card)}
              onOpenRoutine={context.onOpenRoutine}
            />
          );
        case "order":
          return (
            <BotOrderReceipt card={as<Parameters<typeof BotOrderReceipt>[0]["card"]>(entry.card)} />
          );
        case "cancel":
          return (
            <BotCancelReceipt
              card={as<Parameters<typeof BotCancelReceipt>[0]["card"]>(entry.card)}
            />
          );
        case "modify":
          return (
            <BotModifyReceipt
              card={as<Parameters<typeof BotModifyReceipt>[0]["card"]>(entry.card)}
            />
          );
        case "tpsl":
          return (
            <BotPositionTpslReceipt
              card={as<Parameters<typeof BotPositionTpslReceipt>[0]["card"]>(entry.card)}
            />
          );
        case "single-write":
          return (
            <BotSingleActionWriteReceipt
              card={as<Parameters<typeof BotSingleActionWriteReceipt>[0]["card"]>(entry.card)}
            />
          );
        case "batch-order":
          return (
            <BotBatchOrderReceipt
              card={as<Parameters<typeof BotBatchOrderReceipt>[0]["card"]>(entry.card)}
            />
          );
        default:
          return null;
      }
    },
    "bot/used-skills": (payload) => <UsedSkillsLine run={as<RunSummaryMetadata>(payload)} />,
    "bot/run-details": (payload) => (
      <RunDetails
        session={context.session}
        botId={context.botId}
        summary={as<RunSummaryMetadata>(payload)}
      />
    ),
  };
  return { renderers };
}
