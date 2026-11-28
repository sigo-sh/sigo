import {
  applyInboxMark,
  handleWorkbenchApi,
  MAX_WORKBENCH_BODY_BYTES,
  parseWorkbenchJson,
  streamInbox,
  TerminalReruns,
} from "@sigo/companion/workbench";
import { CoreSessions, RepositoryProjector } from "@sigo/environment/server";
import { InboxMarks } from "@sigo/notifications/server";
import {
  AgentProjection,
  TerminalControl,
  type TerminalControlOptions,
} from "@sigo/terminals/server";

import { WORKBENCH_HEADERS } from "./workbench-headers.ts";
import { readComputerPath } from "./workbench-paths.ts";

// 桌面工作台协议里 `/api/…` 的处理（ADR-0011）：主进程直连 core，在协议 handler 里直接返回 `Response`，
// 不经本机监听。这里不依赖 Electron，窗口身份由调用方（协议 handler）核对后传入；
// 工作台 API 契约测试（tooling/tests/workbench-contract）以同一入口驱动「桌面协议」传输。

/** 协议只服务的那个工作台窗口：关闭时 lifetime 中止，进行中的流随之结束。 */
export interface WorkbenchWindow {
  lifetime: AbortController;
  id: string;
}

/** 账号下另一台电脑的接口转发（经中继）；`body` 是原样的请求体字节。 */
export type RemoteComputerRequest = (
  environmentId: string,
  path: string,
  body: Uint8Array,
  signal: AbortSignal,
) => Promise<Response>;

/** 协议拒绝的响应：空体，带与页面相同的安全头。 */
export function refuse(status: number): Response {
  return new Response(null, { status, headers: WORKBENCH_HEADERS });
}

/** handler 内直接返回的接口回复（本机接口与另一台电脑的转发）补上协议统一的安全头。 */
function protect(response: Response) {
  for (const [name, value] of Object.entries(WORKBENCH_HEADERS)) response.headers.set(name, value);
  return response;
}

