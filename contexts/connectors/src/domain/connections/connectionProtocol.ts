import type { DriveFileKind, DriveFileSource } from "../connectors/google-drive/googleDriveTools";
import type { ConnectionStatus, GrantLevel, WriteMode } from "./connection";

// 「连接」页的线上形状（SIGLA-2390，ADR-0295 §3 / §4）：`GET /connections` 与 `PUT /connections/:id/grants/:botId`。零运行时依赖。

/** 某个 bot 对该连接的授予；`off` 也列出（连接详情一个 bot 一行）。 */
export interface ConnectionGrantView {
  readonly botId: string;
  readonly level: GrantLevel;
  /** 对外写确认方式（ADR-0290 §3）：只在 `write` 上有意义，HL 恒 `ask`（不适用）。 */
  readonly writeMode: WriteMode;
}

/**
 * 连接的文件清单里的一项（Google Drive，SIGLA-2401）：bot 能碰的就是这些文件。名字是对方内容，按纯文本显示。
 */
export interface ConnectionFileView {
  readonly fileId: string;
  readonly name: string;
  readonly kind: DriveFileKind;
  readonly source: DriveFileSource;
  /** 别人也看得到：写进去会被别人看到，自动执行不碰它。 */
  readonly shared: boolean;
}

export interface ConnectionView {
  readonly connectionId: string;
  readonly connectorId: string;
  /** connector 的品牌名（`Hyperliquid`），不进 i18n。 */
  readonly title: string;
  readonly alias: string;
  readonly externalAccount: string | null;
  readonly status: ConnectionStatus;
  /** 内置连接（HL）：所有者的交易账户，没有断开、别名固定（ADR-0295 §4）。 */
  readonly builtin: boolean;
  /**
   * 这个 connector 有没有写 tool（ADR-0295 §4）：没有时级别只给 Off / Read（Google Calendar 在 SIGLA-2394 接写之前即如此），服务端也拒
   * 设 Write。
   */
  readonly writable: boolean;
  /**
   * 连接已授予的 scope 够不够开写（ADR-0290 §4）：不够时设 Write 要就地补授权（增量授权），壳在点击的同步段里先开授权窗；HL 与已经
   * 开过写的连接为 true。
   */
  readonly writeAuthorized: boolean;
  /**
   * 这个连接的内容只能发给不训练数据的模型（connector `dataUse: "no_training"`，ADR-0299 §5），而所有者此刻自带 key 的对话模型不是这样的
   * 模型：授予照常能存，但它的 tool 不会给 bot 用；授予行提示「需要不训练数据的模型」并给出可选项（第 4 条）。托管恒 false（自动改走不训练
   * 的路由）。
   */
  readonly needsNoTrainingModel: boolean;
  /** 所有者每个 bot 一行，按 bot 创建先后。 */
  readonly grants: readonly ConnectionGrantView[];
  /** 按文件授权的 connector（Google Drive）的文件清单，按加入先后；其余 connector 为 null。 */
  readonly files: readonly ConnectionFileView[] | null;
}

/**
 * `PUT /connections/:id/grants/:botId` 升到 Write 而连接缺写 scope（ADR-0290 §4）：服务端已建好增量授权的草稿，回 409 带它；发起端
 * 照新建连接一样交接，回调成功授予才落为 Write，取消 / 失败保持原级别。
 */
export interface GrantNeedsAuthorizationView {
  readonly draftId: string;
  readonly authorizeUrl: string;
}

export interface ConnectionsView {
  /** HL 恒第一，其余按建立先后；不含 `disconnected`。 */
  readonly connections: readonly ConnectionView[];
}

/** 「连接」页 Needs attention 段（ADR-0295 §3）：v1 只有 `needs_reauth`（自加 MCP 待复核、key 即将到期随各自的票加）。 */
export function needsAttention(connection: Pick<ConnectionView, "status">): boolean {
  return connection.status === "needs_reauth";
}

/** 入口行的需处理计数徽标（ADR-0295 §3）。 */
export function attentionCount(connections: readonly Pick<ConnectionView, "status">[]): number {
  return connections.filter(needsAttention).length;
}

export interface ConnectionGroupView {
  readonly connectorId: string;
  readonly title: string;
  /** 按建立先后。 */
  readonly connections: readonly ConnectionView[];
}

/**
 * Connected 段按 connector 分组（ADR-0295 §3）：组序 = 各 connector 第一个连接的先后（HL 恒第一，列表本就如此排）。同一 connector 有
 * 多个连接时每行写「connector · 别名」，一个时只写 connector 名（壳按 `connections.length` 判）。
 */
export function connectionGroups(connections: readonly ConnectionView[]): ConnectionGroupView[] {
  const groups = new Map<string, { title: string; connections: ConnectionView[] }>();
  for (const connection of connections) {
    const group = groups.get(connection.connectorId);
    if (group === undefined) {
      groups.set(connection.connectorId, { title: connection.title, connections: [connection] });
    } else {
      group.connections.push(connection);
    }
  }
  return [...groups].map(([connectorId, group]) => ({ connectorId, ...group }));
}

/**
 * 一个连接的显示名（ADR-0295 §3）：同一 connector 只有它一个连接时写 connector 名，有多个时写「connector · 别名」——bot 的
 * Connections 小节、聊天卡等只列一行的地方据此区分同一服务的不同账号。
 */
export function connectionLabel(
  connection: Pick<ConnectionView, "connectorId" | "title" | "alias">,
  all: readonly Pick<ConnectionView, "connectorId">[],
): string {
  const siblings = all.filter((other) => other.connectorId === connection.connectorId).length;
  return siblings > 1 ? `${connection.title} · ${connection.alias}` : connection.title;
}
