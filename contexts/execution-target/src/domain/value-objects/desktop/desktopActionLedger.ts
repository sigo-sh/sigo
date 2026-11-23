// 执行账本的状态（规格 `docs/bot/desktop-node.md` §2，SIGLA-2246）：关联 id = 账本 key，断线不重发、结果补交。
//
// - `dispatched`：已下发、等结果（每台在途数按它算，上限 2）；
// - `settled`：收到结果（含错误结果、确认拒绝 / 超时）；
// - `unresolved`：节点被移除 / 父会话结束，在途的这条结果可能永远不来。

export const DESKTOP_ACTION_STATES = ["dispatched", "settled", "unresolved"] as const;
export type DesktopActionState = (typeof DESKTOP_ACTION_STATES)[number];

/** 等结果的总时限：动作确认本身最长 5 分钟（§4.2），其余留 30 s 给执行与回传。 */
export const DESKTOP_ACTION_TIMEOUT_MS = 5 * 60_000 + 30_000;
