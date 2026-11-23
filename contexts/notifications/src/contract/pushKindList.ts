// 推送种类清单：契约（订阅端点入参）与领域（`pushKind` / 车道表）共用的唯一一份，契约树内无外部依赖。

/**
 * 代码里有发送逻辑的推送种类。`sign` = 手机待签请求（ADR-0207 §2）；`strategy` = 部署通知（SIGLA-1879）；
 * `dm` / `dm_request` = 私信新消息 / 消息请求（ADR-0252 §9）；`group_mention` / `group_reply` = 群里被 @ / 被回复（PRD §F）；
 * `group_digest` = 私密群 `all` 的 60 秒合并摘要（ADR-0281 §6）。能开通 / 投递的种类 = 这里 ∩ 库里 `push_kinds` 登记过的。
 */
export const PUSH_KINDS = [
  "fills",
  "bot",
  "sign",
  "strategy",
  "dm",
  "dm_request",
  "group_mention",
  "group_reply",
  "group_digest",
] as const;
