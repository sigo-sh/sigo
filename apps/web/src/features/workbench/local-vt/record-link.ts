// 数据通道 worker 的传输（ADR-0028，SIGO-289）：记录格式一样，传输按所在壳不同——浏览器与未托管 Companion 的桌面
// 用 Companion 回环 WebSocket；桌面托管 Companion 时用主进程交来的 MessagePort（端口协议见
// `@sigo/terminals/contract` 的 record-port）；经中继的远程电脑用端到端加密隧道（SIGO-293）。
// 各种传输都保证 `close` 事件恰好一次。
import { openRecordsThroughRelay, type RelayRecordsTunnel } from "@sigo/relay/client";
import {
  RECORD_PORT_ACK_BYTES,
  TERMINAL_RECORDS_PROTOCOL,
  type RecordPortUpstream,
} from "@sigo/terminals/contract";

export interface RecordLink {
  /** 发出一段上行记录字节；已关闭时丢弃。 */
  send(bytes: Uint8Array<ArrayBuffer>): void;
  /** 结束传输（协议错误或不再需要）；`close` 事件随后到达（端口立即到达）。 */
  close(): void;
}

export interface RecordLinkEvents {
  open(): void;
  /** 一段下行字节（可能含多条记录或半条）。 */
  message(bytes: Uint8Array): void;
  close(): void;
}

/** Companion 回环 WebSocket（`ws://<主机>/api/terminal/records`，同源 cookie 或桌面主进程在握手时补上）。 */
export function openSocketLink(url: string, events: RecordLinkEvents): RecordLink {
  const socket = new WebSocket(url, TERMINAL_RECORDS_PROTOCOL);
  socket.binaryType = "arraybuffer";
  let open = false;
  socket.addEventListener("open", () => {
    open = true;
    events.open();
  });
  socket.addEventListener("message", (event) => {
    if (event.data instanceof ArrayBuffer) events.message(new Uint8Array(event.data));
  });
  socket.addEventListener("close", () => events.close());
  return {
    send(bytes) {
      if (open && socket.readyState === WebSocket.OPEN) socket.send(bytes);
    },
    close: () => socket.close(1002, "protocol_error"),
  };
}

/** 结构化克隆来的字节：按内部类型认，不依赖 realm（测试里端口来自 Node，`instanceof` 认不出）。 */
function isBytes(value: unknown): value is Uint8Array {
  return (
    ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === "[object Uint8Array]"
  );
}

/**
 * 主进程交来的 MessagePort（另一头是托管 Companion）：一接上就算打开。下行字节处理完回确认（攒够
 * `RECORD_PORT_ACK_BYTES` 立即回，否则本轮消息处理完后回），Companion 据此做背压。
 */
export function openPortLink(port: MessagePort, events: RecordLinkEvents): RecordLink {
  let closed = false;
  let unacked = 0;
  let flushing: ReturnType<typeof setTimeout> | undefined;
  const post = (message: RecordPortUpstream) => port.postMessage(message);
  function flush() {
    clearTimeout(flushing);
    flushing = undefined;
    if (closed || unacked === 0) return;
    post({ ack: unacked });
    unacked = 0;
  }
  function finish() {
    if (closed) return;
    closed = true;
    clearTimeout(flushing);
    port.close();
    events.close();
  }
  port.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (closed) return;
    const data = event.data;
    if (!isBytes(data)) {
      finish();
      return;
    }
    events.message(data);
    unacked += data.byteLength;
    if (unacked >= RECORD_PORT_ACK_BYTES) flush();
    else flushing ??= setTimeout(flush, 0);
  });
  // Electron 给 MessagePort 加的 close 事件：另一头关掉或所在进程退出（托管 Companion 重启）。
  port.addEventListener("close", finish);
  port.start();
  queueMicrotask(() => {
    if (!closed) events.open();
  });
  return {
    send(bytes) {
      if (!closed) post(bytes);
    },
    close: finish,
  };
}

/** 经中继的远程电脑（SIGO-293）：隧道握手完成、Companion 接上本机数据通道（响应头 200）才算打开。 */
export interface RelayLinkOffer {
  readonly service: string;
  readonly environmentId: string;
  readonly pin: string;
  readonly credential: string;
  readonly session: string | null;
  readonly proof: string;
}

export function openRelayLink(
  offer: RelayLinkOffer,
  events: RecordLinkEvents,
  open: typeof openRecordsThroughRelay = openRecordsThroughRelay,
): RecordLink {
  const controller = new AbortController();
  let tunnel: RelayRecordsTunnel | undefined;
  let closed = false;
  function finish() {
    if (closed) return;
    closed = true;
    controller.abort();
    tunnel?.close();
    events.close();
  }
  void (async () => {
    const opened = await open(
      {
        service: new URL(offer.service),
        environmentId: offer.environmentId,
        pin: offer.pin,
        credential: offer.credential,
        openSocket: (url, protocols) => new WebSocket(url, protocols),
      },
      { proof: offer.proof, session: offer.session },
      controller.signal,
    );
    tunnel = opened;
    if (closed || opened.head.status !== 200) return;
    events.open();
    for await (const chunk of opened.body) {
      if (closed) return;
      events.message(chunk);
    }
  })()
    .catch(() => undefined)
    .finally(finish);
  return {
    send(bytes) {
      if (!closed && tunnel) tunnel.send(bytes).catch(finish);
    },
    close: finish,
  };
}
