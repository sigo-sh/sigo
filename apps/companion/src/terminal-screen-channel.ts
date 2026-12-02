import { TERMINAL_HOST_PROTOCOL } from "@sigo/terminal-host/contract";
import {
  remoteScreenOpenSchema,
  remoteScreenUpdateSchema,
  serveRemoteTerminalHost,
  SCREEN_PROTOCOL_VERSION,
  type DirectAttachment,
  type LoadedTerminalHost,
  type RemoteTerminalHost,
} from "@sigo/terminal-host/node";
import type { TerminalControl } from "@sigo/terminals/server";

import type { WorkbenchAccess, WorkbenchRequest } from "./workbench.ts";

// 远程 Host 通道（SIGO-189，ADR-0017「远程走 Host」）：Companion 内嵌同一个 Rust 终端 Host，经中继打开电脑的设备
// 与本机浏览器都从这里拿屏幕差分。`/api/terminal/screen` 开一条压缩下行流（一页一条，多个终端共用），
// `/api/terminal/screen/update` 送上行请求（订阅、确认、暂停恢复、拉历史）；中继上的上行是同一条隧道里的
// 后续请求，不再握手。通道按访问会话（controlScopeId）归属，别的会话拿不到；会话失效、换 core、
// 读取方断开时结束并放掉全部订阅。接管与输入（SIGO-186 起含语义按键与鼠标）也经这条通道由 Host 编码执行，但只在
// TerminalControl 核对本次接管的租约时才放行（本机浏览器沿用本机主人委托接管）。

const MAX_CHANNELS_PER_SESSION = 4;
const SESSION_CHECK_MS = 1000;

export interface TerminalScreenOptions {
  /** 内嵌的 Host（按需加载一次）。 */
  host: () => LoadedTerminalHost;
  terminalControl: TerminalControl;
  sealAttachment?: (route: DirectAttachment, scope: string) => string | undefined;
  /** 这一刻可连的 core socket（与 Companion 自己连 core 同一套来源）。 */
  sockets: () => Promise<readonly string[]>;
  /** 这个访问会话此刻能否写这个终端（TerminalControl 的租约，`holdsInput`）。 */
  mayWrite: (
    scope: string,
    terminal: { readonly coreId: string; readonly address: string },
  ) => boolean;
}

const STREAM_HEADERS = {
  "Content-Type": "application/octet-stream",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
} as const;