async function readBody(request: Request) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_WORKBENCH_BODY_BYTES);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return buffer.subarray(0, length);
      if (length + value.byteLength > buffer.byteLength) {
        await reader.cancel();
        return undefined;
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export interface LocalWorkbenchOptions {
  /** core 来源：固定的 socket 列表，或每次连接前重新解析（HC_SOCKET → 保存的选择 → 本机扫描）。 */
  coreSource: ConstructorParameters<typeof CoreSessions>[0];
  environmentId: string;
  stateDirectory: string;
  /** 接管、查看变化的回调：桌面经宿主通道转告同机 Companion。 */
  control?: TerminalControlOptions;
}

/**
 * 桌面主进程直连 core 的工作台服务：终端控制、重新运行、Agent 投影、Inbox 标记与仓库投影，
 * 以及协议里 `/api/…` 请求的处理。`close()` 停投影、关存储。
 */
export class LocalWorkbench {
  readonly coreSessions: CoreSessions;
  readonly environmentId: string;
  readonly terminalControl: TerminalControl;
  /** 侧栏 Inbox：与 Companion 同一份 Agent 投影（每 5 s 重新解析 core 来源）。 */
  readonly agents: AgentProjection;
  readonly #projecting = new AbortController();
  readonly #marks: InboxMarks;
  readonly #markedInbox;
  readonly #workbench;

  constructor({ coreSource, environmentId, stateDirectory, control }: LocalWorkbenchOptions) {
    const coreSessions = new CoreSessions(coreSource);
    this.coreSessions = coreSessions;
    this.environmentId = environmentId;
    this.terminalControl = new TerminalControl(coreSessions, environmentId, control);
    // 重新运行：跨请求共用，合并同一个终端的并发请求。
    const reruns = new TerminalReruns(coreSessions, environmentId);
    this.agents = new AgentProjection(coreSessions, environmentId);
    void this.agents.run(this.#projecting.signal);
    // Inbox 标记归环境：与同机 Companion 读写同一份 notifications.sqlite，到点与清理由 Companion 负责。
    this.#marks = new InboxMarks(stateDirectory, environmentId);
    this.#markedInbox = this.#marks.marked(this.agents);
    // 仓库投影（ADR-0009）：本机由主进程用只读 git 算，随布局读取一起下发；cwd 取自同一份 Agent 投影。
    const projector = new RepositoryProjector();
    this.#projecting.signal.addEventListener("abort", () => projector.close(), { once: true });
    const repositories = { projector, cwds: (coreId: string) => this.agents.cwds(coreId) };
    this.#workbench = {
      coreSessions,
      terminalControl: this.terminalControl,
      environmentId,
      repositories,
      reruns,
    };
  }

  /**
   * 协议里一条 `/api/…` 请求（调用方已核对窗口身份、确认路径落在 `/api/` 下）。
   * 只认 POST 和字面的 `/api/…`；`/api/computers/<环境 id>/…` 指向别的电脑时经 `remote` 转发，指向本机时按本机接口处理。
   */
  async serve(
    request: Request,
    window: WorkbenchWindow,
    remote: RemoteComputerRequest,
  ): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "POST") return refuse(405);
    // 接口只认字面的 `/api/…`；首段编码过（`/%61pi/`）或大小写不同的写法按未知接口拒绝。
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return refuse(404);

    const addressed = url.pathname.startsWith("/api/computers/");
    const computer = addressed ? readComputerPath(url.pathname) : undefined;
    // 不合法的电脑段不回退到本机接口，按未知接口拒绝。
    if (addressed && !computer) return refuse(404);
    const body = await readBody(request);
    if (body === undefined) return refuse(413);
    try {
      if (computer && computer.environmentId !== this.environmentId)
        return protect(
          await remote(
            computer.environmentId,
            computer.path,
            body,
            // 渲染进程放弃请求或窗口关闭都中止转发。Electron 45 实测不中止 request.signal，而是取消回复的流体
            // （回复已返回或稍后才返回都会取消），流体 cancel 关掉中继隧道；request.signal 留着按 Fetch 语义兜底。
            AbortSignal.any([request.signal, window.lifetime.signal]),
          ),
        );
      return protect(
        await this.#local(computer ? computer.path : url.pathname, body, request, window),
      );
    } catch (error: unknown) {
      // 窗口已关闭或渲染进程已放弃时转发被中止，不算故障；其余异常记日志，渲染进程只拿到状态码。
      const abandoned = window.lifetime.signal.aborted || request.signal.aborted;
      if (!abandoned) console.error(error);
      return refuse(abandoned ? 503 : 500);
    }
  }

  /** 本机工作台接口：请求只可能来自当前工作台窗口，窗口关闭（lifetime 中止）时进行中的流立即结束。 */
  #local(
    path: string,
    body: Uint8Array,
    request: Request,
    window: WorkbenchWindow,
  ): Response | Promise<Response> {
    const { signal } = window.lifetime;
    const watch = (controller: AbortController) => {
      const abort = () => controller.abort();
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
      return () => signal.removeEventListener("abort", abort);
    };
    const active = () => !signal.aborted;
    const json = async () => parseWorkbenchJson(request.headers.get("content-type"), body);
    if (path === "/api/inbox/stream")
      return streamInbox(this.#markedInbox, { active, watch }, request.signal);
    if (path === "/api/inbox/mark")
      return json().then((parsed) => applyInboxMark(this.#marks, parsed));
    const incoming = { method: request.method, path, json, signal: request.signal };
    return handleWorkbenchApi(incoming, this.#workbench, {
      controlScopeId: window.id,
      holder: () => ({ kind: "computer" }),
      active,
      // 本机窗口就是这台电脑的使用者，能接管也就能新建终端。
      mayControl: active,
      authorize: () => undefined,
      watch,
    });
  }

  close(): void {
    this.#projecting.abort();
    this.#marks.close();
  }
}
