import { z } from "zod";

import {
  CONNECTOR_PROXY_MAX_CALLS,
  toolInputJsonSchema,
  unwrapUntrustedContent,
  type ConnectorCallSummary,
  type ConnectorGrants,
  type ConnectorManifest,
  type ToolRegistry,
} from "@sigla/agent-tooling";

// 连接代理（ADR-0300 §2，SIGLA-2407）：云电脑里的脚本经 `sigla connectors` 只读调用本 bot 已授予的 connector tool。容器出网拦截把
// 内部 host 的请求转到所有者 DO，DO 用和模型调用同一条路径执行。本文件是纯规则：哪些 tool 开放、上限、线上形状、汇总。
// 凭据永不进电脑（ADR-0288 §7）：脚本只拿到每次 exec 注入的 `SIGLA_EXEC_ID`（绑所有者 / bot / Run / toolCallId，exec 结束即失效）。

/** 代理的内部 host：只在容器出网拦截里可达（`ComputerEgress` 先于白名单判它），不是公网端点。容器里走 HTTP（拦截内不出 TLS）。 */
export const CONNECTOR_PROXY_HOST = "connectors.sigla.internal";
/** 脚本带 exec id 的请求头（CLI / Python / Node 模块从 `SIGLA_EXEC_ID` 读）。 */
export const CONNECTOR_PROXY_EXEC_HEADER = "X-Sigla-Exec-Id";
/**
 * 选不出连接的调用（多连接没给对别名 / 已无授予）另算的上限（SIGLA-2380 review 第 9 条）：它们在 connector 里回错、不出网，不占
 * {@link CONNECTOR_PROXY_MAX_CALLS}，但也不能无限打。
 */
export const CONNECTOR_PROXY_MAX_UNRESOLVED_CALLS = 20;
/** 每次 exec 同时至多这么多个在途调用。 */
export const CONNECTOR_PROXY_MAX_IN_FLIGHT = 4;
/** 代理请求体上限：入参只是一个 tool 的 JSON 参数。 */
export const CONNECTOR_PROXY_MAX_BODY_BYTES = 65_536;

/** 代理路由：列出可调用的 tool / 调一个。 */
export const CONNECTOR_PROXY_ROUTES = { list: "/v1/tools", call: "/v1/call" } as const;

/**
 * 代理自己的错误码（回给脚本，不是模型）：
 * - `exec_expired`：exec id 不认识（exec 已结束、残留后台进程、伪造）；
 * - `proxy_limit`：超出每 exec 次数 / 在途上限；
 * - `tool_unavailable`：不在本 bot 可经代理调用的集合里（写 tool、未授予、自加 MCP、不可训练、计量、hl）；
 * - `invalid_input`：请求形状不对。connector 自己的失败（`connector_unavailable` / `connector_daily_limit` 等）原样透传。
 */
export const CONNECTOR_PROXY_ERROR_CODES = [
  "exec_expired",
  "proxy_limit",
  "tool_unavailable",
  "invalid_input",
] as const;
export type ConnectorProxyErrorCode = (typeof CONNECTOR_PROXY_ERROR_CODES)[number];

const PROXY_ERROR_MESSAGES: Readonly<Record<ConnectorProxyErrorCode, string>> = {
  exec_expired:
    "SIGLA_EXEC_ID is not valid: connector calls only work while the computer__exec command that started this process is running.",
  proxy_limit: `Too many connector calls: at most ${String(CONNECTOR_PROXY_MAX_CALLS)} per command (plus ${String(CONNECTOR_PROXY_MAX_UNRESOLVED_CALLS)} that name no usable connection) and ${String(CONNECTOR_PROXY_MAX_IN_FLIGHT)} at a time.`,
  tool_unavailable:
    "This tool is not available to scripts. Run `sigla connectors list` to see the read tools you can call.",
  invalid_input: 'Send {"tool": "<name>", "args": {...}}.',
};

/** HTTP 状态：脚本据此决定重试与否（`proxy_limit` 用 429，在途满可以稍后重试）。 */
const PROXY_ERROR_STATUS: Readonly<Record<ConnectorProxyErrorCode, number>> = {
  exec_expired: 401,
  proxy_limit: 429,
  tool_unavailable: 403,
  invalid_input: 400,
};

export interface ConnectorProxyFailure {
  readonly ok: false;
  readonly status: number;
  readonly body: { readonly error: string; readonly message: string };
}

