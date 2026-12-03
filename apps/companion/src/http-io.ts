import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";

import { MAX_WORKBENCH_BODY_BYTES, type WorkbenchRequest } from "./workbench.ts";

// Companion HTTP 入口的读写工具：JSON 回复、按上限读 JSON 请求体、把 Web `Response` 写回 Node 响应。
// 各组路由（本机主人、受信设备、Inbox）共用，不含任何业务判断。

export function send(response: ServerResponse, status: number, payload: object): void {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

export function reject(response: ServerResponse, status: number, error: string): void {
  send(response, status, { error });
}

/** 读 JSON 请求体：不是 `application/json`、超过上限或解析失败都为 undefined（调用方按非法请求处理）。 */
export async function readJson(
  request: IncomingMessage,
  maxBytes: number = MAX_WORKBENCH_BODY_BYTES,
): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") return undefined;
  let body = "";
  for await (const chunk of request.setEncoding("utf8").iterator({ destroyOnReturn: false })) {
    body += chunk;
    if (Buffer.byteLength(body) > maxBytes) {
      request.resume();
      return undefined;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/**
 * 把工作台接口的 Web `Response` 写回 Node 响应：按 Node 的背压读流，客户端断开时取消源流
 * （终端流、Inbox 流据此释放 core 订阅）；源流以错误结束（积压超限）时直接断开连接。
 */
export async function writeResponse(response: ServerResponse, reply: Response): Promise<void> {
  const { body } = reply;
  if (response.destroyed) {
    await body?.cancel().catch(() => undefined);
    return;
  }
  response.writeHead(reply.status, Object.fromEntries(reply.headers));
  if (!body) {
    response.end();
    return;
  }
  const reader = body.getReader();
  const closed = new AbortController();
  const onClose = () => {
    closed.abort();
    // 取消会让挂起的 read() 以 done 结束，空闲的流（Inbox 等增量）也能及时收尾。
    reader.cancel().catch(() => undefined);
  };
  response.once("close", onClose);
  // 响应已销毁或已结束（destroy() 之后 'close' 异步才到）：不再写。
  const gone = () => closed.signal.aborted || response.destroyed || response.writableEnded;
  try {
    while (!gone()) {
      const { done, value } = await reader.read();
      // 等 read() 期间响应可能已被销毁，这时不写。
      if (done || gone()) break;
      if (!response.write(value)) await once(response, "drain", { signal: closed.signal });
    }
    // 响应先没了：取消源流，让终端流、Inbox 流放掉 core 订阅（'close' 监听在 finally 里会被摘掉）。
    if (gone()) await reader.cancel().catch(() => undefined);
    else response.end();
  } catch {
    // 源流出错或等 drain 时客户端已断开：断开连接，客户端重连后从新快照开始。
    response.destroy();
  } finally {
    response.off("close", onClose);
  }
}

/** Node 请求的工作台视图：路径、按需读取的 JSON 体，以及客户端断开的信号。 */
export function workbenchRequest(
  request: IncomingMessage,
  response: ServerResponse,
): WorkbenchRequest {
  const closed = new AbortController();
  response.once("close", () => closed.abort());
  return {
    method: request.method ?? "GET",
    path: request.url ?? "/",
    json: () => readJson(request),
    signal: closed.signal,
  };
}
