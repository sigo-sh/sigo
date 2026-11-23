// Bot 线程的组合根：把各能力 context 的卡片读模型按消息 part 解成 `BotChatCard`，交给核心投影排成有序内容块
//（ADR-0365 §2，SIG-247）。核心不依赖能力 context（ADR-0327 §1 规则二），跨 context 拼装只能落在壳；
// 卡片解码与去重规则仍在各能力 context（同 `threadCards.ts` / `proposalCards.ts`）。
import type { UIMessage } from "ai";

import {
  getToolName,
  isToolUIPart,
  WEB_TOOL_NAMES,
  type ApprovalThreadIndex,
} from "@sigla/agent-tooling";
import type {
  BotChatCard,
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

import { approvalReceiptCardsOf, proposalsOf, type ProposalCard } from "./proposalCards";
import { threadCardKey, threadCardsOf, type ThreadCard } from "./threadCards";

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

const NO_CARDS: readonly BotChatCard[] = [];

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
      if (hits !== null && hits.length > 0) trailing.push(card("bot/hits", hits));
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
  const untrustedDomains = runSummaryOf(message.metadata)?.untrustedDomains ?? null;
  const run = runSummaryOf(message.metadata);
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
    const at = partCards[index]!;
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
      const cards = partCards[index]!;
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

// 类型出口：卡片载荷里的读模型（web 渲染器按这些形状收窄）。
export type BotCardPayloads = {
  readonly "bot/trader-chip": unknown;
  readonly "bot/memory-notes": readonly ProfileMemoryNote[];
  readonly "bot/skill-notes": readonly SkillWriteNote[];
  readonly "bot/computer-card": {
    readonly card: ComputerThreadCard;
    readonly liveTail: string | undefined;
    readonly starting: boolean;
    readonly stoppedByRun: boolean;
  };
  readonly "bot/desktop-card": {
    readonly card: DesktopThreadCard;
    readonly showTargetLabel: boolean;
    readonly key: string;
  };
  readonly "bot/thread-card": ThreadCard;
  readonly "bot/sources": { readonly messageId: string; readonly sources: readonly WebSource[] };
  readonly "bot/proposal": {
    readonly card: ProposalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/skill-write": SkillWriteCard;
  readonly "bot/order": {
    readonly card: OrderApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/cancel": {
    readonly card: CancelApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/modify": {
    readonly card: ModifyApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/tpsl": {
    readonly card: PositionTpslApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/single-write": {
    readonly card: SingleActionWriteCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/batch-order": {
    readonly card: BatchOrderApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/strategy-deployment": {
    readonly card: StrategyDeploymentApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/calendar-event": {
    readonly card: CalendarEventApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/notion-page": {
    readonly card: NotionPageApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/mcp-write": {
    readonly card: McpWriteApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/drive-file": {
    readonly card: DriveFileApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/telegram-message": {
    readonly card: TelegramMessageApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/gmail-email": {
    readonly card: GmailApprovalCard;
    readonly untrustedDomains: readonly string[] | null;
  };
  readonly "bot/receipt": { readonly kind: string; readonly card: unknown };
  readonly "bot/used-skills": RunSummaryMetadata;
  readonly "bot/run-details": RunSummaryMetadata;
  readonly "bot/hits": readonly RunHit[];
  readonly "bot/delivery": { readonly messageId: string; readonly delivery: RunDelivery };
};

export const NO_BOT_CARDS: readonly BotChatCard[] = NO_CARDS;
