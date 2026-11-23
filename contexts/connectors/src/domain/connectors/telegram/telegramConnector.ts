import { registerCardKinds, type ConnectorManifest, type ToolContract } from "@sigla/agent-tooling";

import {
  SendMessageInputSchema,
  TELEGRAM_CONNECTOR_ID,
  TELEGRAM_TOOL_NAMES,
} from "./telegramTools";

// `telegram` 清单（SIGLA-2400，ADR-0291 §3.5）：service · native · account_link。Sigla 每个环境一个平台 bot（token 是 Worker secret，
// 不进连接），所有者用一次性 `/start` 链接把自己的私聊绑上（ADR-0295 §7），连接只存 chat_id（非 secret）。v1 只有一个自有写：给所有者
// 自己发消息（ADR-0290 §2 的例子），用途是让 Routine 把结论推到交易员常驻的 Telegram。发到群或别人是发出，v1 不做。
// 内容使用不设限（`standard`）；出网只到 Bot API。

const TOOLS: readonly ToolContract[] = [
  {
    name: TELEGRAM_TOOL_NAMES.sendMessage,
    description:
      "Send a plain-text message to the owner's own Telegram chat with the Sigla bot (it can only ever go to the owner). Use it to push a result or alert to the owner's phone. Link previews are off.",
    input: SendMessageInputSchema,
    facts: {
      layer: "connector",
      connector: TELEGRAM_CONNECTOR_ID,
      effect: { approval: "external_write" },
      ext: {
        externalWriteClass: "own",
        // 只追加一条消息、收件人恒为所有者本人（ADR-0292 §6 追加型）
        taintedAuto: "additive",
        editableFields: ["text"],
      },
      concurrency: "serial",
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      sources: ["user", "routine"],
      taintSource: false,
      cardKinds: ["telegram.message"],
    },
  },
];

/** 本 connector 产的卡（ADR-0221 §6，`<id>.` 命名空间）。 */
export const TELEGRAM_CARD_KINDS = registerCardKinds(TELEGRAM_CONNECTOR_ID, ["telegram.message"]);

export const TELEGRAM_CONNECTOR: ConnectorManifest = {
  id: TELEGRAM_CONNECTOR_ID,
  title: "Telegram",
  kind: "service",
  source: "catalog",
  implementation: "native",
  auth: "account_link",
  egress: ["api.telegram.org"],
  dataUse: "standard",
  tools: TOOLS,
  cardKinds: TELEGRAM_CARD_KINDS.kinds,
};
