// Bot 线程的组合根（ADR-0365 §2 / §4，SIG-248）：把各能力 context 的卡片读模型按消息 part 解成 `BotChatCard`，
// 交给核心投影（`@sigla/bot` 的 `botChatMessageOf`）排成有序内容块；统一界面按 `kind` 从 `CardSlot` 取渲染器，
// 壳在这里把各能力 context 的卡片组件接进去。核心不依赖能力 context（ADR-0327 §1 规则二），跨 context 拼装只能落在壳；
// 卡片解码与去重规则仍在各能力 context（同 `threadCards.ts` / `proposalCards.ts`）。
// 与 web 同一份内容块顺序（文字 / 卡片按 part 原序交替）。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import type { UIMessage } from "ai";

import {
  getToolName,
  isToolUIPart,
  WEB_TOOL_NAMES,
  type ApprovalThreadIndex,
  type SkillRef,
} from "@sigla/agent-tooling";
import type {
  BotChatCard,
  BotOwnerSession,
  DesktopCommandInputMetadata,
  ProfileMemoryNote,
  ProfileMemorySnapshot,
  RunSummaryMetadata,
  StrategyDeploymentApprovalCard,
  WebSource,
} from "@sigla/bot";
import {
  attachmentsOfMetadata,
  botChatMessageKindOf,
  botChatCardOf as card,
  desktopCommandInputOf,
  hasTelegramUntrusted,
  messageEntryOf,
  messageInputOf,
  profileMemoryLeadsText,
  profileMemoryNotesOf,
  routineInputOf,
  runSummaryOf,
  strategyDeploymentApprovalsOf,
  botToolCallIdOf as toolCallIdOf,
  webSourcesOf,
} from "@sigla/bot/shell";
import type {
  CalendarEventApprovalCard,
  DriveFileApprovalCard,
  GmailApprovalCard,
  McpWriteApprovalCard,
  NotionPageApprovalCard,
  TelegramMessageApprovalCard,
} from "@sigla/connectors";
import {
  calendarEventApprovalsOf,
  driveFileApprovalsOf,
  gmailApprovalsOf,
  mcpWriteApprovalsOf,
  notionPageApprovalsOf,
  telegramMessageApprovalsOf,
} from "@sigla/connectors/shell";
import type {
  ComputerThreadCard,
  DesktopConfirmationSignal,
  DesktopThreadCard,
} from "@sigla/execution-target";
import { computerCardsOf, desktopCardKey, desktopCardsOf } from "@sigla/execution-target/shell";
import type { RunDelivery, RunHit } from "@sigla/routines";
import { decodeHits, decodeRunDelivery, webhookAddressRedactedOf } from "@sigla/routines/shell";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import type { SkillSummary, SkillWriteCard, SkillWriteNote } from "@sigla/skills";
import { skillRefsOfMetadata, skillWriteCardsOf, skillWriteNotesOf } from "@sigla/skills/shell";
import type {
  BatchOrderApprovalCard,
  CancelApprovalCard,
  ModifyApprovalCard,
  OrderApprovalCard,
  PositionTpslApprovalCard,
  SingleActionWriteCard,
} from "@sigla/trade-execution";
import {
  batchOrderApprovalsOf,
  batchOrderReceiptCardsOf,
  cancelApprovalsOf,
  cancelReceiptCardsOf,
  modifyApprovalsOf,
  modifyReceiptCardsOf,
  orderApprovalsOf,
  orderReceiptCardsOf,
  positionTpslApprovalsOf,
  positionTpslReceiptCardsOf,
  singleActionWriteApprovalsOf,
  singleActionWriteReceiptCardsOf,
} from "@sigla/trade-execution/shell";

