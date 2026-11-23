// 交易场所（venue）封闭集合：委托授权、执行账本按它记归属。零运行时依赖。
//
// 每个 bot 看不看得到某个 venue 的 tool 不在这里定，归连接授予（ADR-0290 §3，SIGLA-2390）。

/** 每份 `kind: venue` 的 Connector 清单的 `id` 必须在这里（toolPacks 测试守）。 */
export const VENUES = ["hl"] as const;
export type Venue = (typeof VENUES)[number];
