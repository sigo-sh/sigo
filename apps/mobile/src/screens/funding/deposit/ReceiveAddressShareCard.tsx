/**
 * ReceiveAddressShareCard —— 收款地址分享卡的**卡面**（SIGLA-915；对外导出物，ADR-0145 Addendum）。
 *
 * 专为防丢币设计，不套仓位晒单卡：它离开 App 后会被另一台设备扫码、或转给别的 App，
 * 读者手里**只有这张图**。故卡面自足地带齐「资产 / 链 / 完整地址 / 最小额与丢币警示」，
 * 警示区是全卡最醒目的一块。
 *
 *  - **恒定深色**：同仓位卡只吃 `fixedColors.shareCard`（导出物不随 App 主题翻转），颜色一律走 RN
 *    `style`；字体 className（`font-*`）只点 face 不带色，可以用。
 *  - **文案由调用方传入**：卡面不认识任何具体场景——标题、警示、页脚服务方都是 props，
 *    经 `ReceiveAddressShareSheet` 由 Unit 充值与 embedded USDC（SIGLA-916）两个场景各传各的警示；
 *    消费面都在 `deposit/` 内，故住这里（区块根只住跨面共享件）。
 *    与仓位卡「恒定英文」不同，这张卡的读者是用户自己（另一台设备）或他指定的转账方，
 *    警示必须用他读得懂的语言——文案随 App locale 走 i18n（ADR-0145 Addendum 2026-09-29 决策 4）。
 *  - **地址不截断**：等宽、自动折行，逐字等于 QR 内容。
 */
import type { Ref } from "react";
import { Text, View, type ViewInstance } from "react-native";

import type { AssetLogoIdentity } from "@sigla/asset-branding";

import { typeRamp } from "../../../platform/theme/typeRamp.generated";
import { Coin, fixedColors, QrCard, RAD } from "../../../ui";

/** 卡宽固定（pt）：出图产物即这个宽度 × 设备像素比；高度随警示长度自适应。 */
const RECEIVE_SHARE_CARD_WIDTH = 320;
/** QR 中心资产图标直径（连白圈约占 lg 码面 5%，纠错档 M 可恢复约 15%，扫码不受影响）。 */
const QR_LOGO_SIZE = 36;
/** TESTNET 水印字号：导出位图的构图元素（artwork），不是界面文字，ADR-0186「例外」具名保留、不进阶梯。 */
const SHARE_CARD_TESTNET_WATERMARK_FONT_SIZE = 64;

export interface ReceiveAddressShareCardProps {
  /** 资产符号（图标兜底头像用）。 */
  readonly asset: string;
  readonly assetIdentity?: AssetLogoIdentity;
  /** 标题行，如「Deposit BTC · Bitcoin network」。 */
  readonly title: string;
  readonly address: string;
  /** 警示区标题（如「Important」）。 */
  readonly warningTitle: string;
  /** 警示正文：按场景传入（Unit 走 `unitDepositWarningText`）。 */
  readonly warning: string;
  /** 页脚服务方注记（如「via Unit」）；null 不印。 */
  readonly providerNote: string | null;
  readonly isTestnet: boolean;
  readonly ref?: Ref<ViewInstance>;
}

function AddressQr({
  address,
  asset,
  assetIdentity,
}: Pick<ReceiveAddressShareCardProps, "address" | "asset" | "assetIdentity">) {
  return (
    <QrCard
      value={address}
      size="lg"
      className="self-center"
      logo={
        <Coin
          sym={asset}
          size={QR_LOGO_SIZE}
          {...(assetIdentity === undefined ? {} : { identity: assetIdentity })}
        />
      }
    />
  );
}

/**
 * testnet 水印：斜向大字铺在内容**下层**（先渲染），不压 QR 码面——白底 QR 块会盖住它，
 * 扫码不受影响；页脚另有一枚实心 TESTNET 标，保证水印被遮大半时仍一眼可见。
 */
function TestnetWatermark() {
  return (
    <View
      pointerEvents="none"
      testID="receive-share-card-testnet-watermark"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        className="font-extrabold"
        style={{
          color: fixedColors.shareCard.testnetWatermark,
          fontSize: SHARE_CARD_TESTNET_WATERMARK_FONT_SIZE,
          letterSpacing: 6,
          transform: [{ rotate: "-28deg" }],
        }}
      >
        {"TESTNET"}
      </Text>
    </View>
  );
}

export function ReceiveAddressShareCard({
  asset,
  assetIdentity,
  title,
  address,
  warningTitle,
  warning,
  providerNote,
  isTestnet,
  ref,
}: ReceiveAddressShareCardProps) {
  return (
    <View
      ref={ref}
      collapsable={false}
      testID="receive-share-card"
      style={{
        width: RECEIVE_SHARE_CARD_WIDTH,
        borderRadius: RAD.sheet,
        overflow: "hidden",
        padding: 18,
        gap: 14,
        backgroundColor: fixedColors.shareCard.background,
      }}
    >
      {isTestnet && <TestnetWatermark />}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Coin
          sym={asset}
          size={24}
          {...(assetIdentity === undefined ? {} : { identity: assetIdentity })}
        />
        <Text
          className="font-bold"
          style={{
            flex: 1,
            color: fixedColors.shareCard.foreground,
            fontSize: typeRamp.title.size,
          }}
        >
          {title}
        </Text>
      </View>

      <AddressQr
        address={address}
        asset={asset}
        {...(assetIdentity === undefined ? {} : { assetIdentity })}
      />

      <Text
        testID="receive-share-card-address"
        className="font-mono-semibold"
        style={{
          color: fixedColors.shareCard.foreground,
          fontSize: typeRamp.body.size,
          lineHeight: 19,
          textAlign: "center",
        }}
      >
        {address}
      </Text>

      <View
        testID="receive-share-card-warning"
        style={{
          gap: 4,
          borderWidth: 1,
          borderColor: fixedColors.shareCard.warning,
          borderRadius: RAD.lg,
          padding: 12,
          backgroundColor: fixedColors.shareCard.warningSurface,
        }}
      >
        <Text
          className="font-bold"
          style={{ color: fixedColors.shareCard.warning, fontSize: typeRamp.body.size }}
        >
          {warningTitle}
        </Text>
        <Text
          className="font-medium"
          style={{
            color: fixedColors.shareCard.foreground,
            fontSize: typeRamp.label.size,
            lineHeight: 17,
          }}
        >
          {warning}
        </Text>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          borderTopWidth: 1,
          borderTopColor: fixedColors.shareCard.border,
          paddingTop: 12,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
          <Text
            style={{
              color: fixedColors.shareCard.brand,
              fontSize: typeRamp.body.size,
              letterSpacing: 2.4,
            }}
          >
            {"SIGLA"}
          </Text>
          {providerNote !== null && (
            <Text style={{ color: fixedColors.shareCard.muted, fontSize: typeRamp.label.size }}>
              {providerNote}
            </Text>
          )}
        </View>
        {isTestnet && (
          <Text
            testID="receive-share-card-testnet-badge"
            className="font-bold"
            style={{
              color: fixedColors.shareCard.warning,
              fontSize: typeRamp.label.size,
              letterSpacing: 1.6,
              borderWidth: 1,
              borderColor: fixedColors.shareCard.warning,
              borderRadius: RAD.xs,
              paddingHorizontal: 6,
              paddingVertical: 2,
            }}
          >
            {"TESTNET"}
          </Text>
        )}
      </View>
    </View>
  );
}
