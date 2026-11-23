import type { Address } from "../address";
import { bindChannels, type ChannelSpec } from "./channel";
import type { HyperliquidRealtime } from "./HyperliquidRealtime";
import type { Unsubscribe } from "./HyperliquidTransport";

/**
 * 单笔新成交的事件视角：只带定位（`coin`，HL coin 原文 = Trade Locator，ADR-0180）与事件类型，
 * 不携带任何金融字段——成交明细的解码与整形归各 context（ADR-0008），本原语只回答「有没有新 fill、在哪个市场、是不是本账户被强平」。
 */
export interface HyperliquidFillEvent {
  readonly coin: string;
  /**
   * 本账户的仓位被强平（本 fill 是强平成交且被强平方是本账户）。
   * 判据：`WsFill.liquidation` 存在，且 `liquidatedUser` 缺省或等于订阅账户——
   * 强平对手方（清算人 / backstop）的 fill 同样带 `liquidation`，但 `liquidatedUser` 是别人，算普通成交。
   * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions（`WsFill` / `FillLiquidation`）
   */
  readonly isLiquidation: boolean;
}

/** 一帧里的新成交（已去重、按到达顺序）。 */
export interface HyperliquidNewFills {
  readonly fills: ReadonlyArray<HyperliquidFillEvent>;
}

interface FillEventEntry extends HyperliquidFillEvent {
  /** 成交事件身份：HL 的 `tid` 在强平 fill 中可能退化为 0，故取整份稳定 wire 指纹（同 perps `Fill.key`）。 */
  readonly key: string;
}

interface FillEventsFrame {
  readonly fills: ReadonlyArray<FillEventEntry>;
  readonly isSnapshot: boolean;
}

/** 已见成交上限：长会话防无界增长（HL userFills 本身约 2000 上限）。 */
const MAX_SEEN_FILLS = 2000;

const field = (fill: object, name: string): unknown =>
  name in fill ? (fill as Record<string, unknown>)[name] : undefined;

function decodeFill(fill: unknown, user: Address): FillEventEntry | undefined {
  if (typeof fill !== "object" || fill === null) return undefined;
  const coin = field(fill, "coin");
  const tid = field(fill, "tid");
  if (typeof coin !== "string" || coin === "" || typeof tid !== "number") return undefined;
  const liquidation = field(fill, "liquidation");
  const liquidatedUser =
    typeof liquidation === "object" && liquidation !== null
      ? field(liquidation, "liquidatedUser")
      : undefined;
  const isLiquidation =
    typeof liquidation === "object" &&
    liquidation !== null &&
    (typeof liquidatedUser !== "string" || liquidatedUser.toLowerCase() === user.toLowerCase());
  const key = JSON.stringify(
    ["hash", "tid", "oid", "time", "coin", "px", "sz", "side"].map((name) => field(fill, name)),
  );
  return { key, coin, isLiquidation };
}

// key 与各 context 的 userFills channel 一致，经 transport refcount 复用同一份 wire 订阅。
const fillEventsChannel: ChannelSpec<Address, FillEventsFrame> = {
  key: (user) => `userFills:${user}`,
  open: (client, user, emit, options) => client.userFills({ user }, emit, options),
  decode: (raw, user) => {
    if (typeof raw !== "object" || raw === null || !("fills" in raw)) return undefined;
    const { fills } = raw;
    if (!Array.isArray(fills)) return undefined;
    return {
      fills: fills.flatMap((fill: unknown) => decodeFill(fill, user) ?? []),
      isSnapshot: "isSnapshot" in raw && raw.isSnapshot === true,
    };
  },
};

/**
 * 订阅本账户的新成交事件（userFills 覆盖全品类、任意下单端）。
 *
 * - `isSnapshot` 帧（首帧 / 断线重订阅回放）只记账不投递；
 * - 同一笔成交只投递一次（重连后增量重复到达也不再计）；
 * - 同一帧内的多笔新 fill 合并为一次投递。
 *
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
export function subscribeHyperliquidNewFills(
  realtime: HyperliquidRealtime,
  user: Address,
  listener: (fills: HyperliquidNewFills) => void,
): Unsubscribe {
  const seen = new Set<string>();
  const remember = (key: string) => {
    seen.add(key);
    if (seen.size > MAX_SEEN_FILLS) {
      const oldest = seen.values().next();
      if (oldest.done !== true) seen.delete(oldest.value);
    }
  };

  return bindChannels(realtime.transport, realtime.subscriptionClient)(
    fillEventsChannel,
    user,
    ({ fills, isSnapshot }) => {
      const fresh = fills.filter((fill) => !seen.has(fill.key));
      for (const fill of fresh) remember(fill.key);
      if (isSnapshot || fresh.length === 0) return;
      listener({ fills: fresh.map(({ coin, isLiquidation }) => ({ coin, isLiquidation })) });
    },
  );
}
