/**
 * channel — WS 读 channel 的 decode seam（ADR-0008 amendment / ADR-0031 延伸）。
 *
 * 各 context 的 SubscriptionRepository 此前每个方法都手写同一套仪式：
 * `transport.shared(key, (emit, options) => client.X(args, emit, options), handler)`，handler 里
 * 「cast raw → 按 coin/addr 过滤 → map 成 DTO → cb」。~19 处逐字重复。
 *
 * 本原语把该仪式收成一个 seam：channel 由纯数据 `ChannelSpec`（key/open/decode）声明，
 * `bindChannels(transport, client)` 返回 `subscribe(spec, args, cb)` 绑定器。
 * decode 变成**纯函数** `(raw, args) => Out | undefined`（`undefined` = 丢弃/过滤），
 * 脱离 transport 可单测——这正是此前逃逸的 bug 面（cast/过滤/映射）。
 *
 * 消费方无关：l2Book/trades/assetCtx 把 Out 喂给 CoinFeed，账户 channel 喂给
 * React Query `setQueryData`，allMids 喂给 MidsFeed——本 seam 只管「raw→Out」。
 */
import type { SubscriptionClient } from "@nktkas/hyperliquid";

import type {
  HyperliquidTransport,
  RawHandler,
  RawSubscription,
  SubscriptionLossOptions,
  Unsubscribe,
} from "./HyperliquidTransport";

/**
 * 一个 WS 读 channel 的完整声明（纯数据 + 闭包）。
 * @typeParam Args - 订阅参数（coin 字符串 / user Address / 无参用 `void`）
 * @typeParam Out  - decode 产物；`undefined` = 该帧不属于本订阅（过滤掉）
 */
export interface ChannelSpec<Args, Out> {
  /** transport 复用键；须与 args 一一对应（如 `l2Book:${coin}`）。 */
  readonly key: (args: Args) => string;
  /**
   * 打开底层 SDK 订阅；`emit` 把 raw payload 交回 transport fan-out。
   * 🔴 `options` 原样作 SDK 订阅方法的第三参转出——SDK 丢弃已确认订阅只经它通知（SIGLA-1441）。
   */
  readonly open: (
    client: SubscriptionClient,
    args: Args,
    emit: RawHandler,
    options: SubscriptionLossOptions,
  ) => Promise<RawSubscription>;
  /** 纯解码：raw → Out；返回 `undefined` 表示丢弃此帧（coin/addr 不匹配等）。 */
  readonly decode: (raw: unknown, args: Args) => Out | undefined;
}

/** `bindChannels` 返回的绑定器：按 spec + args 订阅，decode 命中才回调。 */
export type ChannelSubscribe = <Args, Out>(
  spec: ChannelSpec<Args, Out>,
  args: Args,
  cb: (value: Out) => void,
  onError?: (error: unknown) => void,
) => Unsubscribe;

/**
 * 绑定 transport + client，返回复用于所有 channel 的订阅器。
 * repo 在构造时绑一次，各 `subscribeX` 方法内 `this.channel(spec, args, cb)` 即可。
 */
export function bindChannels(
  transport: HyperliquidTransport,
  client: SubscriptionClient,
): ChannelSubscribe {
  return (spec, args, cb, onError) =>
    transport.shared(
      spec.key(args),
      (emit, options) => spec.open(client, args, emit, options),
      (raw) => {
        const value = spec.decode(raw, args);
        if (value !== undefined) cb(value);
      },
      onError,
    );
}
