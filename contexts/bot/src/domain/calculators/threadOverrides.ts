// 线程消息的编辑 / 撤回投影（SIG-256，ADR-0365 §8）：消息本体留在 Think session，覆写按 message id 读出时套上。
// 同步帧 / reset / loadOlder 与模型上下文共用一套替换规则；撤回的消息在界面上是墓碑、在模型上下文里整条不出现。
import type { UIMessage } from "ai";

import { isTelegramUntrustedBlock } from "../channel/telegramInbound";
import type { ThreadOverrideRecord } from "../entities/threadOverride";
import {
  MESSAGE_EDITED_AT_METADATA_KEY,
  MESSAGE_REMOVED_METADATA_KEY,
} from "../value-objects/threadOverrides";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 这条落盘消息是不是所有者自己发的（编辑 / 撤回只对自己的消息开放）：只有 `user`，且不是 Routine 派活 /
 * 后台命令唤起的输入（后两者同样以 `user` 角色落盘，但不是本人发言）。
 */
export function isThreadOwnerMessage(message: UIMessage): boolean {
  if (message.role !== "user") return false;
  if (!isRecord(message.metadata)) return true;
  const source = message.metadata["source"];
  return source !== "routine" && source !== "desktop_command";
}

/** 剥掉客户端可能伪造的覆写键；没有覆写时保留原有 metadata 对象（不白拷贝）。 */
function metadataWithoutOverrides(metadata: unknown): {
  readonly metadata: Record<string, unknown> | null;
  readonly changed: boolean;
} {
  if (!isRecord(metadata)) return { metadata: null, changed: false };
  const {
    [MESSAGE_EDITED_AT_METADATA_KEY]: _editedAt,
    [MESSAGE_REMOVED_METADATA_KEY]: _removed,
    ...rest
  } = metadata;
  return {
    metadata: rest,
    changed: MESSAGE_EDITED_AT_METADATA_KEY in metadata || MESSAGE_REMOVED_METADATA_KEY in metadata,
  };
}

/** 用覆写后的正文替换所有者自己那段文字；Telegram 转发的第三方数据块保持原位（不是本人发言）。 */
function withEditedText(message: UIMessage, body: string): UIMessage {
  const parts: UIMessage["parts"] = [];
  let inserted = false;
  for (const part of message.parts) {
    if (part.type === "text" && !isTelegramUntrustedBlock(part.text)) {
      if (!inserted) {
        parts.push({ type: "text", text: body });
        inserted = true;
      }
      continue;
    }
    parts.push(part);
  }
  if (!inserted) parts.unshift({ type: "text", text: body });
  return { ...message, parts };
}

/** 一条消息套上覆写；`removed` = 内容整条清空（墓碑）。没有覆写且没有伪造键 → 原对象。 */
function withOverride(
  message: UIMessage,
  override: ThreadOverrideRecord | undefined,
  removed: boolean,
): UIMessage {
  const clean = metadataWithoutOverrides(message.metadata);
  if (override === undefined) {
    return clean.changed ? { ...message, metadata: clean.metadata ?? {} } : message;
  }
  const base = clean.metadata ?? {};
  if (removed) {
    return {
      ...message,
      parts: [],
      metadata: { ...base, [MESSAGE_REMOVED_METADATA_KEY]: "author" },
    };
  }
  if (override.editedAt !== null && override.body !== null) {
    return {
      ...withEditedText(message, override.body),
      metadata: { ...base, [MESSAGE_EDITED_AT_METADATA_KEY]: override.editedAt },
    };
  }
  return { ...message, metadata: base };
}

/**
 * 线程回读的投影：编辑后的正文替换原文，撤回的消息保留（内容清空 + `metadata.removed`），界面画墓碑。
 * 没有覆写的消息原样返回，调用方不必为整条线程复制对象。
 */
export function attachThreadOverrides(
  messages: readonly UIMessage[],
  overrides: ReadonlyMap<string, ThreadOverrideRecord>,
): UIMessage[] {
  return messages.map((message) => {
    const override = overrides.get(message.id);
    return withOverride(message, override, override?.removedAt != null);
  });
}

/**
 * 模型上下文的投影：撤回的消息整条不出现（不让模型再引用已经被撤回的内容），编辑后的正文替换原文。
 * 没有任何覆写 → null（不替换 Think 的默认转换）。
 */
export function historyWithThreadOverrides(
  messages: readonly UIMessage[],
  overrides: ReadonlyMap<string, ThreadOverrideRecord>,
): UIMessage[] | null {
  let changed = false;
  const history: UIMessage[] = [];
  for (const message of messages) {
    const override = overrides.get(message.id);
    if (override === undefined) {
      history.push(message);
      continue;
    }
    changed = true;
    if (override.removedAt !== null) continue;
    history.push(withOverride(message, override, false));
  }
  return changed ? history : null;
}
