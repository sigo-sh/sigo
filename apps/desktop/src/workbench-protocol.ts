import { z } from "zod";

import { CompanionUnavailable, type OwnerSession } from "./companion-client.ts";
import { WORKBENCH_HEADERS } from "./workbench-headers.ts";

// 桌面工作台协议里 `/api/…` 的转发（ADR-0011、ADR-0014）：主进程不持有任何环境状态，本机接口原样转给
// 这台电脑唯一的环境服务 Companion（loopback，以本机主人身份），路径不改写：页面与本机浏览器一样只用同源 `/api`。
// 账号下另一台电脑由渲染进程经 Web 的中继客户端自己打开（SIGO-167），主进程不开中继连接。
// 这里不依赖 Electron，窗口身份由调用方（协议 handler）核对后传入；工作台 API 契约测试以同一入口驱动
// 「桌面协议」传输。

/**
 * 终端字节不经主进程（SIGO-183，ADR-0017）：桌面上的终端画面、按键与尺寸只走 Rust Host 的端口。
 * 主进程不转发 HTTP 输入，也不转发 Companion 内嵌 Host 的远程通道（`/api/terminal/screen` 及其上行，
 * SIGO-189：带屏幕差分与按键），查看流只转发不带输出的（`output: false`：尺寸与接管、在场等控制事件）。
 * Companion 的这些接口仍服务本机浏览器与经中继的设备，只是桌面窗口用不到。
 */
const TERMINAL_INPUT_PATH = "/api/terminal/input";
const TERMINAL_SCREEN_PATH = "/api/terminal/screen";
const controlOnlyObserveSchema = z.object({ output: z.literal(false) });
const channelUpdateSchema = z.object({ kind: z.string() });

/** 这条请求会让主进程转发终端字节（输出或输入）：协议不转发。 */
function carriesTerminalBytes(path: string, body: Uint8Array) {
  if (path === TERMINAL_INPUT_PATH) return true;
  if (path === TERMINAL_SCREEN_PATH || path.startsWith(`${TERMINAL_SCREEN_PATH}/`)) return true;
  if (path !== "/api/observe" && path !== "/api/observe/channel/update") return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    // 不是 JSON：Companion 也会拒绝，这里直接不转发。
    return true;
  }
  if (path === "/api/observe/channel/update") {
    const update = channelUpdateSchema.safeParse(parsed);
    if (!update.success) return true;
    if (update.data.kind !== "open") return false;
  }
  return !controlOnlyObserveSchema.safeParse(parsed).success;
}

/** 请求体读取上限：真正的上限（4096 字节）由 Companion 判定并回 413；这里只防渲染进程把主进程内存撑爆。 */
const MAX_FORWARDED_BODY_BYTES = 64 * 1024;

/** 协议只服务的那个工作台窗口：关闭时 lifetime 中止，进行中的转发与流随之结束。 */
export interface WorkbenchWindow {
  lifetime: AbortController;
  /** 这个窗口的本机主人会话（独立的接管范围）。 */
  companion: OwnerSession;
}

/** 协议拒绝的响应：空体，带与页面相同的安全头。 */
export function refuse(status: number): Response {
  return new Response(null, { status, headers: WORKBENCH_HEADERS });
}

/**
 * 转发回来的回复补上协议统一的安全头。Companion 下发的 cookie 不交给渲染进程（本机主人 cookie 只在主进程）。
 * 流体原样交回：渲染进程放弃时 Electron 取消它，loopback 连接随之断开。
 */
function protect(response: Response) {
  const headers = new Headers(response.headers);
  headers.delete("set-cookie");
  for (const [name, value] of Object.entries(WORKBENCH_HEADERS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function readBody(request: Request) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_FORWARDED_BODY_BYTES) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * 协议里一条 `/api/…` 请求（调用方已核对窗口身份、确认路径落在 `/api/` 下），原样转给本机 Companion。
 * 方法、请求体上限、未知接口都由 Companion 判定，与本机浏览器、中继拿到的回复一致。
 */
export async function serveWorkbenchApi(
  request: Request,
  window: WorkbenchWindow,
): Promise<Response> {
  const url = new URL(request.url);
  // 接口只认字面的 `/api/<接口>`；`/api` 本身、首段编码过（`/%61pi/`）或大小写不同的写法按未知接口拒绝，
  // 不转给 Companion（它会把不在 `/api/` 下的路径当页面）。
  if (!url.pathname.startsWith("/api/")) return refuse(404);
  // 本机认证端点只给浏览器用：桌面窗口靠进程边界证明身份，cookie 由主进程兑换。
  if (url.pathname.startsWith("/api/local/")) return refuse(404);

  const body = await readBody(request);
  if (body === undefined) return refuse(413);
  if (carriesTerminalBytes(url.pathname, body)) return refuse(404);
  // 渲染进程放弃请求或窗口关闭都中止转发。Electron 45 实测不中止 request.signal，而是取消回复的流体
  // （回复已返回或稍后才返回都会取消），流体取消即断开转发；request.signal 留着按 Fetch 语义兜底。
  const signal = AbortSignal.any([request.signal, window.lifetime.signal]);
  try {
    return protect(
      await window.companion.fetch({
        method: request.method,
        path: url.pathname + url.search,
        contentType: request.headers.get("content-type"),
        ...(body.byteLength > 0 && { body }),
        signal,
      }),
    );
  } catch (error: unknown) {
    // 窗口已关闭或渲染进程已放弃时转发被中止，不算故障；Companion 正在重启回 503，页面按断开处理后重连。
    if (signal.aborted || error instanceof CompanionUnavailable) return refuse(503);
    console.error(error);
    return refuse(500);
  }
}
