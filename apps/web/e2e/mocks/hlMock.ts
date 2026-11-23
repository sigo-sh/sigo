import type { Page, WebSocketRoute } from "@playwright/test";

import { channelCadence } from "@sigla/shared-kernel";

import {
  createViolations,
  resolveInfo,
  resolveWs,
  type InfoRequest,
  type Violations,
} from "./fixtureRegistry";
import { type WsFrame } from "./recordings";
import { createWsFixtureBus } from "./wsFixtureBus";

/**
 * HL 网络边界 mock（确定性层核心）——ADR-0050。
 *
 * 在网络边界拦 HL 三口，app 跑真实代码（含 @nktkas 解码 + HyperliquidTransport fan-out）：
 *   - POST **\/info      读投影 → 经 `fixtureRegistry` resolution 回放录制/合成/安全空
 *   - POST **\/exchange  写 ack  → 回 canned ok（本地真签 EIP-712，ack 由 mock 给，不打真 HL）
 *   - wss  **\/ws        实时帧 → 响应 subscribe 握手（ack 回显原样 subscription）+ 回放帧
 *
 * 「缺 required 录制 / 未登记 type」不再静默兜底：resolution 记违规 → `installHlMock` 返回的
 * handle 由 fixture teardown 断言引爆（见 fixtures/test.ts）。策略全在 `fixtureRegistry.ts`。
 */
export interface HlMockOverrides {
  /** 按 /info `type` 覆盖返回体。 */
  readonly info?: Readonly<Record<string, unknown>>;
  /** 按 WS `channel` 覆盖回放帧（`{ channel, data }`）。 */
  readonly ws?: Readonly<Record<string, WsFrame>>;
  /** 建连后立即关闭 HL WS，用于验证 `/info` 降级读路径。 */
  readonly abortWs?: boolean;
  /** 这些订阅照常 ack 但永不推帧（「该 channel 首帧未到」，其余 channel 照常），区别于整条断开的 `abortWs`。 */
  readonly muteWs?: ReadonlyArray<string>;
  /** 覆盖 /exchange 响应（收 action，回完整响应体）；Promise 用于确定性注入 pending 窗口。 */
  readonly exchange?: (action: ExchangeAction) => unknown | Promise<unknown>;
  /** 在签名请求到达网络边界后注入 transport failure；回 true 时不再生成协议 ack。 */
  readonly abortExchange?: (action: ExchangeAction) => boolean | Promise<boolean>;
}

interface ExchangeAction {
  type?: string;
  orders?: unknown[];
  abstraction?: string;
  user?: string;
  operation?: string;
  token?: number;
  amount?: string | null;
}

/** installHlMock 返回的 handle：暴露违规清单供 fixture teardown 断言。 */
export interface HlMockHandle {
  readonly violations: Violations;
  /** 向已经订阅指定 channel 的页面连接推送一帧，供“首帧 + 更新”场景使用。 */
  emitWs(type: string, frame: WsFrame): void;
  /** 当前指定 channel 的订阅数；用例据此避免在订阅建立前丢首帧。 */
  wsSubscriberCount(type: string): number;
  /** 有 required 缺失/未登记 type 被触及则抛（fixture teardown 调用）。 */
  assertNoMissing(): void;
}

/**
 * vault 发现列表 —— **另一个 host**（`stats-data.hyperliquid.xyz`），不在 `/info` 那三口里。
 * 🔴 曾经在逃：`navigation` spec 一路走到 Vaults 页时打的是**真实线上**，2026-07-21 密闭网
 * 上线后当场点名。夹具给两条足以驱动列表装配（1870 条真数据没有搬进仓的理由）。
 */
const HL_VAULTS_STATS = /stats-data\.hyperliquid\.xyz\/(Mainnet|Testnet)\/vaults/;

const HL_INFO = /hyperliquid(-testnet)?\.xyz\/info$/;
const HL_EXCHANGE = /hyperliquid(-testnet)?\.xyz\/exchange$/;
const HL_WS = /hyperliquid(-testnet)?\.xyz\/ws$/;

interface Subscription {
  type?: string;
  coin?: string;
  user?: string;
  dex?: string;
}

