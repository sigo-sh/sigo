import {
  terminalHostGreetingSchema,
  terminalHostMessageSchema,
  type TerminalHostGreeting,
  type TerminalHostMessage,
  type TerminalHostRequest,
} from "./contract.ts";
import { decodeScreenFrame, ScreenFrameError, type ScreenFrame } from "./frame.ts";

export { ScreenMirror, type MirrorCell, type MirrorColors } from "./mirror.ts";

// 渲染端（浏览器环境）接终端 Host 端口的流程，React-free。端口由桌面 preload 转进页面（ADR-0017）。

/** 渲染端那一头：DOM 的 `MessagePort`（测试里是 Node 的 `MessagePort`，两者都有这些成员）。 */
export interface TerminalHostClientPort {
  addEventListener(type: "message", listener: (event: Event) => void): void;
  removeEventListener(type: "message", listener: (event: Event) => void): void;
  start(): void;
  postMessage(message: unknown): void;
}

export interface ReceiveGreetingOptions {
  /** 等握手最多这么久；Host 进程在启动时加载原生模块，正常在几十毫秒内回。 */
  timeoutMs?: number;
}

/**
 * 等端口上的首条消息（Host 握手）并按线上结构校验。不合规或超时都折成 `unavailable`，不抛错：
 * 终端照常走现有链路。订阅与差分帧由 SIGO-179 起接在同一条端口上。
 */
export function receiveTerminalHostGreeting(
  port: TerminalHostClientPort,
  { timeoutMs = 5_000 }: ReceiveGreetingOptions = {},
): Promise<TerminalHostGreeting> {
  return new Promise((resolve) => {
    const finish = (greeting: TerminalHostGreeting) => {
      clearTimeout(timer);
      port.removeEventListener("message", listener);
      resolve(greeting);
    };
    const listener = (event: Event) => {
      const greeting = terminalHostGreetingSchema.safeParse(
        "data" in event ? event.data : undefined,
      );
      finish(
        greeting.success
          ? greeting.data
          : { kind: "unavailable", reason: `终端 Host 握手不合规：${greeting.error.message}` },
      );
    };
    const timer = setTimeout(() => {
      finish({ kind: "unavailable", reason: `终端 Host ${timeoutMs}ms 内没有回握手` });
    }, timeoutMs);
    port.addEventListener("message", listener);
    port.start();
  });
}

/** 订阅结束的原因（见 `terminalEndReasonSchema`）；`invalid` 是本端收到不合规的帧后主动退订。 */
export type TerminalSubscriptionEnd =
  | Extract<TerminalHostMessage, { kind: "end" }>["reason"]
  | "invalid";

export interface TerminalSubscriptionHandlers {
  /**
   * 一份已解码的差分帧（尺寸帧、整屏快照或增量），按 Host 发出的顺序；`bytes` 是帧的线上字节数，
   * `buffer` 是原始帧字节（回调之后不再使用，接收方可以转移它，例如交给渲染 Worker，SIGO-182）。
   */
  frame(frame: ScreenFrame, bytes: number, buffer: ArrayBuffer): void;
  /** 订阅结束，之后不再有帧。 */
  end(reason: TerminalSubscriptionEnd): void;
}

/**
 * 在 Host 端口上订阅一个终端（observe）。同一条端口可以同时有多个订阅，各自以随机 id 区分。
 * 返回取消函数：取消后不再回调。帧按外部输入校验，不合规时退订并以 `invalid` 结束。
 */
export function subscribeTerminal(
  port: TerminalHostClientPort,
  terminal: { readonly coreId: string; readonly address: string },
  handlers: TerminalSubscriptionHandlers,
): () => void {
  const id = crypto.randomUUID();
  let open = true;
  const request = (message: TerminalHostRequest) => port.postMessage(message);
  const finish = (reason: TerminalSubscriptionEnd) => {
    if (!open) return;
    open = false;
    port.removeEventListener("message", listener);
    handlers.end(reason);
  };
  const listener = (event: Event) => {
    const message = terminalHostMessageSchema.safeParse("data" in event ? event.data : undefined);
    if (!open || !message.success || message.data.id !== id) return;
    if (message.data.kind === "end") return finish(message.data.reason);
    let frame: ScreenFrame;
    try {
      frame = decodeScreenFrame(message.data.frame);
    } catch (error) {
      if (!(error instanceof ScreenFrameError)) throw error;
      console.error(error);
      request({ kind: "unsubscribe", id });
      return finish("invalid");
    }
    handlers.frame(frame, message.data.frame.byteLength, message.data.frame);
  };
  port.addEventListener("message", listener);
  port.start();
  request({ kind: "subscribe", id, ...terminal });
  return () => {
    if (!open) return;
    open = false;
    port.removeEventListener("message", listener);
    request({ kind: "unsubscribe", id });
  };
}
