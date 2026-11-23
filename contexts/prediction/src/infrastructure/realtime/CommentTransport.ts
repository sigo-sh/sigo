/**
 * CommentTransport — Polymarket **评论频道**（`topic:"comments"`）的 context 私有实时传输。
 *
 * stream key、订阅 envelope 与 frame decoder 归本 transport；per-key refcount、裸 PING、退避重连、重订和
 * generation guard 统一交给 `KeyedRtdsLifecycle`。Comments 与 Crypto 仍按 key 各自独占 socket，不做跨 topic
 * 或同 topic multiplex（ADR-0088 D6）。
 */
import type { Unsubscribe } from "@sigla/shared-kernel";

import type { CommentStreamRef } from "../../domain/value-objects/commentStream";
import { decodeCommentMessage, type CommentFrame } from "./commentFrame";
import { KeyedRtdsLifecycle } from "./KeyedRtdsLifecycle";
import type { PolymarketSocketFactory } from "./polymarketSocket";

/** 与 RTDS 行情同一个 host（`NEXT_PUBLIC_LIVE_DATA_WEBSOCKET_URL` 的默认值；findings/01 §7）。 */
export const POLYMARKET_LIVE_DATA_WS_URL = "wss://ws-live-data.polymarket.com";

const COMMENTS_TOPIC = "comments";

/** `type:"*"` = 该 topic 的全部事件（官网订阅帧原样如此）；我们在解码侧只吃两种。 */
const ALL_TYPES = "*";

/**
 * 我们的 stream 枚举 → 订阅 `filters` 里的 `parentEntityType`。
 * HTTP query 与 WS filters 是两条独立协议，值相同也不共用映射。
 */
const FILTER_PARENT_TYPE: Record<CommentStreamRef["kind"], string> = {
  event: "Event",
  series: "Series",
};

export type CommentFrameHandler = (frame: CommentFrame) => void;

export interface CommentTransportOptions {
  readonly createSocket: PolymarketSocketFactory;
  readonly url?: string;
  /** 首次重连延迟（ms），指数退避基数。默认 1000。 */
  readonly reconnectBaseMs?: number;
  /** 重连延迟上限（ms）。默认 30000。 */
  readonly reconnectMaxMs?: number;
  /** 心跳 PING 间隔（ms）。默认 **30000**（🔴 实测值：不发 ~85s 被静默关）。 */
  readonly heartbeatMs?: number;
}

/** 频道主键：挂载体 + id（`series:10684`）。两档不同名空间，不能只拿 id 当键。 */
function commentChannelKey(ref: CommentStreamRef): string {
  return `${ref.kind}:${ref.id}`;
}

function buildCommentSubscribeMessage(ref: CommentStreamRef): string {
  const filters = JSON.stringify({
    parentEntityID: Number(ref.id),
    parentEntityType: FILTER_PARENT_TYPE[ref.kind],
  });
  return JSON.stringify({
    action: "subscribe",
    subscriptions: [{ topic: COMMENTS_TOPIC, type: ALL_TYPES, filters }],
  });
}

function decodeCommentFrame(data: string): CommentFrame | null {
  // 连接建立后服务端先发空 ack；PONG 是心跳回执。两者都不是业务数据。
  if (data === "" || data === "PONG") return null;
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return null;
  }
  return decodeCommentMessage(payload);
}

export class CommentTransport {
  private readonly lifecycle: KeyedRtdsLifecycle<CommentStreamRef, CommentFrame>;

  constructor(options: CommentTransportOptions) {
    this.lifecycle = new KeyedRtdsLifecycle({
      createSocket: options.createSocket,
      url: options.url ?? POLYMARKET_LIVE_DATA_WS_URL,
      channelKey: commentChannelKey,
      buildSubscribeMessage: buildCommentSubscribeMessage,
      decodeMessage: decodeCommentFrame,
      reconnectBaseMs: options.reconnectBaseMs ?? 1_000,
      reconnectMaxMs: options.reconnectMaxMs ?? 30_000,
      heartbeatMs: options.heartbeatMs ?? 30_000,
    });
  }

  /**
   * 订一条评论流的增量帧；返回幂等退订。首个订阅者建连、末个离场关连。
   * updown 切窗仍挂同一 series parent，因此 key 不变、零连接 churn。
   */
  subscribe(ref: CommentStreamRef, handler: CommentFrameHandler): Unsubscribe {
    return this.lifecycle.subscribe(ref, handler);
  }

  /** 活跃流数（= 有订阅者的 parent 实体数）——供集成测断言 refcount。 */
  activeChannelCount(): number {
    return this.lifecycle.activeChannelCount();
  }
}
