/**
 * PositionShareCard —— 永续仓位战绩分享卡的**卡面**（对外发布物，ADR-0099；web 同名面
 * `apps/web/src/account/components/account-activity/performance-share/PerformanceShareCard.tsx`）。
 *
 * 这不是「持仓卡的另一种渲染」：它离开本 App 后独立存在，读者是时间线上的陌生人。因此
 *  - **恒定深色**：只吃 `fixedColors.shareCard`（不随 App 主题翻转），故一律走 RN `style` 而非
 *    NativeWind 的主题 className——后者跟着主题走，正是这里要躲开的；
 *  - **恒定英文**：卡面串直接以英文字面量落在本文件、**不进 lingui catalog**（ADR-0099 决策 2
 *    的刻意例外面：判据是「谁**阅读**」）。卡外的 sheet 标题 / 按钮 / 反馈照常走 i18n，
 *    边界画在「卡内 / 卡外」，别糊；
 *  - **字段窄口径**（决策 4，隐私非排版）：不印 size / $PnL / 名义价值 / 保证金 / 账户权益。
 *
 * 数值全部来自 `PositionShareSnapshot`（点击入口那一刻的冻结快照）——本组件**零订阅**，
 * 冻结是构造上的保证，不是要靠测试去证的行为。
 */
import type { Ref } from "react";
import { Text, View, type ViewInstance } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import type { PositionShareSnapshot } from "@sigla/perps";

import { currentPerpAssetLogoIdentity } from "../../../../platform/asset-branding/identity";
import { typeRamp } from "../../../../platform/theme/typeRamp.generated";
import { Coin, fixedColors, RAD } from "../../../../ui";

/** 卡面固定尺寸（pt）：出图产物即这个尺寸 × 设备像素比，不随视口伸缩。与 web 卡同 16:10。 */
const SHARE_CARD_WIDTH = 320;
const SHARE_CARD_HEIGHT = 200;
/**
 * ROE 主视觉字号（pt）：导出位图的构图元素、不是界面文字，故不进字号阶梯（ADR-0186「例外」）。
 * 卡面其余文字照常读阶梯。
 */
const SHARE_CARD_ROE_FONT_SIZE = 40;

/** 背景装饰：内联 SVG（同心圆 + 方向箭头），按 long / short 换色，零外部资源。 */
function ShareCardBackdrop({ isLong }: { readonly isLong: boolean }) {
  const tint = isLong ? fixedColors.shareCard.artLong : fixedColors.shareCard.artShort;
  return (
    <View style={{ position: "absolute", top: -44, right: -44 }} pointerEvents="none">
      <Svg width={192} height={192} viewBox="0 0 240 240">
        <Circle cx="120" cy="120" r="112" stroke={tint} strokeWidth="1.5" fill="none" />
        <Circle cx="120" cy="120" r="84" stroke={tint} strokeWidth="1.5" fill="none" />
        <Circle cx="120" cy="120" r="56" stroke={tint} strokeWidth="1.5" fill="none" />
        <Path
          d={isLong ? "M96 144l24-32 20 22 28-42" : "M96 96l24 32 20-22 28 42"}
          stroke={tint}
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    </View>
  );
}

function PriceField({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={{ gap: 3 }}>
      <Text
        style={{
          color: fixedColors.shareCard.muted,
          fontSize: typeRamp.label.size,
          letterSpacing: 0.6,
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          color: fixedColors.shareCard.foreground,
          fontSize: typeRamp.title.size,
          fontWeight: "700",
        }}
      >
        {value}
      </Text>
    </View>
  );
}

/**
 * `ref` 收成普通 prop（React 19 起 `forwardRef` 已是多余包装）：导出链路（`captureRef`）
 * 要拿的就是外层 View 这个节点。卡面本身不知道自己会被截图——截图编排住 `platform/share-card/shareCardImage.ts`。
 */
export function PositionShareCard({
  snapshot,
  ref,
}: {
  readonly snapshot: PositionShareSnapshot;
  readonly ref?: Ref<ViewInstance>;
}) {
  const directionColor = snapshot.isLong ? fixedColors.shareCard.long : fixedColors.shareCard.short;
  const roeColor =
    snapshot.tone === "profit"
      ? fixedColors.shareCard.long
      : snapshot.tone === "loss"
        ? fixedColors.shareCard.short
        : fixedColors.shareCard.foreground;

  return (
    <View
      ref={ref}
      collapsable={false}
      testID="position-share-card"
      style={{
        width: SHARE_CARD_WIDTH,
        height: SHARE_CARD_HEIGHT,
        // radius-exempt: 导出位图的外框（分享图落相册 / 社交平台），稿无分享卡页面可对照，不进 RAD 刻度
        borderRadius: 16,
        overflow: "hidden",
        padding: 18,
        justifyContent: "space-between",
        backgroundColor: fixedColors.shareCard.background,
      }}
    >
      <ShareCardBackdrop isLong={snapshot.isLong} />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Coin
          sym={snapshot.coin}
          size={24}
          identity={currentPerpAssetLogoIdentity(snapshot.coin)}
        />
        <Text
          style={{
            color: fixedColors.shareCard.foreground,
            fontSize: typeRamp.title.size,
            fontWeight: "700",
          }}
        >
          {snapshot.displayName}
        </Text>
        <Text
          testID="position-share-direction"
          style={{
            color: directionColor,
            fontSize: typeRamp.label.size,
            fontWeight: "700",
            letterSpacing: 0.6,
            borderWidth: 1,
            borderColor: fixedColors.shareCard.border,
            borderRadius: RAD.xs,
            paddingHorizontal: 5,
            paddingVertical: 2,
          }}
        >
          {snapshot.directionText}
        </Text>
      </View>

      <View style={{ gap: 2 }}>
        <Text
          style={{
            color: fixedColors.shareCard.muted,
            fontSize: typeRamp.label.size,
            letterSpacing: 0.6,
          }}
        >
          {"ROE"}
        </Text>
        <Text
          testID="position-share-roe"
          style={{ color: roeColor, fontSize: SHARE_CARD_ROE_FONT_SIZE, fontWeight: "700" }}
        >
          {snapshot.roeText}
        </Text>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          justifyContent: "space-between",
          borderTopWidth: 1,
          borderTopColor: fixedColors.shareCard.border,
          paddingTop: 12,
        }}
      >
        <View style={{ flexDirection: "row", gap: 24 }}>
          <PriceField label="Entry Price" value={snapshot.entryPriceText} />
          <PriceField label="Mark Price" value={snapshot.markPriceText} />
        </View>
        {/* 品牌位：referral 系统本仓不存在，卡底只印品牌（ADR-0099 决策 5）。 */}
        <View style={{ alignItems: "flex-end", gap: 2 }}>
          <Text
            style={{
              color: fixedColors.shareCard.brand,
              fontSize: typeRamp.body.size,
              letterSpacing: 2.4,
            }}
          >
            {"SIGLA"}
          </Text>
          <Text style={{ color: fixedColors.shareCard.muted, fontSize: typeRamp.label.size }}>
            {"sigla.pro"}
          </Text>
        </View>
      </View>
    </View>
  );
}
