import { z } from "zod";

import { REACTION_MAX_LENGTH } from "../../domain/value-objects/threadAnnotations";
import { MESSAGE_EDIT_MAX_LENGTH } from "../../domain/value-objects/threadOverrides";
import { THREAD_PAGE_SIZE } from "../../domain/value-objects/threadSyncProtocol";

/**
 * `loadOlder` RPC 的入参（SIGLA-1896，ADR-0229 §3）：`[beforeId, limit?]`，limit 缺省 / 上限 {@link THREAD_PAGE_SIZE}。
 * 不合形状 → 回 `invalid_args`，不读线程。
 */
export const LoadOlderArgsSchema = z
  .tuple([z.string().min(1).max(256), z.int().min(1).max(THREAD_PAGE_SIZE).optional()])
  .transform(([beforeId, limit]) => ({ beforeId, limit: limit ?? THREAD_PAGE_SIZE }));

export type LoadOlderArgs = z.output<typeof LoadOlderArgsSchema>;

/**
 * `react` RPC 的入参（SIG-250，ADR-0365 §8）：`[messageId, emoji]`。表情只做长度 / 空白规范化，不限定具体字符；
 * 不合形状 → 回 `invalid_args`，不写库。
 */
export const ReactArgsSchema = z
  .tuple([z.string().min(1).max(256), z.string().min(1).max(REACTION_MAX_LENGTH)])
  .transform(([messageId, emoji]) => ({ messageId, emoji: emoji.trim() }));

export type ReactArgs = z.output<typeof ReactArgsSchema>;

/**
 * `edit` RPC 的入参（SIG-256）：`[messageId, text]`。正文去首尾空白后 1–4000 字；不合形状 → `invalid_args`，不写库。
 */
export const EditArgsSchema = z
  .tuple([z.string().min(1).max(256), z.string().trim().min(1).max(MESSAGE_EDIT_MAX_LENGTH)])
  .transform(([messageId, text]) => ({ messageId, text }));

export type EditArgs = z.output<typeof EditArgsSchema>;

/** `remove` RPC 的入参（SIG-256）：`[messageId]`。 */
export const RemoveArgsSchema = z
  .tuple([z.string().min(1).max(256)])
  .transform(([messageId]) => ({ messageId }));

export type RemoveArgs = z.output<typeof RemoveArgsSchema>;
