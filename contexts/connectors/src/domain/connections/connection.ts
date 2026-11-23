// 连接与按 bot 授予（ADR-0289 §3 / ADR-0290 §3 / ADR-0295 §4，SIGLA-2390）。零运行时依赖：经 `.` 门给两壳解码与渲染「连接」页。

/** 每个（bot, 连接）的授予级别：`off` 看不到该连接的任何 tool；`read` 只暴露只读 tool；`write` 读写都暴露。 */
export const GRANT_LEVELS = ["off", "read", "write"] as const;
export type GrantLevel = (typeof GRANT_LEVELS)[number];

/**
 * `write` 授予上的对外写确认方式（ADR-0290 §3）：`ask` 每次确认（默认）；`auto_own` 自有写自动执行（条件见 SIGLA-2395）。发出永远逐次
 * 确认；对 HL 不适用（资金写的自动执行归交易策略）。
 */
export const WRITE_MODES = ["ask", "auto_own"] as const;
export type WriteMode = (typeof WRITE_MODES)[number];
export const DEFAULT_WRITE_MODE: WriteMode = "ask";

export function isWriteMode(value: unknown): value is WriteMode {
  return (WRITE_MODES as readonly unknown[]).includes(value);
}

/** 连接状态（ADR-0289 §7）；`authorizing` 草稿不进列表。 */
export const CONNECTION_STATUSES = ["active", "needs_reauth", "disconnected"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

/** HL 连接：所有者 DO 初始化时种下，id 与别名都固定为 `hl`，不可断开、不可改名（ADR-0295 §4）。 */
export const HL_CONNECTION_ID = "hl";

/** 新 bot 的 HL 默认授予（自建 bot 与模板，ADR-0290 §3 沿用现状）：能造交易意图，自动执行仍归交易策略。 */
export const DEFAULT_HL_GRANT: GrantLevel = "write";

export interface Connection {
  readonly connectionId: string;
  /** Connector 清单 id（`hl` / `gcal` / `mcp_<slug>`…）。 */
  readonly connectorId: string;
  /** 别名 `[a-z0-9-]{1,32}`，同 connector 内唯一；tool 入参 `connection` 枚举即它（ADR-0289 §9）。 */
  readonly alias: string;
  /** 外部账号标识（邮箱 / workspace 名…）；HL 没有（就是所有者自己的交易账户）→ null。 */
  readonly externalAccount: string | null;
  readonly status: ConnectionStatus;
  /** 实际授予的 scope（用户可能在同意页取消勾选，ADR-0289 §5）；HL 没有 → 空。 */
  readonly scopes: readonly string[];
  readonly createdAt: string;
}

export interface ConnectionGrant {
  readonly connectionId: string;
  readonly botId: string;
  readonly level: GrantLevel;
  /** 只在 `write` 上有意义；缺省 `ask`。 */
  readonly writeMode?: WriteMode;
}

/** 连接授予的 scope 是否覆盖所需的（缺省 = 不需要额外 scope）。 */
export function scopesCover(granted: readonly string[], required: readonly string[]): boolean {
  return required.every((scope) => granted.includes(scope));
}

export function isGrantLevel(value: unknown): value is GrantLevel {
  return (GRANT_LEVELS as readonly unknown[]).includes(value);
}

/** 内置连接（HL）：没有断开、别名固定。 */
export function isBuiltinConnection(connection: Pick<Connection, "connectionId">): boolean {
  return connection.connectionId === HL_CONNECTION_ID;
}

const LEVEL_RANK: Readonly<Record<GrantLevel, number>> = { off: 0, read: 1, write: 2 };

/**
 * 是否是升级（ADR-0295 §4）：升级不乐观——服务端判过（scope 够不够）才落；降级与持平乐观更新、失败回滚。
 */
export function isGrantUpgrade(from: GrantLevel, to: GrantLevel): boolean {
  return LEVEL_RANK[to] > LEVEL_RANK[from];
}

/** 两个级别里更高的那个（connector 级的暴露 = 该 bot 在这个 connector 各连接上的最高级）。 */
export function maxGrantLevel<T extends GrantLevel>(a: T, b: T): T {
  return LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b;
}

/**
 * 新建 bot 的初始授予（ADR-0290 §3）：HL 取模板给的默认值，其余连接默认 `read`（`write` 永不是默认）；已断开的不授予。
 */
export function initialGrantsForNewBot(
  connections: readonly Pick<Connection, "connectionId" | "status">[],
  botId: string,
  hlGrant: GrantLevel,
): ConnectionGrant[] {
  return connections
    .filter((connection) => connection.status !== "disconnected")
    .map((connection) => ({
      connectionId: connection.connectionId,
      botId,
      level: connection.connectionId === HL_CONNECTION_ID ? hlGrant : ("read" as const),
    }));
}

/** 别名形状（ADR-0289 §9）。 */
export const CONNECTION_ALIAS_PATTERN = /^[a-z0-9-]{1,32}$/;

/**
 * 新连接的默认别名（ADR-0295 §5 第 4 步）：邮箱 `@` 前那段（或名字）规范成 `[a-z0-9-]`，同 connector 内重名加 `-2`、`-3`…；规范后为空
 * 退回 connector id 的短写。
 */
export function defaultConnectionAlias(
  account: string,
  fallback: string,
  taken: ReadonlySet<string>,
): string {
  const base =
    (account.split("@")[0] ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 28) || fallback.replace(/[^a-z0-9-]+/g, "-").slice(0, 28);
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}