function reject(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

interface ScreenChannel {
  remote: RemoteTerminalHost;
  tunnel?: string;
  signal: AbortSignal;
}

function imageScope(session: string, tunnel: string) {
  return `relay:${session}:${tunnel}`;
}

export class TerminalScreenChannels {
  readonly #options: TerminalScreenOptions;
  readonly #sessions = new Map<string, Map<string, ScreenChannel>>();

  constructor(options: TerminalScreenOptions) {
    this.#options = options;
  }

  /** 当前开着的通道数（测试与诊断用）。 */
  get size(): number {
    let total = 0;
    for (const channels of this.#sessions.values()) total += channels.size;
    return total;
  }

  /** 附着凭据只在签发它的那条受信设备屏幕隧道仍在线时有效。 */
  imageAttachment(
    access: WorkbenchAccess,
    attachment: string,
  ): { proof: string; scope: string; signal: AbortSignal } | undefined {
    const channel = this.#sessions.get(access.controlScopeId)?.get(attachment.slice(0, 36));
    if (!access.relay || !channel?.tunnel || channel.signal.aborted) return;
    return {
      proof: attachment.slice(36),
      scope: imageScope(access.controlScopeId, channel.tunnel),
      signal: channel.signal,
    };
  }

  async handle(request: WorkbenchRequest, access: WorkbenchAccess): Promise<Response> {
    if (!access.active()) return reject(401, "session_required");
    const body = await request.json();
    if (!access.active()) return reject(401, "session_required");
    return request.path === "/api/terminal/screen/update"
      ? this.#update(body, access)
      : this.#open(body, request, access);
  }

  #open(body: unknown, request: WorkbenchRequest, access: WorkbenchAccess): Response {
    const error = access.authorize("observe", body);
    if (error) return reject(error === "invalid_request" ? 400 : 403, error);
    const parsed = remoteScreenOpenSchema.safeParse(body);
    if (!parsed.success) return reject(400, "invalid_request");
    const { channel: channelId, protocol, version } = parsed.data;
    if (protocol !== TERMINAL_HOST_PROTOCOL) return reject(426, "terminal_host_protocol_mismatch");
    if (access.relay && (version !== SCREEN_PROTOCOL_VERSION || !access.screenTunnel))
      return reject(426, "screen_protocol_mismatch");
    const scope = access.controlScopeId;
    const channels = this.#sessions.get(scope) ?? new Map<string, ScreenChannel>();
    if (channels.has(channelId)) return reject(409, "channel_exists");
    if (channels.size >= MAX_CHANNELS_PER_SESSION) return reject(429, "channel_limit");
    const host = this.#options.host();
    if (host.kind !== "loaded") return reject(503, "terminal_host_unavailable");

    const lifetime = new AbortController();
    const tunnel = access.screenTunnel;
    const remote = serveRemoteTerminalHost(host, {
      sockets: this.#options.sockets,
      reportRoute: !access.relay || (!!tunnel && access.mayControl()),
      sealAttachment: (route) => {
        const proof = this.#options.sealAttachment?.(
          route,
          tunnel ? imageScope(scope, tunnel) : scope,
        );
        return proof && tunnel ? channelId + proof : proof;
      },
      ...(access.relay && {
        screenControl: (target, version, onClose, onHide) => {
          const control = this.#options.terminalControl;
          if (!access.active() || !access.mayControl())
            return { result: { status: 403, error: "control_denied" } };
          const receipt = control.takeOnScreen(
            scope,
            target,
            version,
            access.holder(),
            onClose,
            onHide,
          );
          if (receipt === "conflict") return { result: { status: 409, error: "control_changed" } };
          const versionedReceipt = { streamId: version.streamId, ...receipt };
          return {
            result: { status: 200, ...receipt },
            valid: () =>
              access.active() &&
              access.mayControl() &&
              control.screenLease(scope, versionedReceipt),
            beforeInput: () => control.cancelImagePasteForInput(scope, versionedReceipt),
            release: () => control.releaseScreenLease(scope, version.streamId, receipt.receipt),
          };
        },
      }),
      authorizeInput: (terminal) => access.active() && this.#options.mayWrite(scope, terminal),
    });
    const entry = { remote, signal: lifetime.signal, ...(tunnel && { tunnel }) };
    channels.set(channelId, entry);
    this.#sessions.set(scope, channels);
    const unwatch = access.watch(lifetime);
    const check = setInterval(() => {
      if (!access.active()) lifetime.abort();
    }, SESSION_CHECK_MS);
    const end = () => lifetime.abort();
    request.signal?.addEventListener("abort", end, { once: true });
    lifetime.signal.addEventListener(
      "abort",
      () => {
        clearInterval(check);
        unwatch();
        request.signal?.removeEventListener("abort", end);
        if (channels.get(channelId) === entry) channels.delete(channelId);
        if (!channels.size && this.#sessions.get(scope) === channels) this.#sessions.delete(scope);
        remote.close();
      },
      { once: true },
    );
    if (request.signal?.aborted) end();
    // 读取方取消（本机监听上客户端断开、隧道关闭）也走同一条收尾。
    const reader = remote.body.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await reader.read();
        if (next.done) {
          end();
          controller.close();
        } else controller.enqueue(next.value);
      },
      cancel() {
        end();
      },
    });
    return new Response(stream, { status: 200, headers: STREAM_HEADERS });
  }

  #update(body: unknown, access: WorkbenchAccess): Response {
    const parsed = remoteScreenUpdateSchema.safeParse(body);
    if (!parsed.success) return reject(400, "invalid_request");
    const entry = this.#sessions.get(access.controlScopeId)?.get(parsed.data.channel);
    if (!entry || entry.tunnel !== access.screenTunnel || (access.relay && !entry.tunnel))
      return reject(404, "channel_unavailable");
    entry.remote.deliver(parsed.data.messages);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
}