import { Tag, type ChatCardRegistry } from "../../../ui";
import { BotDesktopThreadCard } from "./cards/BotDesktopCards";
import { BotApprovalReceipt, BotProposalCard } from "./cards/BotProposalCard";
import { BotSkillWriteCards } from "./cards/BotSkillWriteCard";
import { BotSourceCard } from "./cards/BotSourceCard";
import { BotStrategyDeploymentCard } from "./cards/BotStrategyDeploymentCard";
import { BotThreadCard } from "./cards/BotThreadCard";
import { BotComputerExecCard } from "./cards/computer/BotComputerExecCard";
import { BotComputerFileCard } from "./cards/computer/BotComputerFileCard";
import { BotCalendarEventCard } from "./cards/connections/BotCalendarEventCard";
import { BotDriveFileCard } from "./cards/connections/BotDriveFileCard";
import { BotGmailCard } from "./cards/connections/BotGmailCard";
import { BotMcpWriteCard } from "./cards/connections/BotMcpWriteCard";
import { BotNotionPageCard } from "./cards/connections/BotNotionPageCard";
import { BotTelegramMessageCard } from "./cards/connections/BotTelegramMessageCard";
import type { ProposalAnswering } from "./cards/proposalAnswering";
import { BotDeliveryCard } from "./cards/routine/BotDeliveryCard";
import { BotBatchOrderApprovalCard, BotBatchOrderReceipt } from "./cards/write/BotBatchOrderCard";
import { BotCancelApprovalCard, BotCancelReceipt } from "./cards/write/BotCancelCard";
import { BotModifyApprovalCard, BotModifyReceipt } from "./cards/write/BotModifyCard";
import { BotOrderApprovalCard, BotOrderReceipt } from "./cards/write/BotOrderCard";
import {
  BotPositionTpslApprovalCard,
  BotPositionTpslReceipt,
} from "./cards/write/BotPositionTpslCard";
import {
  BotSingleActionWriteApprovalCard,
  BotSingleActionWriteReceipt,
} from "./cards/write/BotSingleActionWriteCard";
import { DesktopCommandInput } from "./DesktopCommandInput";
import { HitList } from "./HitList";
import { BotMemoryNotes, type MemoryUndo } from "./memory/BotMemoryNote";
import { WebhookAddressHiddenNotice } from "./notices/WebhookAddressHiddenNotice";
import { approvalReceiptCardsOf, proposalsOf, type ProposalCard } from "./proposalCards";
import { RunDetails } from "./RunDetails";
import { UsedSkillsLine } from "./skills/BotMessageSkillLines";
import { BotSkillNotes, type SkillWriteUndo } from "./skills/BotSkillNote";
import { SkillRefChips } from "./skills/SkillMention";
import { threadCardKey, threadCardsOf, type ThreadCard } from "./threadCards";
import { TraderChip } from "./TraderChip";

export interface BotChatContentContext {
  readonly approvals: ApprovalThreadIndex;
  readonly profile: ProfileMemorySnapshot;
  readonly skills: readonly SkillSummary[] | undefined;
  readonly computerTails: Readonly<Record<string, string>>;
  readonly computerStarting: boolean;
  readonly desktopConfirmations: Readonly<Record<string, DesktopConfirmationSignal>>;
}

/** 一条消息的卡片布局：正文之前 / 各 part（与 `message.parts` 同序）/ 正文之后。 */
export interface BotChatContent {
  readonly leading: readonly BotChatCard[];
  readonly partCards: readonly (readonly BotChatCard[])[];
  readonly trailing: readonly BotChatCard[];
}

