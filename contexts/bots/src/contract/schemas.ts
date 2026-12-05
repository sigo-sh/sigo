import { z } from "zod";

import { BOT_PRESET_IDS, type BotAvatar, type BotAvatarTone, type BotPresetId } from "./presets.ts";

/** Migration namespace for the `@sigo/bots` bounded context (ADR-0031). */
export const BOTS_NAMESPACE = "bots" as const;

/** Required SQLite table/index/trigger prefix for `@sigo/bots` in `bots.sqlite`. */
export const BOTS_TABLE_PREFIX = "bot_" as const;

/** Companion HTTP API paths for the Bots vertical slice (POST-only per ADR-0014). */
export const BOT_API_PATHS: {
  readonly list: "/api/bots";
  readonly create: "/api/bots/create";
  readonly get: "/api/bots/get";
  readonly message: "/api/bots/message";
  readonly stream: "/api/bots/stream";
  readonly markRead: "/api/bots/mark-read";
  readonly update: "/api/bots/update";
  readonly getDocument: "/api/bots/documents/get";
  readonly saveDocument: "/api/bots/documents/save";
  readonly delete: "/api/bots/delete";
} = {
  list: "/api/bots",
  create: "/api/bots/create",
  get: "/api/bots/get",
  message: "/api/bots/message",
  stream: "/api/bots/stream",
  markRead: "/api/bots/mark-read",
  update: "/api/bots/update",
  getDocument: "/api/bots/documents/get",
  saveDocument: "/api/bots/documents/save",
  delete: "/api/bots/delete",
};

export const BOT_RUNTIME_TARGETS = ["local", "cloud"] as const;
export type BotRuntimeTarget = (typeof BOT_RUNTIME_TARGETS)[number];

export const BOT_STATUSES = ["active", "paused", "quota_exhausted"] as const;
export type BotStatus = (typeof BOT_STATUSES)[number];

export const BOT_AGENT_DRIVERS = ["claude-code", "codex", "opencode"] as const;
export type BotAgentDriver = (typeof BOT_AGENT_DRIVERS)[number];

export const BOT_DOCUMENT_KINDS = ["soul", "memory"] as const;
export type BotDocumentKind = (typeof BOT_DOCUMENT_KINDS)[number];

export const BOT_ID_PATTERN: RegExp = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/;
export const botIdSchema: z.ZodString = z.string().regex(BOT_ID_PATTERN);

export const botPresetIdSchema: z.ZodType<BotPresetId> = z.enum(BOT_PRESET_IDS);
export const botRuntimeTargetSchema: z.ZodType<BotRuntimeTarget> = z.enum(BOT_RUNTIME_TARGETS);
export const botStatusSchema: z.ZodType<BotStatus> = z.enum(BOT_STATUSES);
export const botAgentDriverSchema: z.ZodType<BotAgentDriver> = z.enum(BOT_AGENT_DRIVERS);
export const botDocumentKindSchema: z.ZodType<BotDocumentKind> = z.enum(BOT_DOCUMENT_KINDS);

export const botAvatarToneSchema: z.ZodType<BotAvatarTone> = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);

export const botAvatarSchema: z.ZodType<BotAvatar> = z.object({
  seed: z.number().int().min(1).max(9999),
  tone: botAvatarToneSchema,
});

/** Summary row rendered in the sidebar Bots list and header capsule. */
export interface BotSummary {
  readonly id: string;
  readonly environmentId: string;
  readonly name: string;
  readonly preset: BotPresetId;
  readonly avatar: BotAvatar;
  readonly responsibility: string;
  readonly runtime: BotRuntimeTarget;
  readonly agentDriver: BotAgentDriver;
  readonly status: BotStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastActivityAt: number;
  readonly lastMessagePreview: string;
  readonly lastMessageSeq: number;
  readonly readSeq: number;
  readonly unread: boolean;
  readonly needsYouCount: number;
  readonly inProgressCount: number;
  readonly pausedAt: number | null;
  readonly soulUpdatedAt: number;
  readonly soulUpdatedBy: "user" | "bot";
  readonly memoryUpdatedAt: number;
  readonly memoryUpdatedBy: "user" | "bot";
  readonly memoryNoteCount: number;
}

