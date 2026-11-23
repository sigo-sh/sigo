/**
 * 执行器 ↔ Chrome 扩展的消息（经 relay 透传，规格 §1 / §5.1）。分帧同 Native Messaging：4 字节小端长度 + UTF-8 JSON；
 * relay 不解析内容。扩展与执行器各自 import 本文件（扩展单独打包），两端形状一致。
 *
 * SIGLA-2250 起浏览器四件（标签 / 读 / 截图 / 动作）都走这里：`act` 带 KV 追加的资金类名单，扩展按同一份纯函数再判一次 H1。
 */

/** 动作（wire 形状，与 `desktop__browser_act` 的输入一致）。 */
export type RelayBrowserAction =
  | { readonly type: "navigate"; readonly url: string }
  | { readonly type: "click"; readonly ref: string }
  | { readonly type: "type"; readonly ref: string; readonly text: string }
  | { readonly type: "press"; readonly key: string }
  | { readonly type: "scroll"; readonly dy: number }
  | { readonly type: "select"; readonly ref: string; readonly value: string };

export type RelayRequest =
  | { readonly id: number; readonly type: "tab_url"; readonly tabId: string }
  | { readonly id: number; readonly type: "tabs" }
  | { readonly id: number; readonly type: "ref_info"; readonly tabId: string; readonly ref: string }
  | {
      readonly id: number;
      readonly type: "read";
      readonly tabId?: string;
      readonly url?: string;
      readonly runId: string | null;
    }
  | { readonly id: number; readonly type: "screenshot"; readonly tabId: string }
  | {
      readonly id: number;
      readonly type: "act";
      readonly tabId: string;
      readonly action: RelayBrowserAction;
      /** KV `financeSites` 的追加项（随包底线在两端各有一份，不经这里）。 */
      readonly financeSites: readonly string[];
    }
  | { readonly id: number; readonly type: "close_run_tabs"; readonly runId: string };

/** 不带 id 的请求体（发送方补 id）。 */
export type RelayRequestBody = RelayRequest extends infer R
  ? R extends RelayRequest
    ? Omit<R, "id">
    : never
  : never;

/**
 * 回包错误码：
 * - `blocked_finance_site`：H1（资金类网站 / 浏览器内部页），`reason` + `host` 说明拦的是哪一类；
 * - `element_not_found`：`ref` 失效（下一次快照后 / 页面已变）；
 * - `browser_unavailable`：扩展在，但目标标签没了。
 */
export type RelayErrorCode =
  | "element_not_found"
  | "invalid_input"
  | "internal"
  | "blocked_finance_site"
  | "browser_unavailable";

export type RelayResponse =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: RelayErrorCode;
      readonly reason?: "finance" | "browser_internal";
      readonly host?: string;
    };

/** 单条消息上限：Chrome → 宿主 64 MiB；快照远小于它，超了按坏帧断开。 */
export const RELAY_MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

export function encodeRelayMessage(message: unknown): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(message));
  const frame = new Uint8Array(4 + body.length);
  new DataView(frame.buffer).setUint32(0, body.length, true);
  frame.set(body, 4);
  return frame;
}

/** 增量解帧：喂字节，吐出完整消息；坏帧（超长 / 非 JSON）抛错，调用方断开连接。 */
export function createRelayDecoder(): (chunk: Uint8Array) => unknown[] {
  let buffer = new Uint8Array(0);
  return (chunk) => {
    const merged = new Uint8Array(buffer.length + chunk.length);
    merged.set(buffer);
    merged.set(chunk, buffer.length);
    buffer = merged;
    const messages: unknown[] = [];
    for (;;) {
      if (buffer.length < 4) break;
      const length = new DataView(buffer.buffer, buffer.byteOffset).getUint32(0, true);
      if (length > RELAY_MAX_MESSAGE_BYTES) throw new Error("relay frame too large");
      if (buffer.length < 4 + length) break;
      messages.push(JSON.parse(new TextDecoder().decode(buffer.subarray(4, 4 + length))));
      buffer = buffer.slice(4 + length);
    }
    return messages;
  };
}
