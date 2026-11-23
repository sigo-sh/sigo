import type { GrantLevel, WriteMode } from "./connection";

// 连接生命周期审计（ADR-0299 §6，SIGLA-2398）：所有者级事件（`bot_id` 为空，删 bot 保留），只记 id、connector、级别、确认方式与 client——
// 不记别名、对方账号与任何内容。不投影成连接页时间线：当前态看连接列表与详情里的授予；厂商撤销失败不告诉所有者（ADR-0295 §8）。

/** 授予从哪改的：连接页 / 授予屏（`settings`）、卡上（`approval_card`：「批准并不再询问」或升授予提议）。 */
export type GrantChangeVia = "settings" | "approval_card";

/** `connection_grant_changed` 的 detail：一个 bot 的级别与确认方式前后值。 */
export interface ConnectionGrantChange {
  readonly connectionId: string;
  readonly connector: string;
  readonly botId: string;
  readonly from: GrantLevel;
  readonly to: GrantLevel;
  readonly writeModeFrom: WriteMode;
  readonly writeMode: WriteMode;
  readonly via: GrantChangeVia;
  /** 哪一端（会话签发端）；策略放行等非人操作为 null。 */
  readonly client: string | null;
}

/** 前后没变（级别与确认方式都一样）→ 不记。 */
export function grantChanged(change: ConnectionGrantChange): boolean {
  return change.from !== change.to || change.writeModeFrom !== change.writeMode;
}
