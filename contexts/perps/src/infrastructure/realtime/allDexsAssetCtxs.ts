/**
 * allDexsAssetCtxs —— HL WS `allDexsAssetCtxs` 全 dex ctx 帧的 ACL（ADR-0152）。
 *
 * - 解码：wire 字段是**字符串**，形状同 HTTP `metaAndAssetCtxs` 的 ctx（多出 `impactPxs`，这里丢掉）；
 *   官方文档标的 `number` 与实测不符，按 HTTP 形状解码（spike `docs/spikes/hl-batch-asset-ctxs`）。
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 * - identity：WS 推送不经 React Query 结构共享，约 15s 一帧全量快照；wire 字段全等的 ctx 复用上一帧
 *   对象，整帧无变化时返回上一帧本身——ADR-0151 的增量行缓存靠它命中。
 * - join：帧里只有 dex 名 + ctx 数组，coin 名要按下标对齐 `allPerpMetas` 的 universe。长度不一致
 *   （新上币，meta 缓存与推送帧有时间差）时丢弃该 dex、报告错位，**绝不按错位下标 join**。
 */
import type { AssetCtx } from "../../domain/entities/AssetCtx";

/** 单个 dex 的 ctx 数组；dex 名主 DEX 为 `""`，下标对齐该 dex 的 universe。 */
export type DexAssetCtxs = readonly [dex: string, ctxs: ReadonlyArray<AssetCtx>];
/** 一帧全量快照：全部 perp dex。 */
export type AllDexsAssetCtxsFrame = ReadonlyArray<DexAssetCtxs>;

interface WireAssetCtx {
  readonly dayNtlVlm: string;
  readonly dayBaseVlm?: string;
  readonly funding: string;
  readonly openInterest: string;
  readonly prevDayPx: string;
  readonly markPx: string;
  readonly midPx: string | null;
  readonly oraclePx: string;
  readonly premium: string | null;
}

interface AllDexsAssetCtxsPayload {
  readonly ctxs?: ReadonlyArray<readonly [string, ReadonlyArray<WireAssetCtx>]>;
}

function toAssetCtx(wire: WireAssetCtx): AssetCtx {
  return {
    dayNtlVlm: wire.dayNtlVlm,
    ...(wire.dayBaseVlm !== undefined ? { dayBaseVlm: wire.dayBaseVlm } : {}),
    funding: wire.funding,
    openInterest: wire.openInterest,
    prevDayPx: wire.prevDayPx,
    markPx: wire.markPx,
    midPx: wire.midPx,
    oraclePx: wire.oraclePx,
    premium: wire.premium,
  };
}

/** WS 原始帧 → 逐 dex 的 AssetCtx；缺 `ctxs` 视为无效帧。 */
export function decodeAllDexsAssetCtxs(raw: unknown): AllDexsAssetCtxsFrame | undefined {
  const ctxs = (raw as AllDexsAssetCtxsPayload).ctxs;
  if (ctxs === undefined) return undefined;
  return ctxs.map(([dex, list]) => [dex, list.map(toAssetCtx)] as const);
}

/** 比较口径 = AssetCtx 全部字段；`Record<keyof AssetCtx, true>` 让新增字段漏比较直接编译报错。 */
const ASSET_CTX_FIELDS = Object.keys({
  dayNtlVlm: true,
  dayBaseVlm: true,
  funding: true,
  openInterest: true,
  prevDayPx: true,
  markPx: true,
  midPx: true,
  oraclePx: true,
  premium: true,
} satisfies Record<keyof AssetCtx, true>) as ReadonlyArray<keyof AssetCtx>;

function sameAssetCtx(a: AssetCtx, b: AssetCtx): boolean {
  return ASSET_CTX_FIELDS.every((field) => a[field] === b[field]);
}

/**
 * 跨帧 identity：按 (dex, 下标) 比 wire 字段，全等复用上一帧对象；整个 dex 未变复用上一帧的 dex 项；
 * 整帧未变返回 `prev` 本身。
 */
export function reuseUnchangedAssetCtxs(
  prev: AllDexsAssetCtxsFrame | undefined,
  next: AllDexsAssetCtxsFrame,
): AllDexsAssetCtxsFrame {
  if (prev === undefined) return next;
  const prevByDex = new Map(prev.map((entry) => [entry[0], entry] as const));
  let frameSame = prev.length === next.length;
  const merged = next.map((entry, index): DexAssetCtxs => {
    const [dex, ctxs] = entry;
    const before = prevByDex.get(dex);
    if (before === undefined) {
      frameSame = false;
      return entry;
    }
    let dexSame = before[1].length === ctxs.length;
    const kept = ctxs.map((ctx, i) => {
      const old = before[1][i];
      if (old !== undefined && sameAssetCtx(old, ctx)) return old;
      dexSame = false;
      return ctx;
    });
    const result: DexAssetCtxs = dexSame ? before : [dex, kept];
    if (result !== prev[index]) frameSame = false;
    return result;
  });
  return frameSame ? prev : merged;
}

export interface AllAssetCtxsJoin {
  /** coin（HIP-3 带 `dex:` 前缀）→ ctx，覆盖全部对齐的 dex。 */
  readonly ctxs: ReadonlyMap<string, AssetCtx>;
  /** 本帧 ctx 长度与 universe 不一致（含 universe 缺该 dex）而被丢弃的 dex。 */
  readonly misalignedDexes: ReadonlyArray<string>;
}

function joinFresh(
  frame: AllDexsAssetCtxsFrame,
  universeByDex: ReadonlyMap<string, ReadonlyArray<string>>,
): AllAssetCtxsJoin {
  const ctxs = new Map<string, AssetCtx>();
  const misalignedDexes: string[] = [];
  for (const [dex, list] of frame) {
    const coins = universeByDex.get(dex) ?? [];
    if (coins.length !== list.length) {
      misalignedDexes.push(dex);
      continue;
    }
    list.forEach((ctx, i) => {
      const coin = coins[i];
      if (coin !== undefined) ctxs.set(coin, ctx);
    });
  }
  return { ctxs, misalignedDexes };
}

function sameJoin(a: AllAssetCtxsJoin, b: AllAssetCtxsJoin): boolean {
  if (a.ctxs.size !== b.ctxs.size) return false;
  if (a.misalignedDexes.join("\n") !== b.misalignedDexes.join("\n")) return false;
  for (const [coin, ctx] of b.ctxs) if (a.ctxs.get(coin) !== ctx) return false;
  return true;
}

/** 按帧缓存：同帧同 universe 直接命中；universe 重取（约 60s 一次、引用必换）但结果等价时沿用旧 Map。 */
const joinCache = new WeakMap<
  AllDexsAssetCtxsFrame,
  {
    readonly universeByDex: ReadonlyMap<string, ReadonlyArray<string>>;
    readonly result: AllAssetCtxsJoin;
  }
>();

/** 帧 × universe → coin → ctx。同输入（或等价结果）恒返回同一引用。 */
export function joinAllDexsAssetCtxs(
  frame: AllDexsAssetCtxsFrame,
  universeByDex: ReadonlyMap<string, ReadonlyArray<string>>,
): AllAssetCtxsJoin {
  const cached = joinCache.get(frame);
  if (cached?.universeByDex === universeByDex) return cached.result;
  const fresh = joinFresh(frame, universeByDex);
  const result = cached !== undefined && sameJoin(cached.result, fresh) ? cached.result : fresh;
  joinCache.set(frame, { universeByDex, result });
  return result;
}
