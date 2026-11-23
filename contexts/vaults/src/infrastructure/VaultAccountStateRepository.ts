/**
 * VaultAccountStateRepository —— Vault Account State 的多地址读 ACL。
 *
 * - HTTP：info `clearinghouseState` + `spotClearinghouseState`，每个被观察地址各一次（首帧 / 断线兜底）。
 * - WS：per-user 的 `clearinghouseState` / `spotState` 订阅
 *   （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions），
 *   经壳注入的 shared-kernel `HyperliquidTransport` 走**同一条连接**、按 key refcount——key 与 perps 的
 *   账户订阅同形，同一地址被两个 context 同时观察时复用一份底层订阅；不自开连接。
 * - 订阅配额（ADR-0324 决定 5）：逐地址以**后台**订阅向 transport 申请名额（unique user 只用到 `maxUsers − 1`，
 *   给自身账户留一个）。任一路 key 转 `lost`（配额挂起 / 非瞬时失效，ADR-0324 决定 2）即整地址改 HTTP 轮询
 *   （`clearinghouseState` + `spotClearinghouseState`，权重各 2，5s 一次 ⇒ 每地址 48 / 分钟，
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits），
 *   新鲜度照常按 5s 周期的 `staleAfterMs` 判（{@link VaultAccountStateRepository.freshnessOf}）。WS 订阅照留：
 *   挂起被放行后两路都收到 WS 帧即停轮询、升回 WS。
 */