/** 单条消息里的卡片（按 part 定位；同一实体按现有读模型去重）。 */
export function botChatContentOf(
  message: UIMessage,
  context: BotChatContentContext,
): BotChatContent {
  const kind = botChatMessageKindOf(message);
  const leading: BotChatCard[] = [];
  const trailing: BotChatCard[] = [];
  const partCards: BotChatCard[][] = message.parts.map(() => []);

  if (kind === "user") {
    for (const attachment of attachmentsOfMetadata(message.metadata))
      if (attachment.kind === "trader") leading.push(card("bot/trader-chip", attachment));
    const skillRefs = skillRefsOfMetadata(message.metadata);
    if (skillRefs.length > 0) leading.push(card("bot/skill-refs", skillRefs));
    trailing.push(
      card("bot/entry-note", {
        entry: messageEntryOf(message.metadata),
        forwarded: hasTelegramUntrusted(message),
        voice: messageInputOf(message.metadata) === "voice",
      }),
    );
    if (webhookAddressRedactedOf(message.metadata)) trailing.push(card("bot/webhook-hidden", null));
    return { leading, partCards, trailing };
  }

  if (kind === "routine") {
    const routine = routineInputOf(message.metadata);
    leading.push(card("bot/routine-badge", null));
    if (routine?.hits != null) {
      const hits: readonly RunHit[] | null = decodeHits(routine.hits) ?? null;
      if (hits !== null && hits.length > 0)
        trailing.push(card("bot/hits", { messageId: message.id, hits }));
    }
    if (routine?.delivery != null) {
      const delivery: RunDelivery | null = decodeRunDelivery(routine.delivery) ?? null;
      if (delivery !== null)
        trailing.push(card("bot/delivery", { messageId: message.id, delivery }));
    }
    return { leading, partCards, trailing };
  }

  if (kind === "desktop_command") {
    trailing.push(card("bot/desktop-command", desktopCommandInputOf(message.metadata)));
    return { leading, partCards, trailing };
  }

  const approvals = context.approvals;
  const run = runSummaryOf(message.metadata);
  const untrustedDomains = run?.untrustedDomains ?? null;
  const memoryNotes = profileMemoryNotesOf(message, approvals, context.profile);
  const skillNotes = skillWriteNotesOf(message, approvals, context.skills);
  const computerCards = computerCardsOf(message);
  const desktopCards = desktopCardsOf(message, context.desktopConfirmations);
  const proposals = proposalsOf(message, approvals);
  const skillWrites = skillWriteCardsOf(message, approvals);
  const orders = orderApprovalsOf(message, approvals);
  const cancels = cancelApprovalsOf(message, approvals);
  const modifies = modifyApprovalsOf(message, approvals);
  const positionTpsls = positionTpslApprovalsOf(message, approvals);
  const singleWrites = singleActionWriteApprovalsOf(message, approvals);
  const batchOrders = batchOrderApprovalsOf(message, approvals);
  const strategyDeployments = strategyDeploymentApprovalsOf(message, approvals);
  const calendarEvents = calendarEventApprovalsOf(message, approvals);
  const notionPages = notionPageApprovalsOf(message, approvals);
  const mcpWrites = mcpWriteApprovalsOf(message, approvals);
  const driveFiles = driveFileApprovalsOf(message, approvals);
  const telegramMessages = telegramMessageApprovalsOf(message, approvals);
  const gmailEmails = gmailApprovalsOf(message, approvals);
  const sources = webSourcesOf(message);
  const seenThreadCards = new Set<string>();
  let sourcesPlaced = false;

  message.parts.forEach((part, index) => {
    const toolCallId = toolCallIdOf(part);
    const at = partCards[index];
    const has = <T extends { readonly toolCallId: string }>(cards: readonly T[]) =>
      toolCallId === null ? [] : cards.filter((entry) => entry.toolCallId === toolCallId);

    // 记忆行 / 自写 skill 回执行：tool 调用当场写下的那一行，落在该 tool part 处。
    const note = memoryNotes.filter((entry) => entry.toolCallId === toolCallId);
    if (note.length > 0) at.push(card("bot/memory-notes", note));
    const noteSkill = skillNotes.filter((entry) => entry.toolCallId === toolCallId);
    if (noteSkill.length > 0) at.push(card("bot/skill-notes", noteSkill));

    for (const entry of computerCards.filter(
      (candidate) => candidate.view.toolCallId === toolCallId,
    ))
      at.push(
        card("bot/computer-card", {
          card: entry,
          liveTail:
            entry.kind === "exec" ? context.computerTails[entry.view.toolCallId] : undefined,
          starting: context.computerStarting,
          stoppedByRun: run?.status === "cancelled",
        }),
      );
    for (const [desktopIndex, entry] of has(desktopCards).entries())
      at.push(
        card("bot/desktop-card", {
          card: entry,
          // 一次工具调用只出一行「On <名字>」：确认卡与结果卡共用第一张卡的标签（SIGLA-2264）。
          showTargetLabel:
            entry.kind !== "error" &&
            !has(desktopCards)
              .slice(0, desktopIndex)
              .some(
                (previous) => previous.kind !== "error" && previous.toolCallId === entry.toolCallId,
              ),
          key: desktopCardKey(entry),
        }),
      );

    // 线程卡片（tool 结果里的 `output.cards`）：没有 toolCallId，单 part 解码后按去重键合并。
    if (isToolUIPart(part)) {
      for (const entry of threadCardsOf({ ...message, parts: [part] })) {
        const key = threadCardKey(entry);
        if (seenThreadCards.has(key)) continue;
        seenThreadCards.add(key);
        at.push(card("bot/thread-card", entry));
      }
    }

    if (!sourcesPlaced && sources.length > 0 && isToolUIPart(part)) {
      const tool = getToolName(part);
      if ((WEB_TOOL_NAMES as readonly string[]).includes(tool)) {
        sourcesPlaced = true;
        at.push(card("bot/sources", { messageId: message.id, sources }));
      }
    }

    for (const entry of has(proposals))
      at.push(card("bot/proposal", { card: entry, untrustedDomains }));
    for (const entry of has(skillWrites)) at.push(card("bot/skill-write", entry));
    for (const entry of has(orders)) at.push(card("bot/order", { card: entry, untrustedDomains }));
    for (const entry of has(cancels))
      at.push(card("bot/cancel", { card: entry, untrustedDomains }));
    for (const entry of has(modifies))
      at.push(card("bot/modify", { card: entry, untrustedDomains }));
    for (const entry of has(positionTpsls))
      at.push(card("bot/tpsl", { card: entry, untrustedDomains }));
    for (const entry of has(singleWrites))
      at.push(card("bot/single-write", { card: entry, untrustedDomains }));
    for (const entry of has(batchOrders))
      at.push(card("bot/batch-order", { card: entry, untrustedDomains }));
    for (const entry of has(strategyDeployments))
      at.push(card("bot/strategy-deployment", { card: entry, untrustedDomains }));
    for (const entry of has(calendarEvents))
      at.push(card("bot/calendar-event", { card: entry, untrustedDomains }));
    for (const entry of has(notionPages))
      at.push(card("bot/notion-page", { card: entry, untrustedDomains }));
    for (const entry of has(mcpWrites))
      at.push(card("bot/mcp-write", { card: entry, untrustedDomains }));
    for (const entry of has(driveFiles))
      at.push(card("bot/drive-file", { card: entry, untrustedDomains }));
    for (const entry of has(telegramMessages))
      at.push(card("bot/telegram-message", { card: entry, untrustedDomains }));
    for (const entry of has(gmailEmails))
      at.push(card("bot/gmail-email", { card: entry, untrustedDomains }));
  });

  // 记忆行在正文之前调用的（一句话里既定规矩又提问）：排到正文前。
  if (profileMemoryLeadsText(message)) {
    for (let index = 0; index < partCards.length; index += 1) {
      const cards = partCards[index];
      const keep = cards.filter((entry) => entry.kind !== "bot/memory-notes");
      if (keep.length === cards.length) continue;
      const moved = cards.filter((entry) => entry.kind === "bot/memory-notes");
      partCards[index] = keep;
      leading.push(...moved);
    }
  }

  // 回执卡按结算先后挂在消息末尾（与统一界面之前的排法一致）。
  for (const receipt of approvalReceiptCardsOf(message))
    trailing.push(card("bot/receipt", { kind: "approval", card: receipt }));
  for (const receipt of orderReceiptCardsOf(message))
    trailing.push(card("bot/receipt", { kind: "order", card: receipt }));
  for (const receipt of cancelReceiptCardsOf(message))
    trailing.push(card("bot/receipt", { kind: "cancel", card: receipt }));
  for (const receipt of modifyReceiptCardsOf(message))
    trailing.push(card("bot/receipt", { kind: "modify", card: receipt }));
  for (const receipt of positionTpslReceiptCardsOf(message))
    trailing.push(card("bot/receipt", { kind: "tpsl", card: receipt }));
  for (const receipt of singleActionWriteReceiptCardsOf(message))
    trailing.push(card("bot/receipt", { kind: "single-write", card: receipt }));
  for (const receipt of batchOrderReceiptCardsOf(message))
    trailing.push(card("bot/receipt", { kind: "batch-order", card: receipt }));
  if (run !== null && run.usedSkills.length > 0) trailing.push(card("bot/used-skills", run));
  if (run !== null) trailing.push(card("bot/run-details", run));

  return { leading, partCards, trailing };
}

