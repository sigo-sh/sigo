// social 的 DO → DO / D1 投影类 topic 要最终一致（ADR-0330 §2）：原本无限重试，迁到 outbox 后也不许满次数置 dead——
// 否则 15–25 分钟后放弃，成员收件箱 / 群目录 / 私信会话列表永久漂移（SIG-52 review #5）。退避封顶照旧（10 分钟）。
import { OUTBOX_RETRY_FOREVER } from "@sigla/durable-work";

import { DM_FANOUT_TOPIC } from "./dm/fanoutOutbox";
import { GROUP_DIGEST_TOPIC } from "./group/access/groupDigest";
import { GROUP_MENTION_TOPIC } from "./group/groupMentionOutbox";
import { GROUP_PROJECTION_TOPIC } from "./group/groupProjectionOutbox";

/** 传给 `drainOutbox` 的 `maxAttemptsByTopic`：social 投影类 topic 永不置 dead。 */
export const SOCIAL_PROJECTION_MAX_ATTEMPTS: Readonly<Record<string, number>> = {
  [GROUP_PROJECTION_TOPIC.name]: OUTBOX_RETRY_FOREVER,
  [GROUP_MENTION_TOPIC.name]: OUTBOX_RETRY_FOREVER,
  [GROUP_DIGEST_TOPIC.name]: OUTBOX_RETRY_FOREVER,
  [DM_FANOUT_TOPIC.name]: OUTBOX_RETRY_FOREVER,
};
