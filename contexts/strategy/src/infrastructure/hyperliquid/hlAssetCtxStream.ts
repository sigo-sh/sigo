import { z } from "zod";

import type { AssetCtxValues } from "../../domain/archive/assetCtx";

export type SubscribeAssetCtx = (push: (raw: unknown) => void) => () => void;

const decimal = z.string().regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/);
const AssetCtxSchema = z.object({
  openInterest: decimal,
  markPx: decimal,
  oraclePx: decimal,
  premium: decimal.nullable(),
  dayNtlVlm: decimal,
});
const FrameSchema = z.object({ ctxs: z.array(z.tuple([z.string(), z.array(z.unknown())])) });

function assetCtxValues(raw: unknown): AssetCtxValues | null {
  const parsed = AssetCtxSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { openInterest, markPx, oraclePx, premium, dayNtlVlm } = parsed.data;
  return [openInterest, markPx, oraclePx, premium, dayNtlVlm];
}

/**
 * allDexsAssetCtxs 每帧是全量快照，主 DEX 的键为 ""。原始字段是字符串，与 REST metaAndAssetCtxs 同形
 *（docs/spikes/hl-batch-asset-ctxs/FINDINGS.md）；空 premium 原样保留，缺字段的槽位交给采集判断。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals
 */
export class HlAssetCtxStream {
  private readonly subscribe: SubscribeAssetCtx;
  private readonly onFrame: (mainDex: readonly (AssetCtxValues | null)[]) => void;
  private unsubscribe: (() => void) | null = null;

  constructor(
    subscribe: SubscribeAssetCtx,
    onFrame: (mainDex: readonly (AssetCtxValues | null)[]) => void,
  ) {
    this.subscribe = subscribe;
    this.onFrame = onFrame;
  }

  start(): void {
    this.unsubscribe ??= this.subscribe((raw) => {
      const frame = FrameSchema.safeParse(raw);
      if (!frame.success) return;
      const mainDex = frame.data.ctxs.find(([dex]) => dex === "");
      if (mainDex !== undefined) this.onFrame(mainDex[1].map(assetCtxValues));
    });
  }
}
