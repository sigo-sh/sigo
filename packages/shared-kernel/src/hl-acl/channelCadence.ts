/**
 * channelCadence — HL WS channel 的推送节奏表与订阅口径（协议事实，ADR-0324 决定 1 / 5）。
 *
 * `periodic` = 服务端按固定周期推全量快照（另加事件追加推送，只会让间隔变短）；transport 据此判超时。
 * `event` = 只在变化时推，或节奏未实测：不按时间判 stale，订阅确认即 `fresh`。
 *
 * 节奏值全部出自 SIG-61 实测 `docs/spikes/hl-ws-cadence-quota/FINDINGS.md`（下称 FINDINGS）§1c 建议值，
 * 每行注释写明出处小节。`l2Book` 的陈旧判据归盘口 `HlOrderBook` 自己的 `staleAfterMs`，这里不重复计时；
 * `bbo` / `trades` / `user*` 追加流等文档写明「变化才推」或未实测的 channel 维持 `event`。
 */

export type ChannelCadence =
  { readonly kind: "periodic"; readonly cadenceMs: number } | { readonly kind: "event" };

const PERIODIC_5S: ChannelCadence = { kind: "periodic", cadenceMs: 5_000 };
const PERIODIC_2S: ChannelCadence = { kind: "periodic", cadenceMs: 2_000 };
const EVENT: ChannelCadence = { kind: "event" };

const CADENCE: Readonly<Record<string, ChannelCadence>> = {
  // FINDINGS §1a/§1c：与 clearinghouseState 同批推送，空闲账户 max 5799ms（SIG-65 先登记）。
  allDexsClearinghouseState: PERIODIC_5S,
  // FINDINGS §1a/§1c：~5s 周期快照 + 事件追加，空闲账户 max 5801ms；
  // 前序 `docs/spikes/hyperliquid-builder/account-ws-channels-FINDINGS.md`。
  clearinghouseState: PERIODIC_5S,
  // FINDINGS §1a/§1c：同批推送，max 5801ms。
  openOrders: PERIODIC_5S,
  // FINDINGS §1a/§1c：同批推送，max 5801ms。
  spotState: PERIODIC_5S,
  // FINDINGS §1a/§1c：同批推送，max 5801ms。
  activeAssetData: PERIODIC_5S,
  // FINDINGS §1a/§1c：同批推送，没有在跑的 TWAP 也照推，max 5801ms（有 TWAP 时的切片推送未测，只会更密）。
  twapStates: PERIODIC_5S,
  // FINDINGS §1a/§1c：含 `dex` 参数同为 ~5s 周期，内容不变也照推，max 5857ms。⚠️ 仅 testnet 实测；
  // mainnet 若按区块推只会更密，按 5s 登记不会误报 stale（FINDINGS「偏差 / 未覆盖」）。
  allMids: PERIODIC_5S,
  // FINDINGS §1a/§1c：perp 与 spot（回包名 `activeSpotAssetCtx`，订阅 type 仍是 `activeAssetCtx`）实测 ~1s，
  // 但 max 1967ms；按 1000 登记余量只剩 1.22× 会误报 stale，故按建议登记 2000（staleAfterMs 4800）。
  activeAssetCtx: PERIODIC_2S,
  // 同上（FINDINGS §1a `activeAssetCtx(@1)` 行）：spot 的 transport key 用回包名 `activeSpotAssetCtx:@…`
  // 作前缀（`contexts/spot/src/infrastructure/spotChannels.ts`），故按 key 首段再登记一次。
  activeSpotAssetCtx: PERIODIC_2S,
};

/**
 * 计入「unique user」配额的订阅 type（ADR-0324 决定 5）。HL 文档的口径是「user-specific websocket
 * subscriptions」，没列清单；FINDINGS §2 的 B 用例在 testnet 观测不到口径（testnet 不执行限额），
 * 故按保守做法：凡订阅参数带 `user` 的 type 都计入（即 FINDINGS §2 B 用例实测的 16 种 + 本仓用到的）。
 */
const USER_SPECIFIC: ReadonlySet<string> = new Set([
  "activeAssetData",
  "allDexsClearinghouseState",
  "clearinghouseState",
  "notification",
  "openOrders",
  "orderUpdates",
  "spotState",
  "twapStates",
  "userEvents",
  "userFills",
  "userFundings",
  "userNonFundingLedgerUpdates",
  "userTwapHistory",
  "userTwapSliceFills",
  "webData2",
  "webData3",
]);

/** 订阅 type（transport key 的首段，如 `spotState:0x…` 的 `spotState`）的推送节奏。 */
export function channelCadence(type: string): ChannelCadence {
  return CADENCE[type] ?? EVENT;
}

/** 该订阅 type 是否计入 unique user 配额。 */
export function isUserSpecificChannel(type: string): boolean {
  return USER_SPECIFIC.has(type);
}

/** 周期 channel 判 stale 的阈值：`ceil(2.4 × cadenceMs)`（5s 周期 ⇒ 12s）。 */
export function staleAfterMs(cadence: { readonly cadenceMs: number }): number {
  return Math.ceil(2.4 * cadence.cadenceMs);
}

/** transport key → 订阅 type：取首个 `:` 之前（无 `:` 即整串，如 `allMids`）。 */
export function channelTypeOfKey(key: string): string {
  const colon = key.indexOf(":");
  return colon === -1 ? key : key.slice(0, colon);
}

const ADDRESS_SEGMENT = /^0x[0-9a-fA-F]{40}$/;

/**
 * transport key → 计入配额的 user（小写）；非 user-specific type 或 key 里找不到地址段时为 `undefined`。
 * key 须与订阅参数一一对应（`ChannelSpec.key` 的约定），故地址段就是订阅的 `user`
 * （如 `openOrders:ALL_DEXS:0x…`、`activeAssetData:0x…:BTC`）。
 */
export function channelUserOfKey(key: string): string | undefined {
  if (!isUserSpecificChannel(channelTypeOfKey(key))) return undefined;
  const segment = key.split(":").find((part) => ADDRESS_SEGMENT.test(part));
  return segment?.toLowerCase();
}

/**
 * 被多个 context 共同订阅的账户 channel 的 transport key（订阅与新鲜度必须是同一个 key）。ADR-0324 决定 1
 * 「同一 key 只有一个真相」靠各 context 拼出同一串 key 成立，故 key 只在这里拼一次。
 */
export function clearinghouseStateKey(user: string): string {
  return `clearinghouseState:${user}`;
}
export function spotStateKey(user: string): string {
  return `spotState:${user}`;
}