/**
 * 周期 channel 的快照重推（ADR-0324 决定 1）：真 HL 对 `clearinghouseState` / `spotState` / `allMids` /
 * `activeAssetCtx` 等按固定周期推全量快照，transport 据 `channelCadence` 判超时——mock 若只推首帧，
 * 页面开着 5～12s 后这些 channel 一律判 `stale`，渲染层随之换成弱化 / 提示形态，用例测到的就不是
 * 「实时在线」那一态了。故按协议节奏重推该订阅**最近一帧**（首帧或用例 `emitWs` 推过的最新帧）。
 * 事件 channel（`l2Book` / `trades` / `user*`）照旧只推首帧与用例显式推的帧。
 */
function createPeriodicReplay() {
  interface Entry {
    readonly subscription: Subscription;
    frame: WsFrame;
    readonly timer: ReturnType<typeof setInterval>;
  }
  const bySocket = new Map<WebSocketRoute, Map<string, Entry>>();

  const keyOf = (subscription: Subscription | undefined) => JSON.stringify(subscription ?? {});
  const stop = (entry: Entry) => clearInterval(entry.timer);

  /** 用例推的帧只续给同 coin / user 的订阅（per-coin channel 的帧带 `data.coin`）。 */
  const matches = (subscription: Subscription, frame: WsFrame) => {
    const data = (frame.data ?? {}) as { coin?: unknown; user?: unknown };
    if (subscription.coin !== undefined && typeof data.coin === "string") {
      if (data.coin !== subscription.coin) return false;
    }
    if (subscription.user !== undefined && typeof data.user === "string") {
      if (data.user.toLowerCase() !== subscription.user.toLowerCase()) return false;
    }
    return true;
  };

  return {
    subscribe(socket: WebSocketRoute, subscription: Subscription, frame: WsFrame) {
      const cadence = channelCadence(subscription.type ?? "");
      if (cadence.kind !== "periodic") return;
      const entries = bySocket.get(socket) ?? new Map<string, Entry>();
      bySocket.set(socket, entries);
      const key = keyOf(subscription);
      const previous = entries.get(key);
      if (previous) stop(previous);
      const timer = setInterval(() => {
        const entry = entries.get(key);
        if (!entry) return;
        try {
          socket.send(JSON.stringify(entry.frame));
        } catch {
          stop(entry);
          entries.delete(key);
        }
      }, cadence.cadenceMs);
      // 不让重推计时器拖住 Playwright worker 退出。
      timer.unref?.();
      entries.set(key, { subscription, frame, timer });
    },
    unsubscribe(socket: WebSocketRoute, subscription: Subscription | undefined) {
      const entries = bySocket.get(socket);
      const key = keyOf(subscription);
      const entry = entries?.get(key);
      if (!entry) return;
      stop(entry);
      entries?.delete(key);
    },
    update(type: string, frame: WsFrame) {
      for (const entries of bySocket.values()) {
        for (const entry of entries.values()) {
          if (entry.subscription.type === type && matches(entry.subscription, frame)) {
            entry.frame = frame;
          }
        }
      }
    },
    dropSocket(socket: WebSocketRoute) {
      for (const entry of bySocket.get(socket)?.values() ?? []) stop(entry);
      bySocket.delete(socket);
    },
  };
}

/** 默认 /exchange 响应：按 action.type 回对齐 HL 的 shape。 */
function defaultExchange(action: ExchangeAction): unknown {
  if (action.type === "order") {
    const n = Array.isArray(action.orders) ? action.orders.length : 1;
    const statuses = Array.from({ length: n }, (_, i) => ({ resting: { oid: 10_000 + i } }));
    return { status: "ok", response: { type: "order", data: { statuses } } };
  }
  if (action.type === "cancel" || action.type === "cancelByCloid") {
    return {
      status: "ok",
      response: { type: "cancel", data: { statuses: ["success"] } },
    };
  }
  if (action.type === "twapOrder") {
    // TWAP 无 cloid：成功回执只有权威 twapId（对齐 HL `twapOrder` 响应 shape）。
    return {
      status: "ok",
      response: { type: "twapOrder", data: { status: { running: { twapId: 7777 } } } },
    };
  }
  if (action.type === "trailingStop") {
    // trailing stop 无 cloid：成功回执只有服务端 oid（`.scratch/hl-trailing-stop/FINDINGS.md` §2 实测原文）。
    return { status: "ok", response: { type: "trailingStop", data: { oid: 59_388_299_645 } } };
  }
  if (action.type === "twapCancel") {
    return { status: "ok", response: { type: "twapCancel", data: { status: "success" } } };
  }
  // approveAgent / approveBuilderFee / updateLeverage / updateIsolatedMargin …
  return { status: "ok", response: { type: "default" } };
}

