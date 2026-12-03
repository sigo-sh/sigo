import { MAX_TUNNEL_FRAME } from "@sigo/relay-tunnel/limits";

// 经中继的终端数据通道（ADR-0028，SIGO-293）：浏览器在一条端到端加密隧道里请求 `RELAY_RECORDS_PATH`，
// Companion 把它接到本机监听上的数据通道 WebSocket（受信设备身份 + observe 持钥证明），两头转发同一种二进制记录。
// - 首个请求体是 observe 持钥证明的 JSON（Companion 原样放进 WebSocket 握手的查询串 `proof`）。
// - 下行：每条本机 WebSocket 消息按响应数据帧转发（可能把一条记录切成几帧；浏览器用流式读记录）。
// - 上行：一条数据通道消息拆成若干后续请求帧，每帧首字节标明是否最后一段，Companion 拼回一条消息再交给本机数据通道。
// 隧道不解析记录内容：记录格式归 `@sigo/terminals/contract`，这里只管搬运。

/** 与 `@sigo/terminals/contract` 的 `TERMINAL_RECORDS_PATH` 相同（环境 context 不依赖终端 context，单独声明）。 */
export const RELAY_RECORDS_PATH = "/api/terminal/records";
/** 与 `@sigo/terminals/contract` 的 `TERMINAL_RECORDS_PROTOCOL` 相同。 */
export const RELAY_RECORDS_PROTOCOL = "sigo.terminal-records.v1";
/** 数据通道响应头里的内容类型。 */
export const RELAY_RECORDS_CONTENT_TYPE = "application/vnd.sigo.terminal-records";

/** 上行一条消息的上限，与 Companion 数据通道 WebSocket 的单条消息上限一致。 */
export const MAX_RELAY_RECORDS_MESSAGE: number = 1024 * 1024;

/** 上行分段的首字节。 */
export const recordsPiece = { more: 0, last: 1 } as const;

/** 每段（不含首字节）的上限：加上首字节与 16 字节 AES-GCM 标签后仍是一帧隧道帧。 */
export const MAX_RECORDS_PIECE: number = MAX_TUNNEL_FRAME - 16 - 1;

/** 把一条上行消息拆成后续请求帧的明文（首字节 more / last）。空消息不发。 */
export function splitRecordsMessage(message: Uint8Array): Uint8Array<ArrayBuffer>[] {
  if (message.byteLength === 0) return [];
  if (message.byteLength > MAX_RELAY_RECORDS_MESSAGE)
    throw new Error("Terminal records message is too large.");
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  for (let offset = 0; offset < message.byteLength; offset += MAX_RECORDS_PIECE) {
    const end = Math.min(offset + MAX_RECORDS_PIECE, message.byteLength);
    const piece = new Uint8Array(end - offset + 1);
    piece[0] = end === message.byteLength ? recordsPiece.last : recordsPiece.more;
    piece.set(message.subarray(offset, end), 1);
    pieces.push(piece);
  }
  return pieces;
}

/** 把后续请求帧拼回上行消息：首字节不对、空段、超过单条上限都抛错（调用方关隧道）。 */
export class RecordsMessageAssembler {
  #parts: Uint8Array[] = [];
  #length = 0;

  /** 收一段；是最后一段时返回拼好的整条消息。 */
  push(piece: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
    const flag = piece[0];
    if ((flag !== recordsPiece.more && flag !== recordsPiece.last) || piece.byteLength < 2)
      throw new Error("Invalid terminal records piece.");
    const body = piece.subarray(1);
    if (this.#length + body.byteLength > MAX_RELAY_RECORDS_MESSAGE)
      throw new Error("Terminal records message is too large.");
    this.#parts.push(body);
    this.#length += body.byteLength;
    if (flag === recordsPiece.more) return undefined;
    const message = new Uint8Array(this.#length);
    let offset = 0;
    for (const part of this.#parts) {
      message.set(part, offset);
      offset += part.byteLength;
    }
    this.#parts = [];
    this.#length = 0;
    return message;
  }
}
