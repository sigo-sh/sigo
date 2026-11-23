import {
  registerCardKinds,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import {
  CreateDraftInputSchema,
  GetThreadInputSchema,
  GetThreadOutputSchema,
  GMAIL_CONNECTOR_ID,
  GMAIL_DRAFT_EDITABLE_FIELDS,
  GMAIL_READ_SCOPES,
  GMAIL_SEND_EDITABLE_FIELDS,
  GMAIL_TOOL_NAMES,
  GMAIL_WRITE_SCOPES,
  SearchThreadsInputSchema,
  SearchThreadsOutputSchema,
  SendDraftInputSchema,
} from "./gmailTools";

// `gmail` 清单（SIGLA-2402，ADR-0291 §3.6）：service · native · oauth2，直调 Gmail API v1（官方 MCP 是 Developer Preview 且不能发信）。
// 带发布闸（`releaseGated`）：Google restricted 验证 + CASA 通过、注入防护书面方案、不可训练模型都满足后，由运维写 KV `open` 开放；
// 在那之前只有 staging 白名单里的内部所有者看得到。Google Workspace 内容只进不训练的模型（ADR-0299 §5）。

const READ_FACTS = {
  layer: "connector",
  connector: GMAIL_CONNECTOR_ID,
  effect: "read",
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  cardKinds: [],
} as const satisfies Partial<ToolFacts>;

const WRITE_FACTS = {
  layer: "connector",
  connector: GMAIL_CONNECTOR_ID,
  effect: { approval: "external_write" },
  concurrency: "serial",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  taintSource: false,
} as const satisfies Partial<ToolFacts>;

const TOOLS: readonly ToolContract[] = [
  {
    name: GMAIL_TOOL_NAMES.searchThreads,
    description:
      'Search the owner\'s Gmail with Gmail search syntax. Returns sender, date, system labels and unread state per thread; pass detail "subjects" for subjects and snippets. Read a thread with gmail__get_thread.',
    input: SearchThreadsInputSchema,
    output: SearchThreadsOutputSchema,
    // 主题 / 摘要按需，是 (c)
    facts: { ...READ_FACTS, taintSource: true },
  },
  {
    name: GMAIL_TOOL_NAMES.getThread,
    description:
      "Read one Gmail thread in full (latest 10 messages): sender, recipients, subject, plain-text body, attachment names, and Gmail's DKIM / SPF verdicts.",
    input: GetThreadInputSchema,
    output: GetThreadOutputSchema,
    facts: { ...READ_FACTS, taintSource: true },
  },
  {
    name: GMAIL_TOOL_NAMES.createDraft,
    description:
      "Save a plain-text email as a draft in the owner's Gmail. Nothing is sent. The owner confirms it on a card unless they set this bot to save drafts automatically. To send it, call gmail__send_draft with the returned draft id.",
    input: CreateDraftInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: {
        externalWriteClass: "own",
        // 存草稿 = 追加型（ADR-0292 §6）
        taintedAuto: "additive",
        editableFields: GMAIL_DRAFT_EDITABLE_FIELDS,
      },
      cardKinds: ["gmail.draft"],
    },
  },
  {
    name: GMAIL_TOOL_NAMES.sendDraft,
    description:
      "Send a Gmail draft. Pass only draftId. The owner always reviews the full email (sender, recipients, subject, body, attachments) on a card and may edit it before it is sent; sent email cannot be taken back.",
    input: SendDraftInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: { externalWriteClass: "send", editableFields: GMAIL_SEND_EDITABLE_FIELDS },
      cardKinds: ["gmail.send"],
    },
  },
];

/** 本 connector 产的卡（ADR-0221 §6，`<id>.` 命名空间）。 */
export const GMAIL_CARD_KINDS = registerCardKinds(GMAIL_CONNECTOR_ID, [
  "gmail.draft",
  "gmail.send",
]);

export const GMAIL_CONNECTOR: ConnectorManifest = {
  id: GMAIL_CONNECTOR_ID,
  title: "Gmail",
  kind: "service",
  source: "catalog",
  implementation: "native",
  auth: "oauth2",
  oauth: {
    provider: "google",
    readScopes: GMAIL_READ_SCOPES,
    writeScopes: GMAIL_WRITE_SCOPES,
  },
  egress: ["gmail.googleapis.com"],
  dataUse: "no_training",
  releaseGated: true,
  tools: TOOLS,
  cardKinds: GMAIL_CARD_KINDS.kinds,
};
