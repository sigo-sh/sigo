import { stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { posix } from "node:path";

import { ENVIRONMENT_STREAM_PATH, type RepositoryProjection } from "@sigo/environment/contract";
import {
  isWriteOutcomeUnknown,
  type CoreMachineTarget,
  type CoreObservationRoute,
  type CoreSession,
  type CoreSessions,
} from "@sigo/environment/server";
import {
  isUnsupportedIntent,
  layoutEditSchema,
  layoutStreamEventSchema,
  layoutTargetSchema,
  layoutWatchTargetSchema,
  spacePlace,
  spacePlaces,
  type LayoutDocument,
  type LayoutReleaseFailure,
  type LayoutSnapshot,
} from "@sigo/layout/contract";
import {
  closingTerminals,
  createTerminal,
  editLayout,
  HERDR_SPACE_LABEL,
  HERDR_TAB_LABEL,
  layoutShowsTerminal,
  readLayout,
  TERMINAL_NAME_LABEL,
  type TerminalLauncher,
  type WorktreeRejection,
} from "@sigo/layout/server";
import type { InboxSource } from "@sigo/notifications/server";
import {
  diffInbox,
  takeControlSchema,
  TERMINAL_INPUT_CORE_AT_HEADER,
  terminalActivitySchema,
  terminalInputSchema,
  terminalReferenceSchema,
  terminalVisibilitySchema,
  type ControlHolder,
  type TerminalReference,
  type TerminalRerunReceipt,
} from "@sigo/terminals/contract";
import {
  listTerminals,
  observeTerminal,
  type TerminalControl,
  TerminalUnavailable,
} from "@sigo/terminals/server";
import { z } from "zod";

import { handleEnvironmentStream } from "./environment-stream.ts";
import type { LayoutSubscription, LayoutWatchHub } from "./layout-watch.ts";
import type { TerminalObservationChannels } from "./terminal-observation-channel.ts";
import type { TerminalReruns } from "./terminal-rerun.ts";
import type { TerminalScreenChannels } from "./terminal-screen-channel.ts";

export { TerminalReruns } from "./terminal-rerun.ts";

// 工作台接口（终端目录、布局、查看与输入、新建终端、重跑、Inbox 流和标记）：输入是一条已解析出路径的请求，
// 输出是 Web `Response`，流式回复带 `ReadableStream`。Companion 的 HTTP 服务把它写回 Node 响应，
// 桌面主进程在自定义协议 handler 里直接返回它，不经本机监听（ADR-0011）。

export const MAX_WORKBENCH_BODY_BYTES = 4096;

/** 一条工作台请求：方法、路径（只含 path，不含查询串）和按需读取的 JSON 请求体。 */
export interface WorkbenchRequest {
  method: string;
  path: string;
  /** 请求体按 JSON 解析的结果；类型不是 `application/json`、超过上限或解析失败时为 undefined。 */
  json: () => Promise<unknown>;
  /** 请求方已经断开（客户端关掉连接）；流在第一条事件之前就能据此停下。 */
  signal?: AbortSignal;
}

/** 请求体字节按工作台规则解析：只认 `application/json`，超过上限或不是合法 JSON 时为 undefined。 */
export function parseWorkbenchJson(
  contentType: string | null | undefined,
  body: Uint8Array,
): unknown {
  if (contentType?.split(";")[0] !== "application/json") return undefined;
  if (body.byteLength > MAX_WORKBENCH_BODY_BYTES) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

function send(status: number, payload: object, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function reject(status: number, error: string, headers?: Record<string, string>): Response {
  return send(status, { error }, headers);
}

const STREAM_HEADERS = {
  "Content-Type": "application/x-ndjson",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
} as const;

const encoder = new TextEncoder();

function ndjson(event: object): Uint8Array {
  return encoder.encode(JSON.stringify(event) + "\n");
}

/** 布局流的一条快照事件；除布局本身外只带不读 Git 的落点和主目录，仓库投影随下一次读取刷新。 */
function layoutEvent(
  snapshot: LayoutSnapshot,
  places: Record<string, string> | undefined,
  coreId?: string,
): Uint8Array {
  return ndjson(
    layoutStreamEventSchema.parse({
      kind: "snapshot",
      ...(coreId !== undefined && { coreId }),
      snapshot,
      ...(places && { places }),
      home: homedir(),
    }),
  );
}

/** 流的缓冲上限，和 Node 可写流的默认值一致：超过它就等消费方读走（对应原来的 drain）。 */
const STREAM_HIGH_WATER_BYTES = 16 * 1024;

/** 已排队但消费方还没读走的字节数。 */
function backlog(sink: ReadableStreamDefaultController<Uint8Array>): number {
  return STREAM_HIGH_WATER_BYTES - (sink.desiredSize ?? 0);
}

/** 一个目标上的仓库投影：本机用 `RepositoryProjector`，`hc machine` 用远端执行（SIGO-200）。 */
export interface RepositoryProjectionService {
  project(
    places: readonly string[],
    signal?: AbortSignal,
  ): Promise<RepositoryProjection | undefined>;
  addWorktree(
    base: string,
    request: { name: string; branch: string },
    signal?: AbortSignal,
  ): Promise<{ kind: "added"; path: string } | { kind: "rejected"; reason: WorktreeRejection }>;
}

/** 一个工作台目标：本机 core 或 `hc machine` 远端；仓库投影按它选执行位置。 */
export interface WorkbenchTarget {
  coreId: string;
  machine?: CoreMachineTarget | undefined;
}

/** 仓库投影的来源：按目标选投影组件，加上该 core 上终端的前台 cwd（地址 → cwd）。 */
export interface WorkbenchRepositories {
  cwds: (coreId: string) => ReadonlyMap<string, string>;
  projectorFor: (target: WorkbenchTarget) => RepositoryProjectionService;
}

export interface WorkbenchOptions {
  coreSessions: CoreSessions;
  terminalControl: TerminalControl;
  environmentId: string;
  /** 重新运行已退出的程序；跨请求共用一个，才能合并同一个终端的并发请求。 */
  reruns: TerminalReruns;
  observationChannels?: TerminalObservationChannels;
  /** 远程 Host 通道（SIGO-189）：Companion 内嵌的终端 Host 给设备与本机浏览器推屏幕差分；桌面主进程不装。 */
  screens?: TerminalScreenChannels;
  imagePasteAvailable?: () => boolean;
  /** 给了就在布局读取的回复里附上各 Space 的仓库投影（ADR-0009）；桌面主进程和 Companion 都接入。 */
  repositories?: WorkbenchRepositories;
  /** 每个 core 一条布局推送的共享 hub；没有接入时 `/api/layout/watch` 回 501。 */
  layoutWatches?: LayoutWatchHub;
  /** 每次读终端目录的成败（Companion 据此记连接日志）：成功时给出运行中的终端数。 */
  onDirectoryRead?: (result: { live: number } | { error: unknown }) => void;
}

/** 环境用户的登录 shell 和主目录：新建终端包成 `[shell, "-l", "-c", 命令]`，没有仓库的 Space 在主目录里开。 */
function loginShell(): string {
  try {
    const { shell } = userInfo();
    if (shell) return shell;
  } catch {
    // 有的系统账号查不到 passwd 记录，退回环境变量。
  }
  return process.env.SHELL || "/bin/sh";
}

const coreCwd = z.string().min(1).max(4096).nullish();
const terminalCwdSchema = z.object({
  cwd: coreCwd,
  foreground: z.object({ cwd: coreCwd }).nullish(),
});

/**
 * 新建终端在某个 core 上的落点（ADR-0008）：工作树标识通常只认这个 Space 所在仓库投影里的工作树；
 * 工作树入口打开一个还没有 Space 的检出时，`space` 为空、`worktree` 是目标机给出的检出目录，
 * 必须核对它现在仍是本机目录，不存在就拒绝，不能退回主目录（SIGO-199 review K2）。
 */
export function coreTerminalLauncher(
  core: Pick<CoreSession, "run" | "kill" | "terminal" | "machine">,
  repositories: WorkbenchRepositories | undefined,
  coreId: string,
  signal: AbortSignal,
  home: string = homedir(),
): TerminalLauncher {
  const machine = core.machine;
  /** 目标机上的目录检查：本机直接 stat，`hc machine` 经 core 在远端跑 `test -d`。 */
  async function directory(path: string): Promise<boolean> {
    if (!machine) {
      try {
        return (await stat(path)).isDirectory();
      } catch {
        return false;
      }
    }
    try {
      const result = await machine.exec(
        { argv: ["test", "-d", path], timeoutSeconds: 5 },
        AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      );
      return result.code === 0;
    } catch {
      return false;
    }
  }
  const target = { coreId, ...(machine && { machine }) };
  const projector = repositories ? repositories.projectorFor(target) : undefined;
  /** 没有可用目录时的默认落点：本机 core 用登录用户主目录，机器目标交给远端 core（它自己知道主目录）。 */
  const fallback = machine ? null : home;
  return {
    async cwd(space, worktree) {
      if (!space) {
        if (worktree === null) return fallback;
        return (await directory(worktree)) ? worktree : undefined;
      }
      const projection = projector
        ? (await projectSpaceRepositories(repositories!, target, { spaces: [space] }, signal))
            .repositories[space.id]
        : undefined;
      if (!projection) return worktree === null ? fallback : undefined;
      return projection.worktrees.find(({ path }) => path === worktree)?.path;
    },
    // 「＋」带上目标机上焦点终端的实际 cwd：仍然核对它是这台机器上的目录，不可用就退回主目录。
    async folder(path) {
      return (await directory(path)) ? path : undefined;
    },
    async terminalCwd(address) {
      const facts = terminalCwdSchema.safeParse(
        await core.terminal(address, signal).catch(() => undefined),
      );
      const cwd = facts.data?.foreground?.cwd ?? facts.data?.cwd;
      return cwd && (await directory(cwd)) ? cwd : undefined;
    },
    async homeDirectory() {
      if (!machine) return home;
      const result = await machine
        .exec(
          { argv: ["printenv", "HOME"], timeoutSeconds: 5 },
          AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        )
        .catch(() => undefined);
      const path = result?.stdout.toString("utf8").trimEnd();
      return result?.code === 0 && path && posix.isAbsolute(path) ? path : undefined;
    },
    async addWorktree(base, request) {
      if (!projector) return { rejected: "failed" };
      const added = await projector.addWorktree(base, request, signal);
      return added.kind === "added" ? { cwd: added.path } : { rejected: added.reason };
    },
    async run({ argv, cwd, fallbackCwd, targetLoginShell, labels }) {
      const address = await core.run(
        {
          // 空 argv 请目标 core 选择自己的登录 shell。
          argv: machine && targetLoginShell ? [] : argv,
          cwd,
          name: null,
          labels,
          keep: false,
          ...(fallbackCwd !== undefined && { fallbackCwd }),
        },
        signal,
      );
      // 实际启动目录（terminal.get 的 cwd）写进 Space 的 folder；读不到事实时退回请求的目录。
      const facts = await core.terminal(address, signal).catch(() => undefined);
      const actual =
        typeof facts === "object" &&
        facts !== null &&
        "cwd" in facts &&
        typeof facts.cwd === "string"
          ? facts.cwd
          : cwd;
      return { address, cwd: actual };
    },
    // 收回发生在请求已中止（设备断开、会话失效）之后也要做完，不能沿用请求的 signal。
    kill: (address) => core.kill(address, AbortSignal.timeout(RECLAIM_TIMEOUT_MS)),
  };
}

/** 收回没放进布局的终端时等 core 的上限；与请求生命周期无关。 */
const RECLAIM_TIMEOUT_MS = 10_000;

/** 关窗格/标签后处理终端的时限：结束或清标签都不该拖住布局回执。 */
const CLOSE_TIMEOUT_MS = 10_000;

/**
 * 各 Space 的仓库投影和首终端落点，按 Space id 索引；没有仓库的 Space 只出现在 places 里。
 * 每个 Space 取首个有当前目录的终端作为落点，没有时用 Space 的 folder（SIGO-198，与 Herdr App 的 place 一致）；
 * 不再让各窗格投票，关联工作树的 Space 因此能和主检出分开归组。展示名也用同一份 places（SIGO-195）。
 * 落点都不可用的 Space 记进 `pending`：它可能只是终端退出、目录暂时不可读，不能当成「不在 Git 仓库」，
 * 客户端据此暂不把这一轮归组结果写回共享顺序（SIGO-198 review J4）。
 */
export async function projectSpaceRepositories(
  source: WorkbenchRepositories,
  target: WorkbenchTarget,
  document: LayoutDocument | null,
  signal?: AbortSignal,
): Promise<{
  repositories: Record<string, RepositoryProjection>;
  places: Record<string, string>;
  pending: string[];
}> {
  const terminals = source.cwds(target.coreId);
  const projector = source.projectorFor(target);
  // 同一轮里多个 Space 落在同一目录时只算一次：远端目标每个落点都要走 ssh，重复请求没有意义
  // （SIGO-195 review C7）。
  const byPlace = new Map<string, ReturnType<typeof projector.project>>();
  const project = (place: string) => {
    let projection = byPlace.get(place);
    if (!projection) {
      projection = projector.project([place], signal);
      byPlace.set(place, projection);
    }
    return projection;
  };
  const entries = await Promise.all(
    (document?.spaces ?? []).map(async (space) => {
      const place = spacePlace(space, terminals);
      return [space.id, place, place ? await project(place) : undefined] as const;
    }),
  );
  const bySpace: Record<string, RepositoryProjection> = {};
  const places: Record<string, string> = {};
  const pending: string[] = [];
  for (const [spaceId, place, projection] of entries) {
    if (place) places[spaceId] = place;
    if (projection) bySpace[spaceId] = projection;
    else if (place === undefined) pending.push(spaceId);
  }
  return { repositories: bySpace, places, pending };
}

/** 新建终端时工作树被拒的稳定错误码；409 留给布局版本冲突（客户端按 409 读快照重试），这里不用。 */
const WORKTREE_REJECTIONS = {
  worktree: [400, "invalid_worktree"],
  "worktree-name": [400, "invalid_worktree_name"],
  "worktree-branch": [400, "invalid_branch"],
  "worktree-exists": [422, "worktree_exists"],
  "worktree-failed": [503, "worktree_failed"],
} as const satisfies Record<string, readonly [number, string]>;

export interface WorkbenchAccess {
  controlScopeId: string;
  relay?: boolean;
  screenTunnel?: string;
  /**
   * 能否接管这台环境上的终端。新建终端和接管共用这一个判定（ADR-0008：权限等同接管）。
   */
  mayControl: () => boolean;
  /** 这一方接管后，其他查看者看到的接手者。 */
  holder: () => ControlHolder;
  active: () => boolean;
  authorize: (
    purpose: "directory" | "layout-edit" | "layout-read" | "observe",
    body: unknown,
  ) => "invalid_request" | "invalid_proof" | undefined;
  /** 关注这一方的生命周期（会话失效、换 core、桌面窗口关闭）：结束时中止 controller；返回取消关注。 */
  watch: (controller: AbortController) => () => void;
}

export async function handleWorkbenchApi(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (request.method !== "POST") return reject(405, "method_not_allowed", { Allow: "POST" });

  switch (request.path) {
    case "/api/terminals":
      return listDirectory(request, options, access);
    case ENVIRONMENT_STREAM_PATH:
      return handleEnvironmentStream(request, options.coreSessions.projection, access);
    case "/api/layout":
    case "/api/layout/edit":
      return layout(request, options, access);
    case "/api/layout/watch":
      return watchLayoutStream(request, options, access);
    case "/api/observe": {
      if (!access.active()) return reject(401, "session_required");
      const body = await request.json();
      if (typeof body !== "object" || !body || !("reference" in body))
        return reject(400, "invalid_request");
      const background = "background" in body ? body.background : false;
      if (typeof background !== "boolean") return reject(400, "invalid_request");
      const output = "output" in body ? body.output : true;
      if (typeof output !== "boolean") return reject(400, "invalid_request");
      const reference = terminalReferenceSchema.safeParse(body.reference);
      if (!reference.success) return reject(400, "invalid_request");
      const error = access.authorize("observe", body);
      if (error) return reject(error === "invalid_request" ? 400 : 403, error);
      const imagePaste = "imagePaste" in body && body.imagePaste === true;
      return streamTerminal(
        options,
        access,
        reference.data,
        request.signal,
        !background,
        output,
        imagePaste,
      );
    }
    case "/api/observe/channel":
    case "/api/observe/channel/update":
      return (
        options.observationChannels?.handle(request, access, (reference, signal, output) =>
          streamTerminal(options, access, reference, signal, false, output),
        ) ?? reject(404, "not_found")
      );
    case "/api/terminal/screen":
    case "/api/terminal/screen/update":
      return options.screens?.handle(request, access) ?? reject(404, "not_found");
    case "/api/terminal/rerun":
      return rerun(request, options, access);
    case "/api/terminal/visibility": {
      if (!access.active()) return reject(401, "session_required");
      const parsed = terminalVisibilitySchema.safeParse(await request.json());
      if (!parsed.success) return reject(400, "invalid_request");
      if (!access.active()) return reject(401, "session_required");
      const { streamId, revision, visible } = parsed.data;
      const event = options.terminalControl.setVisibility(
        access.controlScopeId,
        streamId,
        revision,
        visible,
      );
      return event ? send(200, event) : reject(404, "stream_unavailable");
    }
    case "/api/terminal/control":
    case "/api/terminal/input":
    case "/api/terminal/activity":
      return control(request, options, access);
    default:
      return reject(404, "not_found");
  }
}

async function listDirectory(
  request: WorkbenchRequest,
  { coreSessions, environmentId, onDirectoryRead }: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  if (access.authorize("directory", body)) return reject(403, "invalid_proof");
  const refresh =
    typeof body === "object" && body !== null && "refresh" in body && body.refresh === true;
  let directory: Awaited<ReturnType<typeof listTerminals>>;
  try {
    directory = await listTerminals(coreSessions, environmentId, request.signal, {
      ...(refresh && { refresh: true }),
    });
  } catch (error: unknown) {
    onDirectoryRead?.({ error });
    return reject(503, "core_unavailable");
  }
  // 目录里也列已结束的终端（窗格要显示退出码）；连接日志只数运行中的。
  onDirectoryRead?.({
    live: directory.cores.reduce(
      (sum, core) => sum + core.terminals.filter(({ state }) => state === "live").length,
      0,
    ),
  });
  if (!access.active()) return reject(401, "session_required");
  return send(200, directory);
}

async function layout(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  const editing = request.path === "/api/layout/edit";
  const purpose = editing ? "layout-edit" : "layout-read";
  if (access.authorize(purpose, body)) return reject(403, "invalid_proof");
  const edit = editing ? layoutEditSchema.safeParse(body) : undefined;
  const target = edit ?? layoutTargetSchema.safeParse(body);
  if (edit && !edit.success && isUnsupportedIntent(body)) return reject(400, "unsupported_intent");
  if (!target.success) return reject(400, "invalid_request");

  const controller = new AbortController();
  const unwatch = access.watch(controller);
  try {
    const core = await options.coreSessions.find(target.data.coreId, controller.signal);
    if (!core) return reject(404, "core_unavailable");
    const documents = core.documents(controller.signal);
    if (!edit?.success) {
      const snapshot = await readLayout(documents);
      const projected =
        options.repositories &&
        (await projectSpaceRepositories(
          options.repositories,
          core,
          snapshot.value,
          controller.signal,
        ));
      if (!access.active()) return reject(401, "session_required");
      return send(
        200,
        projected
          ? {
              ...snapshot,
              repositories: projected.repositories,
              places: projected.places,
              // 展示名把主目录显示成 `~`，与 Herdr App 的 folder_name 一致。
              home: homedir(),
              // 总是带上（含空数组）：客户端据此清掉上一份读取留下的待定落点。
              pendingRepositories: projected.pending,
            }
          : snapshot,
      );
    }
    const { intent } = edit.data;
    // 关窗格/标签：end 结束里面的终端，keep（默认）保留运行并清掉共享标签，免得另一端按遗留标签挂回来。
    const closing =
      intent.kind === "close-pane" || intent.kind === "close-tab"
        ? (intent.disposition ?? "keep")
        : undefined;
    // 会结束程序的 intent 和新建终端一样要求接管权限（ADR-0008：权限等同接管）。
    if ((intent.kind === "create-terminal" || closing === "end") && !access.mayControl())
      return reject(403, "control_denied");
    let closedTerminals: string[] = [];
    if (closing) {
      const before = await readLayout(documents);
      if (before.version !== edit.data.version) return send(409, before);
      closedTerminals = closingTerminals(before.value, intent);
    }
    const result =
      intent.kind === "create-terminal"
        ? await createTerminal(
            documents,
            coreTerminalLauncher(core, options.repositories, core.coreId, controller.signal),
            loginShell(),
            { ...edit.data, intent },
          )
        : await editLayout(documents, edit.data);
    if (result.kind === "rejected") {
      if (!access.active()) return reject(401, "session_required");
      const [status, code] = WORKTREE_REJECTIONS[result.reason];
      return reject(status, code);
    }
    if (result.kind === "conflict") {
      if (!access.active()) return reject(401, "session_required");
      return send(409, result.snapshot);
    }
    // 请求方断开也要收尾，但只有写入确实推进了版本才开始。
    const releaseFailures =
      closing &&
      closedTerminals.length &&
      !result.obsolete &&
      result.snapshot.version > edit.data.version
        ? await releaseClosedTerminals(
            core,
            closedTerminals,
            closing,
            () => readLayout(documents),
            result.snapshot,
          )
        : [];
    if (!access.active()) return reject(401, "session_required");
    if (!result.obsolete) options.layoutWatches?.notify(core.coreId, result.snapshot);
    return send(200, {
      snapshot: result.snapshot,
      obsolete: result.obsolete,
      ...(result.createdPaneId && { createdPaneId: result.createdPaneId }),
      ...(releaseFailures.length && { releaseFailures }),
    });
  } catch (error) {
    // 写操作已发出但回执丢失：优先明确回报 outcome_unknown，不回 401/503，防止调用方误重放。
    if (isWriteOutcomeUnknown(error)) {
      return send(504, { error: "outcome_unknown", outcomeUnknown: true });
    }
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  } finally {
    unwatch();
  }
}

/**
 * 关掉的窗格/标签里的终端：keep 清掉共享标签（终端继续运行，另一端不按 herdr.* 挂回），end 结束程序。
 * 布局已经写成功；逐项返回收尾失败，不把它误报为布局回滚。
 */
async function releaseClosedTerminals(
  core: Pick<CoreSession, "kill" | "label">,
  terminals: readonly string[],
  disposition: "keep" | "end",
  readLatest: () => Promise<LayoutSnapshot>,
  committed: LayoutSnapshot,
): Promise<LayoutReleaseFailure[]> {
  // 收尾前再读共享文档，保护刚被另一端放回布局的终端。结束只有在重新读取成功时才能发出。
  const latest = await readLatest().catch(() => undefined);
  const operation = disposition === "end" ? "end" : "label";
  const results = await Promise.all(
    terminals.map(async (address): Promise<LayoutReleaseFailure | undefined> => {
      if (!latest && operation === "end") return { address, operation, reason: "unconfirmed" };
      if (layoutShowsTerminal((latest ?? committed).value, address))
        return operation === "end" ? { address, operation, reason: "still_in_layout" } : undefined;

      try {
        const signal = AbortSignal.timeout(CLOSE_TIMEOUT_MS);
        if (operation === "end") await core.kill(address, signal);
        else
          await core.label(
            address,
            { [HERDR_SPACE_LABEL]: "", [HERDR_TAB_LABEL]: "", [TERMINAL_NAME_LABEL]: "" },
            signal,
          );
        return undefined;
      } catch {
        return { address, operation, reason: "unconfirmed" };
      }
    }),
  );
  return results.filter((failure) => failure !== undefined);
}

/**
 * 布局流（NDJSON，SIGO-196）：先发当前快照，之后 core 的文档通知一到就重读并再发一份。
 * 外部客户端（Herdr App、rodeo）的写入、本环境自己的写入和多端并发都以同一份文档版本为准；
 * 会话失效、窗口关闭或请求方断开时结束，客户端重新订阅后从新快照恢复。慢消费方由流自己的背压
 * 挡住，hub 只保留最新快照，不会为每个客户端堆历史事件。
 */
async function watchLayoutStream(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  if (access.authorize("layout-read", body)) return reject(403, "invalid_proof");
  const target = layoutWatchTargetSchema.safeParse(body);
  if (!target.success) return reject(400, "invalid_request");

  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  if (request.signal?.aborted) abort();
  else request.signal?.addEventListener("abort", abort, { once: true });
  const unwatch = access.watch(controller);
  let released = false;
  function release() {
    if (released) return;
    released = true;
    controller.abort();
    unwatch();
    request.signal?.removeEventListener("abort", abort);
  }

  if ("coreIds" in target.data) {
    return watchMultiCoreLayoutStream(
      Array.from(new Set(target.data.coreIds)),
      options,
      access,
      signal,
      release,
    );
  }

  const coreId = target.data.coreId;
  let subscription: LayoutSubscription | undefined;
  let first: LayoutSnapshot | undefined;
  try {
    const core = await options.coreSessions.find(coreId, signal);
    if (!core) {
      release();
      return reject(404, "core_unavailable");
    }
    if (!options.layoutWatches || !options.layoutWatches.canWatch(core, signal)) {
      release();
      return reject(501, "watch_unavailable");
    }
    subscription = await options.layoutWatches.subscribe(core, signal);
    first = (await subscription.snapshots.next()).value;
  } catch {
    subscription?.close();
    release();
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  }
  if (!first || signal.aborted || !access.active()) {
    subscription.close();
    release();
    return reject(503, "layout_unavailable");
  }

  let open = true;
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  function finish(failure?: Error) {
    if (!open) return;
    open = false;
    subscription?.close();
    release();
    if (failure) sink.error(failure);
    else sink.close();
  }
  /** 落点只查终端 cwd 表，不跑 Git；仓库投影仍由完整读取刷新。 */
  const event = (snapshot: LayoutSnapshot) =>
    layoutEvent(
      snapshot,
      options.repositories
        ? spacePlaces(snapshot.value, options.repositories.cwds(coreId))
        : undefined,
    );
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller: ReadableStreamDefaultController<Uint8Array>) {
        sink = controller;
        controller.enqueue(event(first));
        signal.addEventListener("abort", () => finish(), { once: true });
      },
      async pull(controller) {
        try {
          // 每个消费方只取最新快照；慢消费方由流自己的背压挡住，不会在 hub 里堆历史事件。
          const next = await subscription.snapshots.next();
          if (!open) return;
          if (next.done || signal.aborted || !access.active()) return finish();
          controller.enqueue(event(next.value));
        } catch {
          finish();
        }
      },
      cancel() {
        if (!open) return;
        open = false;
        subscription?.close();
        release();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}

/**
 * 多 core 复用单条 `/api/layout/watch` 连接（保护本机浏览器 HTTP/1.1 6 连接池）：
 * 过滤出当前存在且支持推送的 core，合并到同一条 NDJSON 流，每帧带 `coreId` 区分来源。
 */
async function watchMultiCoreLayoutStream(
  coreIds: readonly string[],
  options: WorkbenchOptions,
  access: WorkbenchAccess,
  signal: AbortSignal,
  release: () => void,
): Promise<Response> {
  const found: CoreSession[] = [];
  for (const coreId of coreIds) {
    try {
      const core = await options.coreSessions.find(coreId, signal);
      if (core) found.push(core);
    } catch {
      // 单个 core 查找失败时继续尝试其余 core。
    }
  }
  if (found.length === 0) {
    release();
    return reject(404, "core_unavailable");
  }
  const watchable = options.layoutWatches
    ? found.filter((core) => options.layoutWatches!.canWatch(core, signal))
    : [];
  if (watchable.length === 0) {
    release();
    return reject(501, "watch_unavailable");
  }

  const entries: { coreId: string; subscription: LayoutSubscription; first: LayoutSnapshot }[] = [];
  const closeAll = () => {
    for (const entry of entries) entry.subscription.close();
  };
  try {
    for (const core of watchable) {
      let subscription: LayoutSubscription | undefined;
      try {
        subscription = await options.layoutWatches!.subscribe(core, signal);
        const first = (await subscription.snapshots.next()).value;
        if (first) {
          entries.push({ coreId: core.coreId, subscription, first });
        } else {
          subscription.close();
        }
      } catch {
        subscription?.close();
      }
    }
  } catch {
    closeAll();
    release();
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  }
  if (entries.length === 0 || signal.aborted || !access.active()) {
    closeAll();
    release();
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  }

  const eventFor = (coreId: string, snapshot: LayoutSnapshot) =>
    layoutEvent(
      snapshot,
      options.repositories
        ? spacePlaces(snapshot.value, options.repositories.cwds(coreId))
        : undefined,
      coreId,
    );

  let open = true;
  let remaining = entries.length;
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  function finish(failure?: Error) {
    if (!open) return;
    open = false;
    closeAll();
    release();
    if (failure) sink.error(failure);
    else sink.close();
  }

  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller: ReadableStreamDefaultController<Uint8Array>) {
        sink = controller;
        for (const entry of entries) {
          controller.enqueue(eventFor(entry.coreId, entry.first));
        }
        signal.addEventListener("abort", () => finish(), { once: true });
        for (const entry of entries) {
          void (async () => {
            try {
              while (!signal.aborted) {
                const next = await entry.subscription.snapshots.next();
                if (!open || signal.aborted) return;
                if (next.done || !access.active()) return;
                controller.enqueue(eventFor(entry.coreId, next.value));
              }
            } catch {
              // 单个 core 订阅结束时退出该泵；全部结束时关闭整条流，客户端自动重连补齐。
            } finally {
              entry.subscription.close();
              remaining -= 1;
              if (remaining <= 0) finish();
            }
          })();
        }
      },
      cancel() {
        if (!open) return;
        open = false;
        closeAll();
        release();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}

/** 重新运行已退出的程序：起新终端并让布局里显示旧终端的窗格改显示它，属于布局改动，用 layout-edit 证明。 */
async function rerun(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  if (access.authorize("layout-edit", body)) return reject(403, "invalid_proof");
  const reference = terminalReferenceSchema.safeParse(
    typeof body === "object" && body && "reference" in body ? body.reference : undefined,
  );
  if (!reference.success) return reject(400, "invalid_request");
  // 重新运行会起一个新程序，和新建终端一样要能接管（ADR-0008：权限等同接管）。
  if (!access.mayControl()) return reject(403, "control_denied");
  try {
    const address = await options.reruns.rerun(reference.data);
    if (!access.active()) return reject(401, "session_required");
    return send(200, { address } satisfies TerminalRerunReceipt);
  } catch (error) {
    if (isWriteOutcomeUnknown(error)) {
      return send(504, { error: "outcome_unknown", outcomeUnknown: true });
    }
    if (!access.active()) return reject(401, "session_required");
    if (error instanceof TerminalUnavailable) return reject(404, "terminal_unavailable");
    return reject(503, "core_unavailable");
  }
}

async function control(
  request: WorkbenchRequest,
  { terminalControl, screens }: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  const { controlScopeId } = access;
  if (!access.active()) return reject(401, "session_required");
  if (!access.mayControl()) return reject(403, "control_denied");
  const body = await request.json();
  if (!access.active()) return reject(401, "session_required");
  // 通过 Companion 的流绑定访问会话，直连桌面的流绑定本机窗口。
  if (request.path === "/api/terminal/control") {
    const parsed = takeControlSchema.safeParse(body);
    if (!parsed.success) return reject(400, "invalid_request");
    const holder = access.holder();
    // 本机主人经这里委托桌面 Host 或 Companion 内嵌 Host 接管。中继 Web 按 ADR-0026 走屏幕隧道。
    const delegated = parsed.data.delegated === true;
    if (delegated && access.relay) return reject(426, "screen_protocol_mismatch");
    if (delegated && holder.kind !== "computer" && !screens) return reject(400, "invalid_request");
    const result = await terminalControl.take(
      controlScopeId,
      parsed.data,
      parsed.data.grid,
      holder,
      {
        delegated,
      },
    );
    if (result === "conflict") return reject(409, "control_changed");
    if (result === "unavailable") return reject(503, "core_unavailable");
    if (!access.active()) return reject(401, "session_required");
    return send(200, result);
  }
  if (request.path === "/api/terminal/activity") {
    const activity = terminalActivitySchema.safeParse(body);
    if (!activity.success) return reject(400, "invalid_request");
    return terminalControl.noteActivity(controlScopeId, activity.data) === "accepted"
      ? send(200, { accepted: true })
      : reject(409, "control_changed");
  }
  const input = terminalInputSchema.safeParse(body);
  if (!input.success) return reject(400, "invalid_request");
  const result = terminalControl.write(controlScopeId, input.data, input.data.command);
  if (result === "conflict") return reject(409, "control_changed");
  if (result === "unknown") return send(504, { error: "outcome_unknown", outcomeUnknown: true });
  if (result === "unavailable") return reject(503, "core_unavailable");
  // 按键延迟追踪的 `core` 点位（SIGO-176）：字节已写进 core 套接字的墙钟时间（毫秒，微秒精度），
  // 渲染端换算到自己的时基。只是一个响应头，不改线上结构。
  return send(
    200,
    { accepted: true },
    {
      [TERMINAL_INPUT_CORE_AT_HEADER]: (performance.timeOrigin + performance.now()).toFixed(3),
    },
  );
}

/** 单条终端流积压超过这个字节数就断开，客户端重连后从新快照开始。 */
const MAX_TERMINAL_BACKLOG_BYTES = 6 * 1024 * 1024;

/**
 * 终端流（NDJSON）：等到 core 的第一条事件才定状态码，之后按消费方读取的节奏从 core 拉事件；
 * 控制权变化随时插入。消费方取消、请求方断开、会话失效或窗口关闭（`access.watch`）时结束，
 * 结束时消费方还有积压就以错误断开，否则正常结束。
 */
async function* withoutOutput<T extends { kind: string }>(events: AsyncGenerator<T>) {
  for await (const event of events) if (event.kind !== "data") yield event;
}

async function streamTerminal(
  { coreSessions, terminalControl, environmentId, imagePasteAvailable }: WorkbenchOptions,
  access: WorkbenchAccess,
  reference: TerminalReference,
  closed: AbortSignal | undefined,
  initiallyVisible: boolean,
  output = true,
  imagePaste = false,
): Promise<Response> {
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  if (closed?.aborted) abort();
  else closed?.addEventListener("abort", abort, { once: true });
  const unwatch = access.watch(controller);
  const checkSession = setInterval(() => {
    if (!access.active()) abort();
  }, 1000);
  let unwatchControl: (() => void) | undefined;
  let released = false;
  function release() {
    if (released) return;
    released = true;
    abort();
    clearInterval(checkSession);
    unwatchControl?.();
    unwatchControl = undefined;
    unwatch();
    closed?.removeEventListener("abort", abort);
  }

  let imageRoute: CoreObservationRoute | undefined;
  const observed = observeTerminal(
    coreSessions,
    environmentId,
    reference,
    signal,
    imagePaste && output && access.relay && access.mayControl() && imagePasteAvailable?.()
      ? (route) => {
          imageRoute = route;
        }
      : undefined,
  );
  // 不带输出（`output: false`）：画面改由桌面的终端 Host 直接从 core 取（SIGO-179），这条流只送尺寸与
  // 控制事件，终端输出字节不进回复，也就不经桌面主进程转发。
  const events = output ? observed : withoutOutput(observed);
  let first: Awaited<ReturnType<typeof events.next>>;
  try {
    first = await events.next();
  } catch (error) {
    const ended = signal.aborted || !access.active();
    release();
    if (ended) return reject(401, "session_required");
    if (error instanceof TerminalUnavailable) return reject(404, "terminal_unavailable");
    return reject(503, "core_unavailable");
  }
  if (first.done || signal.aborted || !access.active()) {
    release();
    void events.return(undefined).catch(() => undefined);
    return reject(401, "session_required");
  }

  const encode = (event: (typeof first)["value"]) =>
    ndjson(
      event.kind === "data"
        ? { kind: event.kind, data: Buffer.from(event.data).toString("base64") }
        : event,
    );
  let open = true;
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  function finish(failure?: Error) {
    if (!open) return;
    open = false;
    // 原来的 Node 响应在积压未清（需要 drain）时直接断开，这里同样以错误结束。
    const error =
      failure ?? (backlog(sink) >= STREAM_HIGH_WATER_BYTES ? new Error("backlog") : undefined);
    release();
    // 生成器停在 yield 时不会再被拉取，主动收尾让它释放 core 订阅。
    void events.return(undefined).catch(() => undefined);
    if (error) sink.error(error);
    else sink.close();
  }
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        sink = controller;
        controller.enqueue(encode(first.value));
        try {
          unwatchControl = terminalControl.watch(
            reference,
            access.controlScopeId,
            (event) => {
              if (!open) return;
              if (backlog(controller) > MAX_TERMINAL_BACKLOG_BYTES)
                finish(new Error("terminal stream backlog"));
              else controller.enqueue(ndjson(event));
            },
            // 在场投影里这条流显示的身份：设备用它在环境里的显示名，桌面工作台是「这台电脑」。
            access.holder(),
            initiallyVisible,
            imageRoute,
          );
        } catch (error) {
          // 挂控制权投影失败：流建不起来，先放掉已建好的会话关注、定时器和 core 查看流再抛出。
          open = false;
          release();
          void events.return(undefined).catch(() => undefined);
          throw error;
        }
        signal.addEventListener("abort", () => finish(), { once: true });
      },
      async pull(controller) {
        try {
          const next = await events.next();
          if (!open) return;
          if (next.done || signal.aborted || !access.active()) return finish();
          controller.enqueue(encode(next.value));
        } catch {
          finish();
        }
      },
      cancel() {
        open = false;
        release();
        void events.return(undefined).catch(() => undefined);
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}

/** 单条 Inbox 流积压超过这个字节数就断开，客户端重连后从新快照开始。 */
const MAX_INBOX_BACKLOG_BYTES = 1024 * 1024;

/**
 * Inbox 流（NDJSON）：先发当前快照，再按投影变化发增量。所有 core 都断开、换 core、
 * 会话失效、窗口关闭或消费方积压时结束，客户端重新订阅后从新快照恢复。桌面工作台直连本机 core 时复用。
 */
export function streamInbox(
  agents: {
    current(): Pick<NonNullable<ReturnType<InboxSource["current"]>>, "inbox"> | undefined;
    subscribe: InboxSource["subscribe"];
  },
  access: Pick<WorkbenchAccess, "active" | "watch">,
  closed?: AbortSignal,
): Response {
  const first = agents.current();
  if (!first) return reject(503, "core_unavailable");
  const controller = new AbortController();
  const { signal } = controller;
  let open = true;
  let release: (() => void) | undefined;
  // 请求方中止读取（渲染进程放弃 fetch、客户端断开）：即使没触发 cancel 也结束这条流、放掉订阅。
  const abort = () => controller.abort();
  const stream = new ReadableStream<Uint8Array>(
    {
      start(sink) {
        let previous = first.inbox;
        // 积压超限时 abort 会同步结束流；之后的写入一律丢弃，不往已结束的流里 enqueue。
        function write(event: object) {
          if (signal.aborted) return;
          sink.enqueue(ndjson(event));
          if (backlog(sink) > MAX_INBOX_BACKLOG_BYTES) controller.abort();
        }
        write({ kind: "snapshot", inbox: previous });
        const unsubscribe = agents.subscribe(() => {
          if (signal.aborted) return;
          if (!access.active()) return controller.abort();
          const projected = agents.current();
          if (!projected) return controller.abort();
          for (const event of diffInbox(previous, projected.inbox)) {
            write(event);
            if (signal.aborted) return;
          }
          previous = projected.inbox;
        });
        const unwatch = access.watch(controller);
        closed?.addEventListener("abort", abort, { once: true });
        if (closed?.aborted) abort();
        release = () => {
          unsubscribe();
          unwatch();
          closed?.removeEventListener("abort", abort);
        };
        function finish() {
          if (!open) return;
          open = false;
          release?.();
          // 积压未清（原来的 Node 响应需要 drain）时以错误断开，否则正常结束。
          if (backlog(sink) >= STREAM_HIGH_WATER_BYTES)
            sink.error(new Error("inbox stream backlog"));
          else sink.close();
        }
        if (signal.aborted) finish();
        else signal.addEventListener("abort", finish, { once: true });
      },
      cancel() {
        if (!open) return;
        open = false;
        release?.();
        controller.abort();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}
