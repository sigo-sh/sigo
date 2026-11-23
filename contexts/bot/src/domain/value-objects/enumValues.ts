// 封闭集合的取值清单（CONTEXT.md 术语表）：零运行时依赖，经 `.` 门给 mobile 做线上解码，zod 枚举
//（`enums.ts`，`/server` 门）也从这里建——两端同一份，不各抄一遍。

export const OWNER_STATUSES = ["active", "stopped", "dormant"] as const;
/** 额度桶种类（ADR-0239 §4）：每日额度 / 起步额度。新种类只是新桶，扣费规则不变。 */
export const ALLOWANCE_BUCKET_KINDS = ["daily", "starter"] as const;
export const TEMPLATE_KEYS = ["morning_brief", "risk_watch", "trade_review"] as const;
/**
 * 画像条目来源（ADR-0242 §13，SIGLA-2022）：用户自己写 / bot 提议经确认卡批准 / bot 在未污染的聊天 Run 里按用户原话自动写。
 * 用户手动改写过的条目一律归 `user`。
 */
export const PROFILE_ENTRY_SOURCES = ["user", "bot_confirmed", "bot_auto"] as const;
