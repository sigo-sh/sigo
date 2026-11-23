// `propose_connection_grant` 的线上契约（原住 bot 的 `proposalProtocol`，随 connectors 搬来，SIG-143）。

/**
 * 提议升某个 bot 对某个连接的授予（ADR-0290 §4 / ADR-0295 §9，SIGLA-2396）：只读升 Write、或 Write 上切自有写自动执行。恒进确认卡，
 * 污染 Run 里直接拒（ADR-0292 §7）。
 */
export const PROPOSE_CONNECTION_GRANT_TOOL = "propose_connection_grant";

/**
 * `propose_connection_grant` 批准后的执行结果（SIGLA-2396）：已生效 / 被拒。
 * - `connection_unavailable`：连接已断开 / 待重新授权，或 bot 已删；
 * - `needs_authorization`：连接还没有写所需的 scope（批准端须先走增量授权，正常不会落到这里，兜底）。
 */
export const CONNECTION_GRANT_REJECTIONS = [
  "connection_unavailable",
  "needs_authorization",
] as const;
export type ConnectionGrantRejection = (typeof CONNECTION_GRANT_REJECTIONS)[number];

export type ConnectionGrantProposalResult =
  | {
      readonly ok: true;
      readonly connectionId: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: ConnectionGrantRejection;
      readonly message: string;
    };

/**
 * `propose_connection_grant` 的意图（SIGLA-2396，ADR-0295 §9）：建卡那一刻的连接快照 + 改后的确认方式。别名与外部账号来自所有者自己的
 * 连接，理由是模型写的一句话（按纯文本展示）。
 */
export interface ProposedConnectionGrant {
  readonly connectionId: string;
  readonly connectorId: string;
  /** connector 品牌名（`Google Calendar`），不进 i18n。 */
  readonly title: string;
  readonly alias: string;
  readonly externalAccount: string | null;
  /** 只读升 Write（true）；已是 Write、只切确认方式（false）。 */
  readonly upgrade: boolean;
  /** 改后的确认方式：`auto_own` = 写进所有者自己空间的不再逐次问。 */
  readonly autoOwn: boolean;
  readonly reason: string;
}
