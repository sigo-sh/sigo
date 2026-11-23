import type { ToolContract } from "./toolFacts";

// Connector 清单（ADR-0288 §1 / §2）：connector 层的注册单位，Sigla 侧的内部契约——模型看到的名字、description、入参 schema、
// 影响级别、事实表都由这里定，MCP 只是实现方式之一。纯数据；装配期断言在注册表（`./toolRegistry.ts`）。

/** `venue` 交易场所（资金写只能出现在这里）· `service` 外部 SaaS · `mcp` 所有者自加的远端 MCP。 */
export type ConnectorKind = "venue" | "service" | "mcp";

/** `catalog` 官方目录 · `owner` 所有者自加。 */
export type ConnectorSource = "catalog" | "owner";

/** `native` 本 context 防腐层直调厂商 API · `mcp` 经远端 MCP server 调用。 */
export type ConnectorImplementation = "native" | "mcp";

/**
 * `delegation` = venue 的委托授权（ADR-0217）；`account_link` = 平台持凭据、所有者证明外部账号归属（Telegram 等由 Sigla 平台 bot
 * 代发，ADR-0289 §2）；其余见 ADR-0289。
 */
export type ConnectorAuth = "none" | "oauth2" | "api_key" | "delegation" | "account_link";

/**
 * 连接内容的使用限制（ADR-0299 §5）：`no_training` = (b)(c) 字段及读过它的 Run 的助手正文是不可训练内容（v1 = 全部 Google Workspace
 * connector），只能进不训练的模型；`standard` 不设限。
 */
export type ConnectorDataUse = "standard" | "no_training";

/**
 * `auth: oauth2` 的授权参数（ADR-0289 §4 / §5）：`provider` 选授权服务器适配器；`readScopes` 是连接时请求的只读 scope（起步最小），
 * 对外写的 scope 以后按授予增量要。身份 scope（`openid email`）由适配器自己加，不进这里。
 */
export interface ConnectorOAuth {
  /**
   * `google` = Google 授权服务器（ADR-0289 §4）；`mcp` = 远端 MCP 的授权（MCP 授权规范：RFC 9728 发现 + RFC 8707 `resource`，client
   * 身份 CIMD 优先、退 DCR，ADR-0289 §4 远端 MCP 段）。
   */
  readonly provider: "google" | "mcp";
  /** 连接时请求的只读 scope；`mcp` 授权服务器不分 scope 时为空。 */
  readonly readScopes: readonly string[];
  /**
   * 写 tool 要的 scope（ADR-0289 §5 / ADR-0290 §4）：连接时不要，所有者把某个 bot 设成 Write 时增量要；有写 tool 的 `google` connector
   * 必须声明（装配期断言）。授权一次即覆盖读写的（Notion MCP）不声明。
   */
  readonly writeScopes?: readonly string[];
}

/**
 * 官方目录走 MCP 的叠加层（ADR-0288 §1 §9，ADR-0291 §3.4）：Sigla 只放白名单里的远端 tool，名字、description、入参 schema 由 Sigla
 * 定（清单 `tools`），远端 tool 的 name + description + inputSchema 冻结成哈希。Run 内首次连接比对，不一致的 tool 下线（回
 * `connector_unavailable`）并告警运维，由 Sigla 审过后发新叠加层，不让所有者重批。
 */
export interface McpCatalogOverlay {
  /** 生产 MCP server 的 URL（本地替身经环境配置覆盖，只认回环）。 */
  readonly serverUrl: string;
  /** Sigla tool 名 → 远端 tool 名与冻结的 schema 哈希（`sha256:` + hex）。 */
  readonly tools: Readonly<Record<string, McpOverlayTool>>;
}

export interface McpOverlayTool {
  readonly remote: string;
  readonly schemaHash: string;
}

export interface ConnectorManifest {
  /** 清单 id，也是 tool 名前缀 `<id>__` 与 card kind 命名空间 `<id>.`。 */
  readonly id: string;
  /** 给模型看的显示名（`tool_search` 名单的组头，ADR-0294 §4），如 `Hyperliquid`。 */
  readonly title: string;
  /**
   * 仅 `source: owner`：所有者给这台 MCP server 写的备注。组头与 BM25 索引只用它和清洗后的名字，不用 server 自报的
   * description（ADR-0293 §5 / ADR-0294 §5：server 可以在 description 里堆关键词抢搜索结果）。
   */
  readonly ownerNote?: string;
  readonly kind: ConnectorKind;
  readonly source: ConnectorSource;
  readonly implementation: ConnectorImplementation;
  readonly auth: ConnectorAuth;
  /**
   * 出网白名单（ADR-0288 §8，`ConnectorHttp` 一处执行）。venue connector 经各 venue context 的 `/server` 门读与签
   *（§12），不走 `ConnectorHttp`，声明为空。
   */
  readonly egress: readonly string[];
  readonly tools: readonly ToolContract[];
  readonly dataUse: ConnectorDataUse;
  /**
   * 带发布闸（ADR-0291 §3.6，`releaseGate.ts`）：KV 没写 `open` 前对用户关着（Add 不出、authorize 404、tool 不暴露）。v1 只有 `gmail`。
   */
  readonly releaseGated?: boolean;
  /**
   * 计量 connector（ADR-0298 §3，如 X）：按次扣平台额度。v1 尚无；声明了即不经云电脑连接代理开放（ADR-0300 §2：循环调用会在用户
   * 看不见的地方花钱）。
   */
  readonly metered?: boolean;
  /** 仅 `auth: oauth2`（装配期断言）。 */
  readonly oauth?: ConnectorOAuth;
  /** 仅 `implementation: mcp` 且 `source: catalog`：叠加层（装配期断言白名单与 `tools` 一一对应）。 */
  readonly mcp?: McpCatalogOverlay;
  /** 本 connector 的 tool 可能产出的卡片 kind 全集，一律 `<id>.` 开头。 */
  readonly cardKinds: readonly string[];
  /** 仅 `kind: venue`：资金写闸维度全集（ADR-0218），各资金写 tool 声明的闸维度（持有能力的 `ext`）只能取其子集。 */
  readonly policyDimensions?: readonly string[];
}
