import { terminalHostGreetingSchema, type TerminalHostGreeting } from "./contract.ts";

// 渲染端（浏览器环境）接终端 Host 端口的流程，React-free。端口由桌面 preload 转进页面（ADR-0017）。

/** 渲染端那一头：DOM 的 `MessagePort`（测试里是 Node 的 `MessagePort`，两者都有这些成员）。 */
export interface TerminalHostClientPort {
  addEventListener(type: "message", listener: (event: Event) => void): void;
  removeEventListener(type: "message", listener: (event: Event) => void): void;
  start(): void;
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