/** 统一界面渲染 bot 卡片要用到的会话态（答复 / 撤销 / 打开 Routine / 云电脑）。 */
export interface BotCardRenderContext {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly botName: string;
  readonly ownerId: string;
  readonly demand: MarketDataDemand;
  readonly answering: ProposalAnswering;
  readonly memoryUndo: MemoryUndo;
  readonly skillUndo: SkillWriteUndo;
  readonly onStopComputer: () => void;
  readonly onOpenProfile: () => void;
  readonly onOpenRoutine: (routineId: string) => void;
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

/** 把一份卡片载荷收窄成某个形状（载荷由本壳的 `botChatContentOf` 给出，只做数组 / 对象核验）。 */
function as<T>(payload: unknown): T {
  return payload as T;
}

function RoutineBadge() {
  const { t } = useLingui();
  return <Tag tone="accent">{t({ message: "Routine", context: "bot-run-source" })}</Tag>;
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
    <View className="gap-[2px] self-end">
      {forwarded && (
        <Text className="text-caption text-muted-foreground">
          {t({ message: "Includes forwarded or quoted content", context: "bot-message-entry" })}
        </Text>
      )}
      {voice && (
        <Text className="text-caption text-muted-foreground">
          {t({ message: "Voice transcript", context: "bot-message-entry" })}
        </Text>
      )}
      {entry === "telegram" && (
        <Text className="text-caption text-muted-foreground">
          {t({ message: "via Telegram", context: "bot-message-entry" })}
        </Text>
      )}
    </View>
  );
}

