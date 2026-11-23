// Agents SDK 客户端（`@sigla/bot` headless 里的 `agents/react` + `agents/chat/react`，SIGLA-1656）在 Hermes 上缺的两个全局。
// 由 `bootstrap.ts` 在任何 bot 屏模块求值前调用；两条都是「缺了才补」，不覆盖运行时自带的实现。
//
// - `MessageEvent`：RN 0.86 的 `setUpDOM` 装了 `Event` / `EventTarget`，但没有 `MessageEvent`。
//   partysocket 在 RN 下走 `cloneEventNode`，收到每一帧都 `new MessageEvent(e.type, e)` 转发给
//   `useAgent` ⇒ 不补则第一帧就抛 `Property 'MessageEvent' doesn't exist`。
// - `crypto.randomUUID`：`react-native-get-random-values` 只补 `getRandomValues`；`useAgent` 的 RPC id、
//   chat transport 的请求 id 都直接调 `crypto.randomUUID()`。用 expo-crypto 的实现（SDK 57 矩阵内，
//   通知注册已在用），不再引第三方 polyfill。
import { randomUUID } from "expo-crypto";

interface MessageEventInitLike extends EventInit {
  readonly data?: unknown;
  readonly origin?: string;
  readonly lastEventId?: string;
}

export function installMessageEvent(target: typeof globalThis = globalThis): void {
  if (typeof target.MessageEvent === "function" || typeof target.Event !== "function") return;
  const BaseEvent = target.Event;
  class MessageEventShim extends BaseEvent {
    readonly data: unknown;
    readonly origin: string;
    readonly lastEventId: string;
    readonly source = null;
    readonly ports: readonly unknown[] = [];

    constructor(type: string, init?: MessageEventInitLike) {
      super(type, init);
      this.data = init?.data;
      this.origin = init?.origin ?? "";
      this.lastEventId = init?.lastEventId ?? "";
    }
  }
  Object.defineProperty(target, "MessageEvent", {
    value: MessageEventShim,
    configurable: true,
    writable: true,
  });
}

export function installRandomUUID(target: typeof globalThis = globalThis): void {
  const crypto = target.crypto as Partial<Crypto> | undefined;
  if (crypto === undefined || typeof crypto.randomUUID === "function") return;
  Object.defineProperty(crypto, "randomUUID", {
    value: randomUUID,
    configurable: true,
    writable: true,
  });
}