export const botSummarySchema: z.ZodType<BotSummary> = z.object({
  id: botIdSchema,
  environmentId: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  preset: botPresetIdSchema,
  avatar: botAvatarSchema,
  responsibility: z.string().max(2000),
  runtime: botRuntimeTargetSchema,
  agentDriver: botAgentDriverSchema,
  status: botStatusSchema,
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  lastActivityAt: z.number().int(),
  lastMessagePreview: z.string().max(400),
  lastMessageSeq: z.number().int().nonnegative(),
  readSeq: z.number().int().nonnegative(),
  unread: z.boolean(),
  needsYouCount: z.number().int().nonnegative(),
  inProgressCount: z.number().int().nonnegative(),
  pausedAt: z.number().int().nullable(),
  soulUpdatedAt: z.number().int(),
  soulUpdatedBy: z.enum(["user", "bot"]),
  memoryUpdatedAt: z.number().int(),
  memoryUpdatedBy: z.enum(["user", "bot"]),
  memoryNoteCount: z.number().int().nonnegative(),
});

/** Individual entry inside a collapsed `"Worked for ..."` activity summary line. */
export type BotActivityEntry =
  | {
      readonly kind: "memory_receipt";
      readonly id: string;
      readonly summary: string;
      readonly addedLine: string;
      readonly createdAt: number;
    }
  | {
      readonly kind: "tool_activity";
      readonly id: string;
      readonly toolName: string;
      readonly summary: string;
      readonly createdAt: number;
    }
  | {
      readonly kind: "turn_steered";
      readonly id: string;
      readonly summary: string;
      readonly createdAt: number;
    };

export const botActivityEntrySchema: z.ZodType<BotActivityEntry> = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("memory_receipt"),
    id: z.string().min(1).max(128),
    summary: z.string().min(1).max(400),
    addedLine: z.string().min(1).max(2000),
    createdAt: z.number().int(),
  }),
  z.object({
    kind: z.literal("tool_activity"),
    id: z.string().min(1).max(128),
    toolName: z.string().min(1).max(128),
    summary: z.string().min(1).max(400),
    createdAt: z.number().int(),
  }),
  z.object({
    kind: z.literal("turn_steered"),
    id: z.string().min(1).max(128),
    summary: z.string().min(1).max(400),
    createdAt: z.number().int(),
  }),
]);

/** Normalized item in a Bot's single continuous BotConversation (persisted in `bot_conversation_items`). */
export type BotConversationItem =
  | {
      readonly kind: "user_message";
      readonly id: string;
      readonly botId: string;
      readonly seq: number;
      readonly turnId: string;
      readonly text: string;
      readonly steered?: boolean | undefined;
      readonly createdAt: number;
    }
  | {
      readonly kind: "assistant_message";
      readonly id: string;
      readonly botId: string;
      readonly seq: number;
      readonly turnId: string;
      readonly text: string;
      readonly durationMs?: number | undefined;
      readonly createdAt: number;
    }
  | {
      readonly kind: "activity_summary";
      readonly id: string;
      readonly botId: string;
      readonly seq: number;
      readonly turnId: string;
      readonly label: string;
      readonly durationMs: number;
      readonly entries: readonly BotActivityEntry[];
      readonly createdAt: number;
    }
  | {
      readonly kind: "system_notice";
      readonly id: string;
      readonly botId: string;
      readonly seq: number;
      readonly code: "created" | "paused" | "resumed";
      readonly text: string;
      readonly createdAt: number;
    };

export const botConversationItemSchema: z.ZodType<BotConversationItem> = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("user_message"),
      id: z.string().min(1).max(128),
      botId: botIdSchema,
      seq: z.number().int().positive(),
      turnId: z.string().min(1).max(128),
      text: z.string(),
      steered: z.boolean().optional(),
      createdAt: z.number().int(),
    }),
    z.object({
      kind: z.literal("assistant_message"),
      id: z.string().min(1).max(128),
      botId: botIdSchema,
      seq: z.number().int().positive(),
      turnId: z.string().min(1).max(128),
      text: z.string(),
      durationMs: z.number().int().nonnegative().optional(),
      createdAt: z.number().int(),
    }),
    z.object({
      kind: z.literal("activity_summary"),
      id: z.string().min(1).max(128),
      botId: botIdSchema,
      seq: z.number().int().positive(),
      turnId: z.string().min(1).max(128),
      label: z.string().min(1).max(120),
      durationMs: z.number().int().nonnegative(),
      entries: z.array(botActivityEntrySchema),
      createdAt: z.number().int(),
    }),
    z.object({
      kind: z.literal("system_notice"),
      id: z.string().min(1).max(128),
      botId: botIdSchema,
      seq: z.number().int().positive(),
      code: z.enum(["created", "paused", "resumed"]),
      text: z.string().min(1).max(400),
      createdAt: z.number().int(),
    }),
  ],
);

