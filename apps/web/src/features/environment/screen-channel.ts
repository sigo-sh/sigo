import { SCREEN_PROTOCOL_VERSION, type TerminalHostClientPort } from "@sigo/terminal-host/client";
import { TERMINAL_HOST_PROTOCOL } from "@sigo/terminal-host/contract";

import { workbenchProof, type EnvironmentClient } from "./environment-api.ts";
import { relaySessionKey } from "./remote-connection.ts";

// 远程 Host 通道的页面一侧（SIGO-189）：经中继打开的电脑、本机浏览器打开的回环工作台，终端画面同样来自 Rust Host
// （Companion 内嵌）。每台电脑一条通道（Worker 里一条隧道或一条回环流），这一页的终端订阅都挂在它上面；
// 对页面它就是一条终端 Host 端口，`subscribeTerminal` 与镜像照用。打不开（旧 Companion、Host 加载不了）时
// 窗格显示 Host 不可用。

/** 打不开后多久内不再重试（同一页的其他窗格共用失败结果）。 */
const RETRY_AFTER_MS = 30_000;
const OPEN_TIMEOUT_MS = 10_000;

interface ChannelEntry {
  port: Promise<TerminalHostClientPort | undefined>;
  /** 打开失败的时刻：之后一段时间内直接给 undefined。 */
  failedAt?: number;
  /** 已打开过：通道断了就从缓存里摘掉，下次重开。 */
  live?: boolean;
}

export class ScreenProtocolMismatch extends Error {
  constructor() {
    super("终端 Host 协议版本不匹配。请刷新工作台或更新 Companion。");
  }
}

const channels = new WeakMap<EnvironmentClient, ChannelEntry>();

/** 用户重试时可以重新打开此前失败的通道。其他窗格仍在使用的连接继续共享。 */
export async function retryScreenPort(client: EnvironmentClient) {
  const entry = channels.get(client);
  if (!entry || entry.live) return;
  // 窗口与端口的超时可能紧邻。重试必须等到上一轮成功或失败，才决定复用或重建。
  await entry.port;
  if (entry.failedAt !== undefined && channels.get(client) === entry) channels.delete(client);
}

/** 这台电脑的远程 Host 端口；已有活的通道就复用。 */
export function remoteScreenPort(
  client: EnvironmentClient,
): Promise<TerminalHostClientPort | undefined> {
  const existing = channels.get(client);
  if (
    existing &&
    (existing.failedAt === undefined || Date.now() - existing.failedAt < RETRY_AFTER_MS)
  )
    return existing.port;
  const entry: ChannelEntry = { port: Promise.resolve(undefined) };
  entry.port = open(client, () => {
    if (entry.live && channels.get(client) === entry) channels.delete(client);
  }).then(
    (port) => {
      if (port) entry.live = true;
      else entry.failedAt = Date.now();
      return port;
    },
    (error: unknown) => {
      if (error instanceof ScreenProtocolMismatch) {
        channels.delete(client);
        throw error;
      }
      entry.failedAt = Date.now();
      return undefined;
    },
  );
  channels.set(client, entry);
  return entry.port;
}

async function transportOf(client: EnvironmentClient) {
  const { target, connection } = client;
  if (target.via === "local" || !connection) return { via: "local" as const };
  const [pin, credential] = await Promise.all([connection.pin(), connection.credential()]);
  return {
    via: "relay" as const,
    service: target.service.href,
    environmentId: target.environmentId,
    pin,
    credential,
    session: sessionStorage.getItem(relaySessionKey(target)),
  };
}

async function open(
  client: EnvironmentClient,
  closed: () => void,
): Promise<TerminalHostClientPort | undefined> {
  const channel = crypto.randomUUID();
  const proof = await workbenchProof(client, "observe");
  const transport = await transportOf(client);
  const worker = new Worker(new URL("./screen-channel.worker.ts", import.meta.url), {
    type: "module",
    name: "Sigo 远程终端",
  });
  const listeners = new Set<(event: Event) => void>();
  /** 这条通道上还开着的订阅：通道断了替它们报 `end: lost`，窗格按断线处理。 */
  const subscriptions = new Set<string>();
  let ended = false;

  function end() {
    if (ended) return;
    ended = true;
    closed();
    worker.terminate();
    for (const id of subscriptions) {
      const event = new MessageEvent("message", { data: { kind: "end", id, reason: "lost" } });
      for (const listener of listeners) listener(event);
    }
    subscriptions.clear();
  }

  const port: TerminalHostClientPort = {
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    start: () => undefined,
    postMessage(message) {
      if (ended) return;
      if (typeof message === "object" && message && "kind" in message && "id" in message) {
        if (message.kind === "subscribe" && typeof message.id === "string")
          subscriptions.add(message.id);
        if (message.kind === "unsubscribe" && typeof message.id === "string")
          subscriptions.delete(message.id);
      }
      worker.postMessage(message, []);
    },
  };

  return new Promise((resolve, reject) => {
    let opened = false;
    const timer = setTimeout(() => {
      if (opened) return;
      end();
      resolve(undefined);
    }, OPEN_TIMEOUT_MS);
    worker.addEventListener("error", () => {
      clearTimeout(timer);
      end();
      if (!opened) resolve(undefined);
    });
    worker.addEventListener("message", (event: MessageEvent) => {
      const { data } = event;
      if (typeof data === "object" && data && "sigo" in data) {
        if (data.sigo === "screen-opened") {
          opened = true;
          clearTimeout(timer);
          if (client.target.via === "relay" && "session" in data) {
            const key = relaySessionKey(client.target);
            if (data.session === null) sessionStorage.removeItem(key);
            else if (typeof data.session === "string") sessionStorage.setItem(key, data.session);
          }
          resolve(port);
        } else {
          clearTimeout(timer);
          if (data.sigo === "screen-closed" && "reason" in data)
            console.warn(`远程终端通道断开：${String(data.reason)}`);
          end();
          if (!opened) {
            if (data.sigo === "screen-failed" && "status" in data && data.status === 426)
              reject(new ScreenProtocolMismatch());
            else resolve(undefined);
          }
        }
        return;
      }
      if (
        typeof data === "object" &&
        data &&
        "kind" in data &&
        data.kind === "end" &&
        "id" in data &&
        typeof data.id === "string"
      )
        subscriptions.delete(data.id);
      for (const listener of listeners) listener(event);
    });
    worker.postMessage(
      {
        sigo: "screen-open",
        channel,
        body: JSON.stringify({
          ...proof,
          channel,
          protocol: TERMINAL_HOST_PROTOCOL,
          ...(transport.via === "relay" && { version: SCREEN_PROTOCOL_VERSION }),
        }),
        transport,
      },
      [],
    );
  });
}
