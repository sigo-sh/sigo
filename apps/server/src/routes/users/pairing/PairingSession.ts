import { DurableObject } from "cloudflare:workers";

import { runAlarm } from "@sigla/durable-work";
import {
  applyPairingEvent,
  hashUserSecret,
  isPairingTerminal,
  openPairing,
  pairingWebView,
  type PairingAgent,
  type PairingDevice,
  type PairingEvent,
  type PairingResult,
  type PairingState,
} from "@sigla/users/server";

import type { Env } from "../../../bindings";
import { closeReplyCode, PAIRING_WS_PROTOCOL, socketCredential } from "../socketProtocol";
import type { PairingRegistration, PairingSessionRpc } from "./pairingRpc";

const STATE_KEY = "state";
/** alarm 的兜底间隔：过期推进抛错时一分钟后重来（ADR-0330 §2「先排后干」）。 */
const PAIRING_ALARM_FALLBACK_MS = 60_000;
/** 终态之后留一会儿给 Web 读到结局，再整份删掉（配对数据不长期保留）。 */
const TERMINAL_RETENTION_MS = 60_000;

/**
 * 扫码配对 Durable Object（ADR-0207 §3）：一个 `pairingId` 一个实例，串行持有状态机，
 * Web 用可休眠 WebSocket 等结果（状态每变一次推一帧），手机走 HTTP。D1 只在兑换时写。
 *
 * 时间：RPC 由路由传入请求时钟（可测）；到期闹钟用系统时钟。
 */
export class PairingSession extends DurableObject<Env> implements PairingSessionRpc {
  /**
   * 登记（ADR-0207 修订 2026-11-06）：编号由电脑本机出、可能被客户端重试，故读-判-写同在一次
   * `transactionSync` 里——并发的两次登记只有一次开出配对。重放不重置到期、不改设备信息。
   * 终态保留期过后状态整份删除，同编号同密钥再登记会重新开出（只有持密钥的电脑做得到，不构成抢注）。
   */
  async register(input: {
    readonly pairingId: string;
    readonly webSecretHash: string;
    readonly device: PairingDevice;
    readonly agent: PairingAgent;
    readonly now: number;
  }): Promise<PairingRegistration> {
    const registration = this.ctx.storage.transactionSync((): PairingRegistration => {
      const existing = this.load();
      if (existing) {
        const replay =
          existing.status === "created" &&
          existing.webSecretHash === input.webSecretHash &&
          input.now < existing.expiresAt;
        return replay ? { outcome: "replayed", state: existing } : { outcome: "conflict" };
      }
      const state = openPairing(input);
      this.ctx.storage.kv.put(STATE_KEY, state);
      return { outcome: "opened", state };
    });
    if (registration.outcome === "opened")
      await this.ctx.storage.setAlarm(registration.state.expiresAt);
    return registration;
  }

  /**
   * 推进一步；状态变了就落盘并通知 Web。未知 `pairingId` 返回 null。
   *
   * 读-改-写必须落在同一次 `transactionSync` 里（SIGLA-1965）。async `storage.get` 完成后、
   * `put` 之前事件循环会交出去，input gate 并不占住这一拍：workerd 上两个并发 redeem 都读到
   * `signed`，于是各写一次并都返回 ok，同一配对签发两条会话。同步 KV 不 yield，下一次 apply
   * 读到的已是新状态。
   */
  async apply(event: PairingEvent, now: number): Promise<PairingResult | null> {
    const outcome = this.ctx.storage.transactionSync(
      (): { readonly result: PairingResult; readonly changed: boolean } | null => {
        const state = this.ctx.storage.kv.get<PairingState>(STATE_KEY);
        if (!state) return null;
        const result = applyPairingEvent(state, event, now);
        const changed = result.state !== state;
        if (changed) this.ctx.storage.kv.put(STATE_KEY, result.state);
        return { result, changed };
      },
    );
    if (!outcome) return null;
    if (outcome.changed) await this.notify(outcome.result.state);
    return outcome.result;
  }

  async view(now: number): Promise<PairingState | null> {
    const state = this.load();
    if (!state) return null;
    const result = applyPairingEvent(state, { type: "expire" }, now);
    if (result.state !== state) await this.commit(result.state);
    return result.state;
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return Response.json({ error: "UPGRADE_REQUIRED" }, { status: 426 });
    const state = this.load();
    const secret = socketCredential(request.headers, PAIRING_WS_PROTOCOL);
    if (!state || !secret || (await hashUserSecret(secret)) !== state.webSecretHash)
      return Response.json({ error: "PAIRING_FORBIDDEN" }, { status: 403 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].send(JSON.stringify(pairingWebView(state)));
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "Sec-WebSocket-Protocol": PAIRING_WS_PROTOCOL },
    });
  }

  override webSocketMessage(): void {
    // 只下行：Web 端的动作走 HTTP（取消 / 兑换要带密钥，而且要有响应码）。
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    ws.close(closeReplyCode(code), "closed");
  }

  override async alarm(): Promise<void> {
    await runAlarm(this.ctx.storage, {
      fallbackMs: PAIRING_ALARM_FALLBACK_MS,
      tasks: [{ name: "pairing_expire", run: () => this.expire() }],
    });
  }

  /** 过期推进；回下次要醒的时刻（终态清空存储、无下一拍）。 */
  private async expire(): Promise<number | null> {
    const state = this.load();
    if (!state) return null;
    if (isPairingTerminal(state)) {
      await this.ctx.storage.deleteAll();
      return null;
    }
    const result = applyPairingEvent(state, { type: "expire" }, Date.now());
    if (result.state === state) return state.expiresAt;
    await this.commit(result.state);
    return null;
  }

  private load(): PairingState | undefined {
    // 与 apply 的同步写走同一套 KV，避免 async storage 缓存看不到刚写入的状态。
    return this.ctx.storage.kv.get<PairingState>(STATE_KEY);
  }

  private async commit(state: PairingState): Promise<void> {
    this.ctx.storage.kv.put(STATE_KEY, state);
    await this.notify(state);
  }

  private async notify(state: PairingState): Promise<void> {
    const frame = JSON.stringify(pairingWebView(state));
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(frame);
        if (isPairingTerminal(state)) socket.close(1000, state.status);
      } catch {
        // 已断开的连接不影响状态推进。
      }
    }
    if (isPairingTerminal(state))
      await this.ctx.storage.setAlarm(Date.now() + TERMINAL_RETENTION_MS);
  }
}
