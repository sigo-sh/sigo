import {
  CONNECTOR_PROXY_MAX_CALLS,
  mergeTaintSources,
  type ConnectorCallSummary,
  type RunSource,
  type TaintSource,
} from "@sigla/agent-tooling";

import {
  addConnectorCall,
  CONNECTOR_PROXY_MAX_IN_FLIGHT,
  CONNECTOR_PROXY_MAX_UNRESOLVED_CALLS,
  CONNECTOR_PROXY_ROUTES,
  ConnectorProxyCallSchema,
  connectorProxyFailure,
  unwrapForScript,
  type ConnectorProxyFailure,
  type ConnectorProxyTool,
} from "../../domain/connectors/connectorProxy";

// 云电脑连接代理的 exec 级 id 表与入口（ADR-0300 §2，SIGLA-2407），所有者 DO 每实例一个：
// - `open`：每发起一次 `computer__exec` 发一个随机 `SIGLA_EXEC_ID`，绑（bot, Run, toolCallId）；所有者由 DO 本身定（表在所有者 DO 内存里，
//   别的所有者的 DO 里查不到）。`close` 即失效——exec 结束后残留的后台进程拿着旧 id 一律 `exec_expired`；DO 重启表清空同样失效（fail-closed）；
// - `handle`：`ComputerEgress` 把容器打到内部 host 的请求转进来。只开 `connectorProxyTools` 给的只读 tool（与模型的 tool 门同一份授予），
//   复用 connector 执行路径（令牌桶 / 每日上限 / 出处账照旧）；每 exec ≤ 100 次、≤ 4 在途，超出 `proxy_limit`；
// - 汇总：按 (tool, 连接) 计次数与失败数，`close` 时交给终端卡（`connectorCalls`）；用到的连接作为污染来源并进 Run（ADR-0292 §1）。

/** exec id 绑定的调用方（所有者由 DO 定）。 */
export interface ConnectorProxyBinding {
  readonly botId: string;
  readonly runId: string;
  readonly toolCallId: string;
  readonly source: RunSource;
}

/** 一次 exec 用过代理的结果：终端卡的汇总 + 并进 Run 的污染来源。 */
export interface ConnectorProxyUsage {
  readonly calls: readonly ConnectorCallSummary[];
  readonly taintSources: readonly TaintSource[];
}

export interface ConnectorProxyLease {
  readonly execId: string;
  /** exec 结束：id 立即失效，回本次用量。幂等（第二次回同一份）。 */
  close(): ConnectorProxyUsage;
}

/** 代理调用选中的连接（`chooseConnection` 的结果）：别名进汇总，id 进污染来源。 */
export interface ConnectorProxyConnection {
  readonly connectionId: string;
  readonly alias: string;
}

/** connector 执行的结果（`OwnerConnectors.runTool` 的子集）。 */
export interface ConnectorProxyRunResult {
  readonly output: unknown;
  readonly errorCode: string | null;
  readonly taintSources: readonly TaintSource[];
}

export interface ConnectorProxyDeps {
  /** 本 bot 此刻能经代理调用的 tool（现读授予与发布闸）。 */
  readonly tools: (botId: string) => readonly ConnectorProxyTool[];
  /** 按入参选连接（与模型调用同一规则，ADR-0288 §5）；选不出（多连接没给对别名 / 已无授予）→ null，交给 connector 自己回错。 */
  readonly connectionOf: (
    botId: string,
    connector: string,
    args: unknown,
  ) => ConnectorProxyConnection | null;
  /** 复用 connector 执行路径（`OwnerConnectors.runTool`）。 */
  readonly run: (request: {
    readonly botId: string;
    readonly runId: string;
    readonly toolCallId: string;
    readonly source: RunSource;
    readonly name: string;
    readonly input: unknown;
  }) => Promise<ConnectorProxyRunResult>;
  /** 新 exec id：高熵随机（不是 Worker secret，也不从任何 secret 派生）。 */
  readonly newExecId?: () => string;
}

/** 代理回给脚本的 HTTP 响应（`ComputerEgress` 照原样回）。 */
export interface ConnectorProxyResponse {
  readonly status: number;
  readonly body: unknown;
}