/** 统一界面的 `CardSlot` 登记表。 */
export function botCardRegistryOf(context: BotCardRenderContext): ChatCardRegistry {
  const { answering } = context;
  const renderers: Record<string, (payload: unknown) => ReactNode> = {
    "bot/routine-badge": () => <RoutineBadge />,
    "bot/trader-chip": (payload) => (
      <TraderChip
        userId={as<{ userId?: string }>(payload).userId}
        address={as<{ address: string }>(payload).address}
      />
    ),
    "bot/skill-refs": (payload) => (
      <SkillRefChips
        session={context.session}
        demand={context.demand}
        refs={as<readonly SkillRef[]>(payload)}
      />
    ),
    "bot/entry-note": (payload) => {
      const note = as<{ entry: "app" | "telegram"; forwarded: boolean; voice: boolean }>(payload);
      return <EntryNote entry={note.entry} forwarded={note.forwarded} voice={note.voice} />;
    },
    "bot/webhook-hidden": () => <WebhookAddressHiddenNotice />,
    "bot/desktop-command": (payload) => (
      <DesktopCommandInput input={as<DesktopCommandInputMetadata | null>(payload)} />
    ),
    "bot/hits": (payload) => {
      const entry = as<{ messageId: string; hits: readonly RunHit[] }>(payload);
      return <HitList id={entry.messageId} hits={entry.hits} />;
    },
    "bot/delivery": (payload) => {
      const entry = as<{ messageId: string; delivery: RunDelivery }>(payload);
      return <BotDeliveryCard id={entry.messageId} delivery={entry.delivery} />;
    },
    "bot/memory-notes": (payload) => (
      <BotMemoryNotes
        notes={as<readonly ProfileMemoryNote[]>(payload)}
        undo={context.memoryUndo}
        onOpenProfile={context.onOpenProfile}
      />
    ),
    "bot/skill-notes": (payload) => (
      <BotSkillNotes notes={as<readonly SkillWriteNote[]>(payload)} undo={context.skillUndo} />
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
        <View testID={`bot-sources-${entry.messageId}`} className="gap-[6px]">
          {entry.sources.map((source, index) => (
            <BotSourceCard key={source.url} source={source} index={index} />
          ))}
        </View>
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
        botName={context.botName}
        summary={as<RunSummaryMetadata>(payload)}
      />
    ),
  };
  return { renderers };
}
