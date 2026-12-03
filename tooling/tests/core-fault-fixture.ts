import { once } from "node:events";
import { mkdirSync, rmSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { dirname } from "node:path";

// SIGO-255 共享隔离故障夹具（SIGO-256 建立，供 Stage 2~6 复用）：
// 在真实隔离 `hc` socket 或协议夹具 socket 前置一条透明 Unix Socket 故障代理：
// - 自动跟踪每条连接的 plain / framed 模式切换（`hello` 协商 `framed: true` 后切换 9 字节帧头）。
// - 终端数据通道（`channel >= 1`）零延迟直通，保证真实终端画面和探针输入不受影响。
// - 控制通道（`channel === 0` 或 plain JSON-RPC）按方法名注入可控故障：扣住回复（验证单 RPC 超时与迟到丢弃）、
//   延迟回复、丢弃回执（预留给 SIGO-260）、主动断链（预留给 SIGO-257）。

const HEADER_BYTES = 9;
const DATA_KIND = 0;
const CLOSE_KIND = 2;

function encodeProxyFrame(channel: number, kind: number, payload: Buffer): Buffer {
  const frame = Buffer.allocUnsafe(HEADER_BYTES + payload.length);
  frame.writeUInt32LE(channel, 0);
  frame.writeUInt8(kind, 4);
  frame.writeUInt32LE(payload.length, 5);
  payload.copy(frame, HEADER_BYTES);
  return frame;
}

interface HoldRule {
  kind: "hold";
  notifyHeld: () => void;
  setRelease: (fn: () => void) => void;
}

interface DelayRule {
  kind: "delay";
  delayMs: number;
  notifyStarted: () => void;
  notifyDelivered: () => void;
}

interface DropRule {
  kind: "drop";
  notifyDropped: () => void;
}

type ReplyRule = HoldRule | DelayRule | DropRule;

export interface CoreFaultProxyStats {
  connections: number;
  framedConnections: number;
  activeConnections: number;
  activeControlConnections: number;
  activeEventChannels: number;
  methodCounts: Record<string, number>;
}

export interface CoreFaultProxy {
  readonly socketPath: string;
  /** 扣住下一次指定 RPC 方法的回复，直到调用 `release()` 才作为迟到回复放行。 */
  holdNextReply(method: string): {
    readonly held: Promise<void>;
    release(): void;
  };
  /** 持续扣住指定 RPC 方法的所有回复，直到调用 `release()` 统一作为迟到回复放行并恢复正常。 */
  holdMethod(method: string): {
    readonly firstHeld: Promise<void>;
    heldCount(): number;
    release(): void;
  };
  /** 延迟下一次指定 RPC 方法的回复 `delayMs` 毫秒后放行。 */
  delayNextReply(
    method: string,
    delayMs: number,
  ): {
    readonly started: Promise<void>;
    readonly delivered: Promise<void>;
  };
  /** 丢弃下一次指定 RPC 方法的回复（用于写操作回执丢失场景）。 */
  dropNextReply(method: string): Promise<void>;
  /** 冻结/解冻全部控制通道回复（含 hello 握手），用于模拟无响应冻结故障。 */
  setFreezeControl(frozen: boolean): void;
  /** 覆盖 hello 握手回复里的 `core.id`（用于验证重连身份变化检测）。 */
  overrideCoreId(coreId: string | undefined): void;
  /** 主动关闭当前所有经代理的连接（用于验证断链重连）。 */
  closeAllConnections(): void;
  /** 仅关闭当前所有 framed 事件订阅通道（发 CLOSE 帧），保留 channel 0 控制 RPC 与终端通道。 */
  closeEventStreams(): number;
  /** 仅关闭指定终端地址的 terminal.attach 通道连接（不影响其他窗格与共享控制/事件会话）。 */
  closeTerminalStreams(address: string): number;
  /** 向当前活跃的事件订阅通道注入一条 `missed` 快照通知（用于测试 missed 重同步与并发补读竞态）。 */
  injectMissedSnapshot(params: { seq: number; terminals: unknown[] }): number;
  /** 向当前活跃的事件订阅通道注入一条 `event` 增量通知。 */
  injectEventNotification(params: {
    seq: number;
    type: string;
    terminal: string;
    data?: unknown;
  }): number;
  stats(): CoreFaultProxyStats;
  stop(): Promise<void>;
}

function parseJsonSafe(buffer: Buffer): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(buffer.toString());
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export async function startCoreFaultProxy(
  upstreamSocketPath: string,
  proxySocketPath: string,
): Promise<CoreFaultProxy> {
  mkdirSync(dirname(proxySocketPath), { recursive: true, mode: 0o700 });
  rmSync(proxySocketPath, { force: true });

  const rules = new Map<string, ReplyRule[]>();
  const continuousHolds = new Map<
    string,
    {
      notifyFirstHeld: () => void;
      notified: boolean;
      releases: (() => void)[];
    }
  >();
  const sockets = new Set<Socket>();
  const activeEventChannels = new Set<{
    client: Socket;
    upstream: Socket;
    channel: number;
  }>();
  const activeTerminalStreams = new Set<{
    address: string;
    client: Socket;
    upstream: Socket;
  }>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const methodCounts: Record<string, number> = {};
  let connections = 0;
  let framedConnections = 0;
  let freezeControl = false;
  let overriddenCoreId: string | undefined;

  function enqueueRule(method: string, rule: ReplyRule) {
    const list = rules.get(method) ?? [];
    list.push(rule);
    rules.set(method, list);
  }

  function dequeueRule(method: string): ReplyRule | undefined {
    const list = rules.get(method);
    if (!list || list.length === 0) return undefined;
    const rule = list.shift();
    if (list.length === 0) rules.delete(method);
    return rule;
  }

  const server = createServer((client) => {
    connections += 1;
    const upstream = createConnection({ path: upstreamSocketPath });
    sockets.add(client);
    sockets.add(upstream);

    let clientFramed = false;
    let upstreamFramed = false;
    let clientBuf: Buffer = Buffer.alloc(0);
    let upstreamBuf: Buffer = Buffer.alloc(0);
    const pendingMethods = new Map<number, string>();
    const pendingToUpstream: Buffer[] = [];
    let upstreamReady = false;

    const cleanup = () => {
      sockets.delete(client);
      sockets.delete(upstream);
      for (const entry of activeEventChannels) {
        if (entry.client === client || entry.upstream === upstream) {
          activeEventChannels.delete(entry);
        }
      }
      for (const entry of activeTerminalStreams) {
        if (entry.client === client || entry.upstream === upstream) {
          activeTerminalStreams.delete(entry);
        }
      }
      if (!client.destroyed) client.destroy();
      if (!upstream.destroyed) upstream.destroy();
    };

    client.on("error", cleanup);
    upstream.on("error", cleanup);
    client.once("close", cleanup);
    upstream.once("close", cleanup);

    const sendToUpstream = (chunk: Buffer) => {
      if (upstream.destroyed) return;
      if (!upstreamReady) {
        pendingToUpstream.push(chunk);
        return;
      }
      upstream.write(chunk);
    };

    const sendToClient = (chunk: Buffer) => {
      if (!client.destroyed) client.write(chunk);
    };

    upstream.once("connect", () => {
      upstreamReady = true;
      for (const buffered of pendingToUpstream.splice(0)) {
        if (!upstream.destroyed) upstream.write(buffered);
      }
    });

    const recordRequest = (payload: Buffer) => {
      const msg = parseJsonSafe(payload);
      if (!msg || typeof msg["method"] !== "string") return;
      const method = msg["method"];
      methodCounts[method] = (methodCounts[method] ?? 0) + 1;
      if (typeof msg["id"] === "number") {
        pendingMethods.set(msg["id"], method);
      }
      if (
        method === "terminal.attach" &&
        typeof msg["params"] === "object" &&
        msg["params"] !== null &&
        typeof (msg["params"] as Record<string, unknown>)["terminal"] === "string"
      ) {
        activeTerminalStreams.add({
          address: (msg["params"] as Record<string, unknown>)["terminal"] as string,
          client,
          upstream,
        });
      }
    };

    const forwardControlReply = (raw: Buffer, payload: Buffer) => {
      if (freezeControl) return;
      const msg = parseJsonSafe(payload);
      const id = typeof msg?.["id"] === "number" ? msg["id"] : undefined;
      const method = id !== undefined ? pendingMethods.get(id) : undefined;
      if (id !== undefined && method !== undefined) {
        pendingMethods.delete(id);
      }

      // hello 握手回复若协商为 framed: true，则在发给客户端前先切换双侧解析状态，
      // 确保客户端收到回复后立即发出的第一帧就能按 framed 解析。
      if (method === "hello") {
        const result = msg?.["result"];
        const negotiatedFramed =
          typeof result === "object" &&
          result !== null &&
          "framed" in result &&
          (result as Record<string, unknown>)["framed"] === true;
        if (negotiatedFramed) {
          clientFramed = true;
          upstreamFramed = true;
          framedConnections += 1;
        }
        if (
          overriddenCoreId &&
          msg &&
          typeof result === "object" &&
          result !== null &&
          "core" in result &&
          typeof (result as Record<string, unknown>)["core"] === "object" &&
          (result as Record<string, unknown>)["core"] !== null
        ) {
          const rewritten = {
            ...msg,
            result: {
              ...(result as Record<string, unknown>),
              core: {
                ...((result as Record<string, unknown>)["core"] as Record<string, unknown>),
                id: overriddenCoreId,
              },
            },
          };
          sendToClient(Buffer.from(JSON.stringify(rewritten) + "\n"));
          return;
        }
        sendToClient(raw);
        return;
      }

      if (method === "events.subscribe" && clientFramed) {
        const result = msg?.["result"];
        const eventChannel =
          typeof result === "object" &&
          result !== null &&
          "channel" in result &&
          typeof (result as Record<string, unknown>)["channel"] === "number"
            ? ((result as Record<string, unknown>)["channel"] as number)
            : undefined;
        if (eventChannel !== undefined && eventChannel >= 1) {
          activeEventChannels.add({ client, upstream, channel: eventChannel });
        }
      }

      const continuous = method ? continuousHolds.get(method) : undefined;
      if (continuous) {
        let released = false;
        continuous.releases.push(() => {
          if (released) return;
          released = true;
          sendToClient(raw);
        });
        if (!continuous.notified) {
          continuous.notified = true;
          continuous.notifyFirstHeld();
        }
        return;
      }

      const rule = method ? dequeueRule(method) : undefined;
      if (!rule) {
        sendToClient(raw);
        return;
      }

      if (rule.kind === "drop") {
        rule.notifyDropped();
        return;
      }

      if (rule.kind === "hold") {
        let released = false;
        rule.setRelease(() => {
          if (released) return;
          released = true;
          sendToClient(raw);
        });
        rule.notifyHeld();
        return;
      }

      rule.notifyStarted();
      const timer = setTimeout(() => {
        timers.delete(timer);
        sendToClient(raw);
        rule.notifyDelivered();
      }, rule.delayMs);
      timers.add(timer);
    };

    client.on("data", (chunk: Buffer) => {
      clientBuf = clientBuf.length > 0 ? Buffer.concat([clientBuf, chunk]) : chunk;
      while (clientBuf.length > 0) {
        if (clientFramed) {
          if (clientBuf.length < HEADER_BYTES) return;
          const channel = clientBuf.readUInt32LE(0);
          const kind = clientBuf.readUInt8(4);
          const length = clientBuf.readUInt32LE(5);
          if (clientBuf.length < HEADER_BYTES + length) return;
          const raw = clientBuf.subarray(0, HEADER_BYTES + length);
          const payload = clientBuf.subarray(HEADER_BYTES, HEADER_BYTES + length);
          clientBuf = clientBuf.subarray(HEADER_BYTES + length);
          if (channel === 0 && kind === DATA_KIND) {
            recordRequest(payload);
          } else if (kind === CLOSE_KIND) {
            for (const entry of activeEventChannels) {
              if (entry.client === client && entry.channel === channel) {
                activeEventChannels.delete(entry);
              }
            }
          }
          sendToUpstream(raw);
        } else {
          const newline = clientBuf.indexOf(10);
          if (newline < 0) return;
          const raw = clientBuf.subarray(0, newline + 1);
          const payload = clientBuf.subarray(0, newline);
          clientBuf = clientBuf.subarray(newline + 1);
          recordRequest(payload);
          sendToUpstream(raw);
        }
      }
    });

    upstream.on("data", (chunk: Buffer) => {
      upstreamBuf = upstreamBuf.length > 0 ? Buffer.concat([upstreamBuf, chunk]) : chunk;
      while (upstreamBuf.length > 0) {
        if (upstreamFramed) {
          if (upstreamBuf.length < HEADER_BYTES) return;
          const channel = upstreamBuf.readUInt32LE(0);
          const kind = upstreamBuf.readUInt8(4);
          const length = upstreamBuf.readUInt32LE(5);
          if (upstreamBuf.length < HEADER_BYTES + length) return;
          const raw = upstreamBuf.subarray(0, HEADER_BYTES + length);
          const payload = upstreamBuf.subarray(HEADER_BYTES, HEADER_BYTES + length);
          upstreamBuf = upstreamBuf.subarray(HEADER_BYTES + length);
          if (channel === 0 && kind === DATA_KIND) {
            forwardControlReply(raw, payload);
          } else {
            if (kind === CLOSE_KIND) {
              for (const entry of activeEventChannels) {
                if (entry.upstream === upstream && entry.channel === channel) {
                  activeEventChannels.delete(entry);
                }
              }
            }
            // 非 0 通道（终端输出/resize/close 与事件推送）零延迟直通。
            sendToClient(raw);
          }
        } else {
          const newline = upstreamBuf.indexOf(10);
          if (newline < 0) return;
          const raw = upstreamBuf.subarray(0, newline + 1);
          const payload = upstreamBuf.subarray(0, newline);
          upstreamBuf = upstreamBuf.subarray(newline + 1);
          forwardControlReply(raw, payload);
        }
      }
    });
  });

  server.listen(proxySocketPath);
  await once(server, "listening");

  return {
    socketPath: proxySocketPath,
    holdNextReply(method: string) {
      let notifyHeld = () => {};
      const held = new Promise<void>((resolve) => {
        notifyHeld = resolve;
      });
      let releaseFn: (() => void) | undefined;
      let releasedBeforeHold = false;
      enqueueRule(method, {
        kind: "hold",
        notifyHeld,
        setRelease(fn) {
          releaseFn = fn;
          if (releasedBeforeHold) fn();
        },
      });
      return {
        held,
        release() {
          if (releaseFn) releaseFn();
          else releasedBeforeHold = true;
        },
      };
    },
    holdMethod(method: string) {
      let notifyFirstHeld = () => {};
      const firstHeld = new Promise<void>((resolve) => {
        notifyFirstHeld = resolve;
      });
      const state = {
        notifyFirstHeld,
        notified: false,
        releases: [] as (() => void)[],
      };
      continuousHolds.set(method, state);
      return {
        firstHeld,
        heldCount() {
          return state.releases.length;
        },
        release() {
          if (continuousHolds.get(method) === state) continuousHolds.delete(method);
          for (const fn of state.releases.splice(0)) fn();
        },
      };
    },
    delayNextReply(method: string, delayMs: number) {
      let notifyStarted = () => {};
      let notifyDelivered = () => {};
      const started = new Promise<void>((resolve) => {
        notifyStarted = resolve;
      });
      const delivered = new Promise<void>((resolve) => {
        notifyDelivered = resolve;
      });
      enqueueRule(method, {
        kind: "delay",
        delayMs,
        notifyStarted,
        notifyDelivered,
      });
      return { started, delivered };
    },
    dropNextReply(method: string) {
      return new Promise<void>((resolve) => {
        enqueueRule(method, { kind: "drop", notifyDropped: resolve });
      });
    },
    setFreezeControl(frozen: boolean) {
      freezeControl = frozen;
    },
    overrideCoreId(coreId: string | undefined) {
      overriddenCoreId = coreId;
    },
    closeAllConnections() {
      activeEventChannels.clear();
      activeTerminalStreams.clear();
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    },
    closeTerminalStreams(address: string) {
      let closedCount = 0;
      for (const entry of activeTerminalStreams) {
        if (entry.address !== address) continue;
        activeTerminalStreams.delete(entry);
        if (!entry.client.destroyed) {
          entry.client.destroy();
          closedCount += 1;
        }
        if (!entry.upstream.destroyed) {
          entry.upstream.destroy();
        }
      }
      return closedCount;
    },
    closeEventStreams() {
      const entries = [...activeEventChannels];
      activeEventChannels.clear();
      let closedCount = 0;
      for (const entry of entries) {
        const frame = encodeProxyFrame(entry.channel, CLOSE_KIND, Buffer.alloc(0));
        if (!entry.client.destroyed) {
          entry.client.write(frame);
          closedCount += 1;
        }
        if (!entry.upstream.destroyed) {
          entry.upstream.write(frame);
        }
      }
      return closedCount;
    },
    injectMissedSnapshot(params) {
      // hc 的事件通道是按行的 JSON 字节流：注入的一条也以换行结尾。
      const payload = Buffer.from(
        `${JSON.stringify({ jsonrpc: "2.0", method: "missed", params })}\n`,
      );
      let count = 0;
      for (const entry of activeEventChannels) {
        if (entry.client.destroyed) continue;
        entry.client.write(encodeProxyFrame(entry.channel, DATA_KIND, payload));
        count += 1;
      }
      return count;
    },
    injectEventNotification(params) {
      // hc 的事件通道是按行的 JSON 字节流：注入的一条也以换行结尾。
      const payload = Buffer.from(
        `${JSON.stringify({ jsonrpc: "2.0", method: "event", params })}\n`,
      );
      let count = 0;
      for (const entry of activeEventChannels) {
        if (entry.client.destroyed) continue;
        entry.client.write(encodeProxyFrame(entry.channel, DATA_KIND, payload));
        count += 1;
      }
      return count;
    },
    stats() {
      const terminalClients = new Set<Socket>();
      for (const entry of activeTerminalStreams) {
        if (!entry.client.destroyed) terminalClients.add(entry.client);
      }
      const activeClients = new Set<Socket>();
      for (const socket of sockets) {
        if (!socket.destroyed) activeClients.add(socket);
      }
      // 每条客户端连接在 sockets 集合里对应 client + upstream 两端。
      const activeConnections = Math.floor(activeClients.size / 2);
      const activeControlConnections = Math.max(0, activeConnections - terminalClients.size);
      return {
        connections,
        framedConnections,
        activeConnections,
        activeControlConnections,
        activeEventChannels: activeEventChannels.size,
        methodCounts: { ...methodCounts },
      };
    },
    async stop() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      const closed = once(server, "close");
      server.close();
      await closed;
      rmSync(proxySocketPath, { force: true });
    },
  };
}