interface ExecState {
  readonly binding: ConnectorProxyBinding;
  calls: number;
  /** 选不出连接的调用数（另算上限，不占 `calls`）。 */
  unresolved: number;
  inFlight: number;
  summary: ConnectorCallSummary[];
  taintSources: TaintSource[];
}

/** 256 bit 随机、base64url（容器里 `grep -x` 认领进程用，只含 `[A-Za-z0-9_-]`）。 */
export function newConnectorProxyExecId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export class ConnectorProxy {
  private readonly deps: ConnectorProxyDeps;
  private readonly execs = new Map<string, ExecState>();

  constructor(deps: ConnectorProxyDeps) {
    this.deps = deps;
  }

  open(binding: ConnectorProxyBinding): ConnectorProxyLease {
    const execId = (this.deps.newExecId ?? newConnectorProxyExecId)();
    const state: ExecState = {
      binding,
      calls: 0,
      unresolved: 0,
      inFlight: 0,
      summary: [],
      taintSources: [],
    };
    this.execs.set(execId, state);
    let usage: ConnectorProxyUsage | null = null;
    return {
      execId,
      close: () => {
        this.execs.delete(execId);
        usage ??= { calls: [...state.summary], taintSources: [...state.taintSources] };
        return usage;
      },
    };
  }

  /** 此刻有效的 exec id 数（测试 / 运营探针用）。 */
  activeExecs(): number {
    return this.execs.size;
  }

  async handle(request: {
    readonly execId: string | null;
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
  }): Promise<ConnectorProxyResponse> {
    const state = request.execId === null ? undefined : this.execs.get(request.execId);
    if (state === undefined) return failure(connectorProxyFailure("exec_expired"));
    const { botId } = state.binding;
    if (request.method === "GET" && request.path === CONNECTOR_PROXY_ROUTES.list) {
      return { status: 200, body: { tools: this.deps.tools(botId) } };
    }
    if (request.method !== "POST" || request.path !== CONNECTOR_PROXY_ROUTES.call) {
      return failure(connectorProxyFailure("invalid_input"));
    }
    const parsed = ConnectorProxyCallSchema.safeParse(request.body);
    if (!parsed.success) return failure(connectorProxyFailure("invalid_input"));
    const tool = this.deps.tools(botId).find((entry) => entry.tool === parsed.data.tool);
    if (tool === undefined) return failure(connectorProxyFailure("tool_unavailable"));
    // 先选连接：选不出的调用在 connector 里回错、不出网，不占每次 exec 的调用额度，另算一个小上限（SIGLA-2380 review 第 9 条）
    const connection = this.deps.connectionOf(botId, tool.connector, parsed.data.args);
    const resolved = connection !== null;
    if (
      (resolved
        ? state.calls >= CONNECTOR_PROXY_MAX_CALLS
        : state.unresolved >= CONNECTOR_PROXY_MAX_UNRESOLVED_CALLS) ||
      state.inFlight >= CONNECTOR_PROXY_MAX_IN_FLIGHT
    ) {
      return failure(connectorProxyFailure("proxy_limit"));
    }
    if (resolved) state.calls += 1;
    else state.unresolved += 1;
    state.inFlight += 1;
    let result: ConnectorProxyRunResult;
    try {
      result = await this.deps.run({
        ...state.binding,
        name: tool.tool,
        input: parsed.data.args,
      });
    } catch {
      result = {
        output: { error: "internal", message: "The connector call failed." },
        errorCode: "internal",
        taintSources: [],
      };
    } finally {
      state.inFlight -= 1;
    }
    state.summary = addConnectorCall(state.summary, {
      tool: tool.tool,
      title: tool.title,
      connection: connection?.alias ?? "",
      failed: result.errorCode !== null,
    });
    // 用过代理的 Run 加污染来源（ADR-0300 §2）：确认卡能写清「参数可能来自某连接的数据」。没选出连接的调用没读到内容，不加。
    if (connection !== null) {
      state.taintSources = mergeTaintSources(state.taintSources, result.taintSources, [
        { kind: "connector", connector: tool.connector, ref: connection.connectionId },
      ]);
    }
    return {
      status: result.errorCode === null ? 200 : 422,
      body: result.errorCode === null ? { result: unwrapForScript(result.output) } : result.output,
    };
  }
}

function failure(failed: ConnectorProxyFailure): ConnectorProxyResponse {
  return { status: failed.status, body: failed.body };
}