export async function installHlMock(
  page: Page,
  overrides: HlMockOverrides = {},
): Promise<HlMockHandle> {
  const violations = createViolations();
  const wsFixtureBus = createWsFixtureBus();
  const periodicReplay = createPeriodicReplay();

  // ── HTTP /info ──
  await page.route(HL_INFO, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as InfoRequest;
    const payload = await resolveInfo(body, overrides.info, violations);
    // null 也是合法 JSON；显式设置类型，避免 Playwright 的空值响应缺头而被 SDK 拒收。
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(payload) });
  });

  // ── vault 发现列表（stats-data host，形状照实测：`{apr, pnls, summary}[]`）──
  await page.route(HL_VAULTS_STATS, async (route) => {
    await route.fulfill({
      json: [
        {
          apr: 0.42,
          pnls: [
            ["day", ["0.0", "1.5"]],
            ["week", ["0.0", "3.2"]],
            ["allTime", ["0.0", "12.7"]],
          ],
          summary: {
            name: "E2E Vault",
            vaultAddress: "0x0047bad0f63ab1ca9621b9c7db59e9b2a4fad96d",
            leader: "0xa0e654565c2b72dd402370359aff35e193d9eef2",
            tvl: "270.729414",
            isClosed: false,
            relationship: { type: "normal" },
            createTimeMillis: 1736326711359,
          },
        },
      ],
    });
  });

  // ── HTTP /exchange（写 ack，不打真 HL；本地签名照常发生）──
  await page.route(HL_EXCHANGE, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as {
      action?: ExchangeAction;
    };
    const action = body.action ?? {};
    if (await overrides.abortExchange?.(action)) {
      await route.abort("failed");
      return;
    }
    const payload = overrides.exchange ? await overrides.exchange(action) : defaultExchange(action);
    await route.fulfill({ json: payload as object });
  });

  // ── WS ──
  await page.routeWebSocket(HL_WS, async (socket) => {
    if (overrides.abortWs === true) {
      await socket.close({ code: 1011, reason: "E2E blocked HL WS" });
      return;
    }
    socket.onClose(() => periodicReplay.dropSocket(socket));
    socket.onMessage((message) => {
      let msg: {
        method?: string;
        subscription?: Subscription;
        id?: number;
      };
      try {
        msg = JSON.parse(String(message)) as typeof msg;
      } catch {
        return;
      }

      if (msg.method === "subscribe" || msg.method === "unsubscribe") {
        // ack：必须回显客户端**原样** subscription（_findByEcho 靠 isSubset 匹配）
        socket.send(
          JSON.stringify({
            channel: "subscriptionResponse",
            data: { method: msg.method, subscription: msg.subscription },
          }),
        );
        const type = msg.subscription?.type ?? "";
        if (msg.method === "unsubscribe") {
          wsFixtureBus.unsubscribe(socket, type);
          periodicReplay.unsubscribe(socket, msg.subscription);
          return;
        }

        wsFixtureBus.subscribe(socket, type);
        if (overrides.muteWs?.includes(type)) return;
        const frame = resolveWs(msg.subscription, overrides.ws, violations);
        if (frame) {
          socket.send(JSON.stringify(frame));
          periodicReplay.subscribe(socket, msg.subscription ?? {}, frame);
        }
        return;
      }

      if (msg.method === "post") {
        socket.send(
          JSON.stringify({
            channel: "post",
            data: { id: msg.id, response: { type: "info", payload: { type: "", data: {} } } },
          }),
        );
        return;
      }

      if (msg.method === "ping") {
        socket.send(JSON.stringify({ channel: "pong" }));
      }
    });
  });

  return {
    violations,
    emitWs(type, frame) {
      wsFixtureBus.emit(type, frame);
      periodicReplay.update(type, frame);
    },
    wsSubscriberCount(type) {
      return wsFixtureBus.subscriberCount(type);
    },
    assertNoMissing() {
      if (violations.list.length === 0) return;
      throw new Error(
        `HL mock 缺 required 夹具（${violations.list.length} 处）——测试无声测空的隐患已拦截：\n` +
          violations.list.map((v) => `  · ${v}`).join("\n"),
      );
    },
  };
}