export function connectorProxyFailure(
  code: ConnectorProxyErrorCode,
  message?: string,
): ConnectorProxyFailure {
  return {
    ok: false,
    status: PROXY_ERROR_STATUS[code],
    body: { error: code, message: message ?? PROXY_ERROR_MESSAGES[code] },
  };
}

/** 调用请求体（`POST /v1/call`）。 */
export const ConnectorProxyCallSchema = z.strictObject({
  tool: z.string().min(1).max(128),
  args: z.record(z.string(), z.unknown()).default({}),
});
export type ConnectorProxyCall = z.output<typeof ConnectorProxyCallSchema>;

/**
 * connector 能不能经代理调用（ADR-0300 §2「不开放的 connector」）：只开官方目录里的外部服务 connector，且不是不可训练内容、不计量。
 * - `hl`（venue）：脚本已经能经出网白名单直读 `/info`；
 * - 自加 MCP（`source: owner`）：参数闸判不了脚本拼出来的参数（ADR-0293 §6）；
 * - `dataUse: no_training`（v1 全部 Google connector）：不可训练内容不进云电脑（§4）；
 * - 计量 connector（ADR-0298 §3）：循环调用会在用户看不见的地方花钱。
 */
export function connectorProxyEligible(manifest: ConnectorManifest): boolean {
  return (
    manifest.kind !== "venue" &&
    manifest.source === "catalog" &&
    manifest.dataUse === "standard" &&
    manifest.metered !== true
  );
}

/** `sigla connectors list` 的一项：名字、说明、入参 schema 与模型看到的一致（ADR-0288 §5），外加可选的连接别名。 */
export interface ConnectorProxyTool {
  readonly tool: string;
  readonly connector: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** 本 bot 授予了的连接别名；多于一个时调用要带 `connection`。 */
  readonly connections: readonly string[];
}

/**
 * 本 bot 此刻能经代理调用的 tool（权限是模型能力的子集，不新增权限）：只读（`effect: read`）、所属 connector 合格、本 bot 在它的
 * 连接上有 read 及以上授予。`grants` 由调用方按发布闸 / 断开过滤好（与模型的 tool 门同一份）。
 */
export function connectorProxyTools(
  registry: ToolRegistry,
  grants: ConnectorGrants,
): ConnectorProxyTool[] {
  return registry.names.flatMap((name): ConnectorProxyTool[] => {
    const contract = registry.contract(name);
    const registration = registry.registration(name);
    if (
      contract === undefined ||
      registration === undefined ||
      !("kind" in registration) ||
      contract.facts.layer !== "connector" ||
      contract.facts.effect !== "read" ||
      !connectorProxyEligible(registration)
    ) {
      return [];
    }
    const access = grants[registration.id];
    if (access === undefined) return [];
    return [
      {
        tool: name,
        connector: registration.id,
        title: registration.title,
        description: contract.description,
        inputSchema: toolInputJsonSchema(contract),
        connections: [...access.aliases],
      },
    ];
  });
}

/** 汇总累加器：按 (tool, 连接) 保序合并。 */
export function addConnectorCall(
  summary: readonly ConnectorCallSummary[],
  call: {
    readonly tool: string;
    readonly title: string;
    readonly connection: string;
    readonly failed: boolean;
  },
): ConnectorCallSummary[] {
  const index = summary.findIndex(
    (entry) => entry.tool === call.tool && entry.connection === call.connection,
  );
  const failed = call.failed ? 1 : 0;
  if (index === -1) {
    return [
      ...summary,
      {
        tool: call.tool,
        title: call.title,
        connection: call.connection,
        count: 1,
        errors: failed,
      },
    ];
  }
  return summary.map((entry, at) =>
    at === index ? { ...entry, count: entry.count + 1, errors: entry.errors + failed } : entry,
  );
}

/**
 * connector 结果交给脚本前去掉 untrusted 包装（包装只为模型；脚本要的是原值）。脚本打印出来的东西随 `computer__exec` 的输出整体再包一层
 *（云电脑输出恒 untrusted，ADR-0256 §4），伪造标记在那里剥掉。
 */
export function unwrapForScript(value: unknown): unknown {
  if (typeof value === "string") return unwrapUntrustedContent(value);
  if (Array.isArray(value)) return value.map(unwrapForScript);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        unwrapForScript(entry),
      ]),
    );
  }
  return value;
}
