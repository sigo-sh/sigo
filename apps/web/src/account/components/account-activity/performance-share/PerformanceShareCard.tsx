/**
 * PerformanceShareCard —— perp / spot 战绩分享卡的**卡面**（对外发布物，ADR-0099）。
 *
 * 这不是「持仓表的另一种渲染」：它离开本站后独立存在，读者是时间线上的陌生人。因此
 *  - **恒定深色**：只吃不随主题翻转的 `--share-card-*` token（uikit theme.css），
 *    浅色主题用户打开看到的仍是这张深色卡；
 *  - **恒定英文**：卡面串直接以英文字面量写在这里、**不进 lingui catalog**——ADR-0095
 *    「谁渲染归谁的壳」在这里的刻意例外面，判据换成「谁**阅读**」。围绕它的弹窗控件
 *    照常走 i18n，边界画在「卡内 / 卡外」；
 *  - **字段窄口径**（ADR-0099 决策 4，隐私非排版）：不印 size / $PnL / 名义价值 /
 *    保证金 / 账户权益。「加个 size 更直观」的提议按该决策驳回。
 *
 * 数值全部来自 `PerformanceShareSnapshot`（打开弹窗那一刻的冻结快照）——本组件**零订阅**，
 * 冻结因此是构造上的保证，不是需要测试去证的行为。
 *
 * 字体：卡面统一 Sigla Sans **Bold 一个 face**——存图（SIGLA-80）时 `fontEmbedCSS` 只嵌这一个，
 * 多一个 weight 就多 ~310KB。要加字重前先看那条约束。
 */
import type { JSX } from "react";

import { cn } from "@sigla/uikit/lib/utils";

import { AssetLogo } from "@/platform/asset-branding/AssetLogo";
import {
  currentPerpAssetLogoIdentity,
  currentSpotAssetLogoIdentity,
} from "@/platform/asset-branding/identity";

import type { PerformanceShareSnapshot } from "./performanceShareSnapshot";

/** 卡面固定尺寸：出图产物即这个尺寸 ×`pixelRatio`，不随视口伸缩。 */
const CARD_WIDTH = 480;
const CARD_HEIGHT = 300;

/**
 * 背景装饰：内联 SVG（同心圆 + 方向箭头），按 long / short 换色。
 * **纯 SVG、零外部资源**——出图不依赖任何网络请求，也就没有「截出白块」的风险。
 */
function ShareCardBackdrop({ isLong }: { readonly isLong: boolean }): JSX.Element {
  const tint = isLong ? "var(--share-card-art-long)" : "var(--share-card-art-short)";
  return (
    <svg
      className="pointer-events-none absolute -top-16 -right-16 size-72"
      viewBox="0 0 240 240"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="120" cy="120" r="112" stroke={tint} strokeWidth="1.5" />
      <circle cx="120" cy="120" r="84" stroke={tint} strokeWidth="1.5" />
      <circle cx="120" cy="120" r="56" stroke={tint} strokeWidth="1.5" />
      {isLong ? (
        <path
          d="M96 144l24-32 20 22 28-42"
          stroke={tint}
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M96 96l24 32 20-22 28 42"
          stroke={tint}
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/** 币标加载失败时的首字母圆标降级——卡面不留白块。 */
function ShareCardCoinFallback({ coin }: { readonly coin: string }): JSX.Element {
  const raw = coin.startsWith("k") ? coin.slice(1) : coin;
  return (
    <span
      aria-hidden="true"
      className="bg-share-card-border text-share-card-foreground text-label absolute inset-0 flex items-center justify-center rounded-full"
    >
      {raw.slice(0, 2).toUpperCase()}
    </span>
  );
}

function PriceField({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-share-card-muted text-caption tracking-wide uppercase">{label}</span>
      <span className="text-share-card-foreground text-title tabular-nums">{value}</span>
    </div>
  );
}

export function PerformanceShareCard({
  snapshot,
}: {
  readonly snapshot: PerformanceShareSnapshot;
}): JSX.Element {
  const isPerp = snapshot.kind === "perp";
  const usesLongArtwork = isPerp ? snapshot.isLong : snapshot.tone === "profit";
  const badgeColor = isPerp
    ? snapshot.isLong
      ? "text-share-card-long"
      : "text-share-card-short"
    : "text-share-card-foreground";
  const badgeText = isPerp ? snapshot.directionText : snapshot.badgeText;
  const logoIdentity = isPerp
    ? currentPerpAssetLogoIdentity(snapshot.coin)
    : currentSpotAssetLogoIdentity(snapshot.tokenId);
  const roeColor =
    snapshot.tone === "profit"
      ? "text-share-card-long"
      : snapshot.tone === "loss"
        ? "text-share-card-short"
        : "text-share-card-foreground";

  return (
    <div
      data-testid="position-share-card"
      data-share-kind={snapshot.kind}
      style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}
      className="bg-share-card font-sigla-sans rounded-container relative isolate flex flex-col justify-between overflow-hidden p-6 font-bold"
    >
      <ShareCardBackdrop isLong={usesLongArtwork} />

      <div className="relative flex items-center gap-2">
        <AssetLogo
          identity={logoIdentity}
          size={28}
          fallback={<ShareCardCoinFallback coin={snapshot.coin} />}
        />
        <span className="text-share-card-foreground text-title-lg">{snapshot.displayName}</span>
        <span
          data-testid="position-share-direction"
          className={cn(
            "border-share-card-border text-caption rounded-control border px-1.5 py-0.5 tracking-wide",
            badgeColor,
          )}
        >
          {badgeText}
        </span>
      </div>

      <div className="relative flex flex-col gap-1">
        <span className="text-share-card-muted text-caption tracking-wide uppercase">{"ROE"}</span>
        <span
          data-testid="position-share-roe"
          className={cn("text-6xl leading-none tabular-nums", roeColor)}
        >
          {snapshot.roeText}
        </span>
      </div>

      <div className="border-share-card-border relative flex items-end justify-between border-t pt-4">
        <div className="flex gap-8">
          <PriceField label="Entry Price" value={snapshot.entryPriceText} />
          <PriceField label="Mark Price" value={snapshot.markPriceText} />
        </div>
        {/* 品牌位：referral 系统本仓不存在，卡底只印品牌（ADR-0099 决策 5）。 */}
        <div className="flex flex-col items-end gap-1">
          <span className="text-share-card-brand text-body-lg tracking-[0.2em]">{"SIGLA"}</span>
          <span className="text-share-card-muted text-caption">{"sigla.pro"}</span>
        </div>
      </div>
    </div>
  );
}