/** Editable Bot document (`SOUL.md` or `MEMORY.md`) stored on disk inside the Bot directory. */
export interface BotDocument {
  readonly kind: BotDocumentKind;
  readonly fileName: "SOUL.md" | "MEMORY.md";
  readonly content: string;
  readonly updatedAt: number;
  readonly updatedBy: "user" | "bot";
}

export const botDocumentSchema: z.ZodType<BotDocument> = z.object({
  kind: botDocumentKindSchema,
  fileName: z.enum(["SOUL.md", "MEMORY.md"]),
  content: z.string().max(256_000),
  updatedAt: z.number().int(),
  updatedBy: z.enum(["user", "bot"]),
});

/** Snapshot of an in-flight BotTurn while streaming. */
export interface ActiveBotTurn {
  readonly turnId: string;
  readonly startedAt: number;
  readonly partialText: string;
}

export const activeBotTurnSchema: z.ZodType<ActiveBotTurn> = z.object({
  turnId: z.string().min(1).max(128),
  startedAt: z.number().int(),
  partialText: z.string(),
});

// ---- Request & Response Wire Schemas ----

export interface CreateBotRequest {
  readonly name: string;
  readonly preset: BotPresetId;
  readonly avatar: BotAvatar;
  readonly responsibility?: string | undefined;
  readonly runtime?: BotRuntimeTarget | undefined;
  readonly agentDriver?: BotAgentDriver | undefined;
  readonly imports?:
    | {
        readonly soul?: string | undefined;
        readonly memory?: string | undefined;
        readonly agents?: string | undefined;
      }
    | undefined;
}

export const createBotRequestSchema: z.ZodType<CreateBotRequest> = z.object({
  name: z.string().trim().min(1).max(80),
  preset: botPresetIdSchema,
  avatar: botAvatarSchema,
  responsibility: z.string().max(2000).optional(),
  runtime: botRuntimeTargetSchema.optional(),
  agentDriver: botAgentDriverSchema.optional(),
  imports: z
    .object({
      soul: z.string().max(128_000).optional(),
      memory: z.string().max(128_000).optional(),
      agents: z.string().max(128_000).optional(),
    })
    .optional(),
});

export interface CreateBotResponse {
  readonly bot: BotSummary;
  readonly items: readonly BotConversationItem[];
  readonly documents: readonly BotDocument[];
}

export const createBotResponseSchema: z.ZodType<CreateBotResponse> = z.object({
  bot: botSummarySchema,
  items: z.array(botConversationItemSchema),
  documents: z.array(botDocumentSchema),
});

export interface ListBotsResponse {
  readonly environmentId: string;
  readonly revision: number;
  readonly bots: readonly BotSummary[];
}

export const listBotsResponseSchema: z.ZodType<ListBotsResponse> = z.object({
  environmentId: z.string().min(1).max(128),
  revision: z.number().int().nonnegative(),
  bots: z.array(botSummarySchema),
});

export interface GetBotRequest {
  readonly botId: string;
}

export const getBotRequestSchema: z.ZodType<GetBotRequest> = z.object({
  botId: botIdSchema,
});

export interface GetBotResponse {
  readonly bot: BotSummary;
  readonly items: readonly BotConversationItem[];
  readonly documents: readonly BotDocument[];
  readonly activeTurn: ActiveBotTurn | null;
}

export const getBotResponseSchema: z.ZodType<GetBotResponse> = z.object({
  bot: botSummarySchema,
  items: z.array(botConversationItemSchema),
  documents: z.array(botDocumentSchema),
  activeTurn: activeBotTurnSchema.nullable(),
});

export interface SendBotMessageRequest {
  readonly botId: string;
  readonly text: string;
  readonly operationId: string;
}