import {
  clearinghouseStateKey,
  combineFreshness,
  spotStateKey,
  type Address,
  type FreshnessSource,
  type HyperliquidRealtime,
  type HyperliquidTransport,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import type {
  VaultAddressSnapshot,
  VaultPerpAccountSnapshot,
  VaultSpotBalanceSnapshot,
} from "../domain/VaultAccountState";
import { HttpFallbackPolls } from "./account/httpFallbackPolls";
import { decodeVaultPerpAccount, decodeVaultSpotBalances } from "./vaultAccountWire";

export interface VaultAccountInfoClient {
  clearinghouseState(params: { readonly user: Address }): Promise<unknown>;
  spotClearinghouseState(params: { readonly user: Address }): Promise<unknown>;
}

type VaultAccountSubscriptionClient = Pick<
  HyperliquidRealtime["subscriptionClient"],
  "clearinghouseState" | "spotState"
>;

export interface VaultAccountStateListener {
  readonly onPerp: (address: Address, perp: VaultPerpAccountSnapshot) => void;
  readonly onSpot: (address: Address, spot: readonly VaultSpotBalanceSnapshot[]) => void;
}

/** HTTP 轮询周期：与被替代的 WS channel 的 ~5s 周期对齐（stale 阈值同公式 ⇒ 12s）。 */
const POLL_INTERVAL_MS = 5_000;

function payloadField(raw: unknown, field: string): unknown {
  return typeof raw === "object" && raw !== null
    ? (raw as Record<string, unknown>)[field]
    : undefined;
}

export class VaultAccountStateRepository {
  private readonly info: VaultAccountInfoClient;
  private readonly transport: HyperliquidTransport;
  private readonly subscriptions: VaultAccountSubscriptionClient;
  /** 当前走 HTTP 轮询的地址（按地址登记）；在表里 ⇒ 新鲜度看轮询，不看 WS key。 */
  private readonly polls = new HttpFallbackPolls();

  constructor(deps: {
    readonly info: VaultAccountInfoClient;
    readonly transport: HyperliquidTransport;
    readonly subscriptionClient: VaultAccountSubscriptionClient;
  }) {
    this.info = deps.info;
    this.transport = deps.transport;
    this.subscriptions = deps.subscriptionClient;
  }

  /** 全部地址并发读取；任一 perp 账户不成形即 reject——缺一个 component 的合并数字是错数，不是少一点。 */
  async read(addresses: readonly Address[]): Promise<readonly VaultAddressSnapshot[]> {
    return Promise.all(
      addresses.map(async (address) => {
        const [perpRaw, spotRaw] = await Promise.all([
          this.info.clearinghouseState({ user: address }),
          this.info.spotClearinghouseState({ user: address }),
        ]);
        const perp = decodeVaultPerpAccount(perpRaw);
        if (perp === null) throw new Error(`Malformed clearinghouseState for ${address}`);
        return { address, perp, spot: decodeVaultSpotBalances(spotRaw) ?? [] };
      }),
    );
  }

  /**
   * 订阅全部地址的 perp / spot 推送；返回一次性退订全部。逐地址申请 WS 名额，拿不到名额的地址
   * 改 HTTP 轮询（见文件头）。
   */
  subscribe(addresses: readonly Address[], listener: VaultAccountStateListener): Unsubscribe {
    const unsubscribes = addresses.map((address) => this.subscribeAddress(address, listener));
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }

  /**
   * 该地址数据的新鲜度：走 WS 时是两路 key 的最差态（transport 计时），走 HTTP 轮询时看轮询结果。
   * 返回的句柄跨订阅周期有效、随 WS ⇄ HTTP 切换。
   */
  freshnessOf(address: Address): FreshnessSource {
    return this.polls.freshnessOf(
      address,
      combineFreshness(
        this.transport.freshnessOf(clearinghouseStateKey(address)),
        this.transport.freshnessOf(spotStateKey(address)),
      ),
    );
  }

  private subscribeAddress(address: Address, listener: VaultAccountStateListener): Unsubscribe {
    let stopPolling: Unsubscribe | undefined;
    let closed = false;
    /** 轮询期间两路各自是否已收到 WS 帧；都到了即停轮询、新鲜度交回 WS。 */
    const wsSeen = { perp: false, spot: false };
    const onWsFrame = (leg: keyof typeof wsSeen): void => {
      if (stopPolling === undefined) return;
      wsSeen[leg] = true;
      if (!wsSeen.perp || !wsSeen.spot) return;
      stopPolling();
      stopPolling = undefined;
    };
    // 配额挂起的错误在下一个微任务回来，非瞬时失效在 transport 置好 lost 之后回来：此处读到的新鲜度
    // 已是确定态。只有 lost 起轮询；瞬时失效（stale）由 transport 自行退避重订。
    const onError = (key: string) => (): void => {
      if (closed || stopPolling !== undefined) return;
      if (this.transport.freshnessOf(key).getSnapshot() !== "lost") return;
      wsSeen.perp = false;
      wsSeen.spot = false;
      stopPolling = this.poll(address, listener);
    };
    const perpKey = clearinghouseStateKey(address);
    const spotKey = spotStateKey(address);
    const offs = [
      this.transport.shared(
        perpKey,
        (emit, options) =>
          this.subscriptions.clearinghouseState({ user: address }, (data) => emit(data), options),
        (raw) => {
          const perp = decodeVaultPerpAccount(payloadField(raw, "clearinghouseState"));
          if (!perp) return;
          listener.onPerp(address, perp);
          onWsFrame("perp");
        },
        onError(perpKey),
        { background: true },
      ),
      this.transport.shared(
        spotKey,
        (emit, options) =>
          this.subscriptions.spotState({ user: address }, (data) => emit(data), options),
        (raw) => {
          const spot = decodeVaultSpotBalances(payloadField(raw, "spotState"));
          if (!spot) return;
          listener.onSpot(address, spot);
          onWsFrame("spot");
        },
        onError(spotKey),
        { background: true },
      ),
    ];
    return () => {
      closed = true;
      for (const off of offs) off();
      stopPolling?.();
    };
  }

  /** HTTP 轮询一个地址（两路一起读）：立即一次、之后每 {@link POLL_INTERVAL_MS}。 */
  private poll(address: Address, listener: VaultAccountStateListener): Unsubscribe {
    return this.polls.start(address, {
      intervalMs: POLL_INTERVAL_MS,
      readOnce: async (stopped) => {
        const [perpRaw, spotRaw] = await Promise.all([
          this.info.clearinghouseState({ user: address }),
          this.info.spotClearinghouseState({ user: address }),
        ]);
        if (stopped()) return false;
        const perp = decodeVaultPerpAccount(perpRaw);
        const spot = decodeVaultSpotBalances(spotRaw);
        if (perp === null || spot === null) return false;
        listener.onPerp(address, perp);
        listener.onSpot(address, spot);
        return true;
      },
    });
  }
}
