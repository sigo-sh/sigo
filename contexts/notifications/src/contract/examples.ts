import type {
  BotPushIntent,
  DmPushIntent,
  DmReadSyncMessage,
  FillPushIntent,
  GroupDigestPushIntent,
  GroupPushIntent,
  SignPushIntent,
  StrategyPushIntent,
} from "./pushIntents";

// 每种意图至少一份样例（ADR-0319 §1）：契约兼容测试用它们跨版本互解析，生产方的测试也可直接拿来组意图。

const userId = "0b7c6c1e-58a4-4c4a-9d55-2f8a3d0f6a11";
const expiresAt = "2026-11-18T12:05:00.000Z";

export const pushIntentExamples = {
  bot: {
    v: 1,
    kind: "bot",
    intentId: "run-01JD3V8W6Q2Y7Z0M4N5P6R7S8T:0",
    userId,
    thread: { botId: "bot-1", botName: "Risk Watch", messageId: "msg-1" },
    template: { key: "routine_hit", event: "liquidation_distance", coin: "BTC" },
    expiresAt,
  },
  botOwnerNotice: {
    v: 1,
    kind: "bot",
    intentId: "owner:credential:1",
    userId,
    thread: null,
    template: { key: "credential_invalid", provider: "DeepSeek", scope: "both" },
    expiresAt,
  },
  strategy: {
    v: 1,
    kind: "strategy",
    intentId: "strategy:5d1f2c7e-3b9a-4e0f-8c1d-6a2b3c4d5e6f:opened:1763467200000",
    userId,
    deploymentId: "5d1f2c7e-3b9a-4e0f-8c1d-6a2b3c4d5e6f",
    scriptName: "BTC trend",
    coin: "BTC",
    notice: "opened",
    expiresAt,
  },
  fills: {
    v: 1,
    kind: "fills",
    intentId: "fills-5d1f2c7e3b9a4e0f8c1d6a2b3c4d5e6f",
    userId,
    coin: "@107",
    occurredAt: "2026-11-18T12:00:00.000Z",
    expiresAt,
  },
  sign: {
    v: 1,
    kind: "sign",
    intentId: "sign:7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d",
    userId,
    requestId: "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d",
    signKind: "withdraw",
    expiresAt,
  },
  dm: {
    v: 1,
    kind: "dm",
    intentId: "dm:dm_abcdefgh:3",
    userId,
    conversationId: "dm_abcdefgh",
    seq: 3,
    expiresAt,
  },
  groupMention: {
    v: 1,
    kind: "group_mention",
    intentId: "group:01JD3V8W6Q2Y7Z0M4N5P6R7S8T",
    userId,
    groupId: "grp_01JD3V8W6Q2Y7Z0M4N5P6R7S8T",
    messageId: "01JD3V8W6Q2Y7Z0M4N5P6R7S8V",
    expiresAt,
  },
  groupDigest: {
    v: 1,
    kind: "group_digest",
    intentId: "digest:01JD3V8W6Q2Y7Z0M4N5P6R7S8T",
    userId,
    groupId: "grp_01JD3V8W6Q2Y7Z0M4N5P6R7S8T",
    messageId: "01JD3V8W6Q2Y7Z0M4N5P6R7S8V",
    expiresAt,
  },
} as const satisfies {
  bot: BotPushIntent;
  botOwnerNotice: BotPushIntent;
  strategy: StrategyPushIntent;
  fills: FillPushIntent;
  sign: SignPushIntent;
  dm: DmPushIntent;
  groupMention: GroupPushIntent;
  groupDigest: GroupDigestPushIntent;
};

export const dmReadSyncExample = {
  v: 1,
  kind: "dm_read",
  userId,
} as const satisfies DmReadSyncMessage;