export const sendBotMessageRequestSchema: z.ZodType<SendBotMessageRequest> = z.object({
  botId: botIdSchema,
  text: z.string().trim().min(1).max(32_000),
  operationId: z.string().min(1).max(128),
});

export interface SendBotMessageResponse {
  readonly bot: BotSummary;
  readonly turnId: string;
  readonly userItem: BotConversationItem;
  readonly steered: boolean;
}

export const sendBotMessageResponseSchema: z.ZodType<SendBotMessageResponse> = z.object({
  bot: botSummarySchema,
  turnId: z.string().min(1).max(128),
  userItem: botConversationItemSchema,
  steered: z.boolean(),
});

export interface MarkBotReadRequest {
  readonly botId: string;
  readonly readSeq: number;
}

export const markBotReadRequestSchema: z.ZodType<MarkBotReadRequest> = z.object({
  botId: botIdSchema,
  readSeq: z.number().int().nonnegative(),
});

export interface MarkBotReadResponse {
  readonly bot: BotSummary;
}

export const markBotReadResponseSchema: z.ZodType<MarkBotReadResponse> = z.object({
  bot: botSummarySchema,
});

export interface UpdateBotRequest {
  readonly botId: string;
  readonly action: "pause" | "resume" | "rename";
  readonly name?: string | undefined;
}

export const updateBotRequestSchema: z.ZodType<UpdateBotRequest> = z.object({
  botId: botIdSchema,
  action: z.enum(["pause", "resume", "rename"]),
  name: z.string().trim().min(1).max(80).optional(),
});

export interface UpdateBotResponse {
  readonly bot: BotSummary;
}

export const updateBotResponseSchema: z.ZodType<UpdateBotResponse> = z.object({
  bot: botSummarySchema,
});

export interface GetBotDocumentRequest {
  readonly botId: string;
  readonly kind: BotDocumentKind;
}

export const getBotDocumentRequestSchema: z.ZodType<GetBotDocumentRequest> = z.object({
  botId: botIdSchema,
  kind: botDocumentKindSchema,
});

export interface GetBotDocumentResponse {
  readonly document: BotDocument;
}

export const getBotDocumentResponseSchema: z.ZodType<GetBotDocumentResponse> = z.object({
  document: botDocumentSchema,
});

export interface SaveBotDocumentRequest {
  readonly botId: string;
  readonly kind: BotDocumentKind;
  readonly content: string;
}

export const saveBotDocumentRequestSchema: z.ZodType<SaveBotDocumentRequest> = z.object({
  botId: botIdSchema,
  kind: botDocumentKindSchema,
  content: z.string().max(256_000),
});

export interface SaveBotDocumentResponse {
  readonly document: BotDocument;
  readonly bot: BotSummary;
}

export const saveBotDocumentResponseSchema: z.ZodType<SaveBotDocumentResponse> = z.object({
  document: botDocumentSchema,
  bot: botSummarySchema,
});

export interface DeleteBotRequest {
  readonly botId: string;
}

export const deleteBotRequestSchema: z.ZodType<DeleteBotRequest> = z.object({
  botId: botIdSchema,
});

export interface DeleteBotResponse {
  readonly deleted: true;
  readonly botId: string;
}

export const deleteBotResponseSchema: z.ZodType<DeleteBotResponse> = z.object({
  deleted: z.literal(true),
  botId: botIdSchema,
});

export interface BotStreamRequest {
  readonly botId?: string | undefined;
}

export const botStreamRequestSchema: z.ZodType<BotStreamRequest> = z.object({
  botId: botIdSchema.optional(),
});

/** NDJSON stream events emitted by Companion `/api/bots/stream`. */
export type BotStreamEvent =
  | {
      readonly kind: "snapshot";
      readonly revision: number;
      readonly environmentId: string;
      readonly bots: readonly BotSummary[];
      readonly conversation?: GetBotResponse | undefined;
    }
  | {
      readonly kind: "bots_updated";
      readonly revision: number;
      readonly bots: readonly BotSummary[];
    }
  | {
      readonly kind: "conversation_item";
      readonly revision: number;
      readonly botId: string;
      readonly item: BotConversationItem;
    }
  | {
      readonly kind: "turn_delta";
      readonly revision: number;
      readonly botId: string;
      readonly turnId: string;
      readonly text: string;
    }
  | {
      readonly kind: "turn_finished";
      readonly revision: number;
      readonly botId: string;
      readonly turnId: string;
      readonly status: "done" | "unanswered" | "aborted";
      readonly bot: BotSummary;
    }
  | {
      readonly kind: "documents_updated";
      readonly revision: number;
      readonly botId: string;
      readonly documents: readonly BotDocument[];
      readonly bot: BotSummary;
    }
  | {
      readonly kind: "bot_deleted";
      readonly revision: number;
      readonly botId: string;
    }
  | {
      readonly kind: "heartbeat";
      readonly revision: number;
      readonly at: number;
    };

export const botStreamEventSchema: z.ZodType<BotStreamEvent> = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("snapshot"),
    revision: z.number().int().nonnegative(),
    environmentId: z.string().min(1).max(128),
    bots: z.array(botSummarySchema),
    conversation: getBotResponseSchema.optional(),
  }),
  z.object({
    kind: z.literal("bots_updated"),
    revision: z.number().int().nonnegative(),
    bots: z.array(botSummarySchema),
  }),
  z.object({
    kind: z.literal("conversation_item"),
    revision: z.number().int().nonnegative(),
    botId: botIdSchema,
    item: botConversationItemSchema,
  }),
  z.object({
    kind: z.literal("turn_delta"),
    revision: z.number().int().nonnegative(),
    botId: botIdSchema,
    turnId: z.string().min(1).max(128),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("turn_finished"),
    revision: z.number().int().nonnegative(),
    botId: botIdSchema,
    turnId: z.string().min(1).max(128),
    status: z.enum(["done", "unanswered", "aborted"]),
    bot: botSummarySchema,
  }),
  z.object({
    kind: z.literal("documents_updated"),
    revision: z.number().int().nonnegative(),
    botId: botIdSchema,
    documents: z.array(botDocumentSchema),
    bot: botSummarySchema,
  }),
  z.object({
    kind: z.literal("bot_deleted"),
    revision: z.number().int().nonnegative(),
    botId: botIdSchema,
  }),
  z.object({
    kind: z.literal("heartbeat"),
    revision: z.number().int().nonnegative(),
    at: z.number().int(),
  }),
]);

// ---- Pure Domain Helpers ----

/** Whether a Bot has messages newer than the synced multi-device `readSeq`. */
export function isBotUnread(bot: Pick<BotSummary, "lastMessageSeq" | "readSeq">): boolean {
  return bot.lastMessageSeq > bot.readSeq;
}

/** Format elapsed turn work duration into the collapsed activity pill copy (e.g., `"Worked for 4s"`, `"Worked for 6m"`). */
export function formatWorkedDuration(durationMs: number): string {
  const safeMs = Math.max(0, Math.round(durationMs));
  const seconds = Math.max(1, Math.round(safeMs / 1000));
  if (seconds < 60) return `Worked for ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Worked for ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `Worked for ${hours}h ${remMinutes}m` : `Worked for ${hours}h`;
}

/**
 * Partition sidebar Bots per Decision 0051:
 * Manually paused Bots with nothing pending (`needsYouCount === 0 && inProgressCount === 0`)
 * fold into `"Paused N"`, unless that Bot is currently open (`openBotId`).
 */
export function partitionSidebarBots(
  bots: readonly BotSummary[],
  openBotId?: string,
): { readonly visible: readonly BotSummary[]; readonly pausedFolded: readonly BotSummary[] } {
  const visible: BotSummary[] = [];
  const pausedFolded: BotSummary[] = [];
  for (const bot of bots) {
    const canFold =
      bot.status === "paused" &&
      bot.needsYouCount === 0 &&
      bot.inProgressCount === 0 &&
      bot.id !== openBotId;
    if (canFold) {
      pausedFolded.push(bot);
    } else {
      visible.push(bot);
    }
  }
  return { visible, pausedFolded };
}

/** Extract a single-line tooltip preview (last sentence or compact excerpt) from message text. */
export function truncatePreview(text: string, maxLength = 160): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

/** Compact relative timestamp for sidebar Bot rows (e.g., `"just now"`, `"2m"`, `"1h"`, `"3d"`). */
export function formatBotRelativeTime(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d`;
}
