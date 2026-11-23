// 自建原语 · 二维码块（SIGLA-1606，ADR-0185）—— 白底卡 + 深色码点，可选中心图标。
// 此前收款地址块 / Unit 入金地址卡 / 收款分享卡三处各写一份 `QRCodeStyled` + 白块。
//
// 判据：任何要被扫的二维码都经它（App 内地址卡 `md`，导出位图的分享卡 `lg`）；码面旁必须另有可框选的
// 完整地址文本（防投毒），所以本件对读屏隐身——码面对读屏用户没有可读内容，地址由旁边那行念。
//
// 🎨 hex 具名豁免（ADR-0185 决策 6，`mobile-color/no-hex-color-literal` 按文件放行）：扫码器对反色 / 低对比码的
// 识别率差，码点与底必须恒为「近黑 on 纯白」，不跟主题翻转；也不进 `fixedColors`——这两值是二维码的识别约束，
// 不是品牌 / 装饰色。
import type { ReactNode } from "react";
import { View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { RAD } from "../../foundation/radius";

const QR_SURFACE = "#FFFFFF";
const QR_INK = "#0A0C0D";

export type QrCardSize = "md" | "lg";

/** 码面边长与白块静区（pt）：md = App 内地址卡（外框 170）· lg = 收款分享卡（外框 220）。 */
const SIZE_METRICS: Record<QrCardSize, { readonly code: number; readonly quietZone: number }> = {
  md: { code: 140, quietZone: 15 },
  lg: { code: 196, quietZone: 12 },
};

/** 中心图标外白圈宽度：隔开码点与图标。 */
const LOGO_RING = 4;

interface QrCardProps {
  /** 编进码里的内容（地址原文，不截断）。 */
  readonly value: string;
  /** `md`（默认，App 内）· `lg`（分享卡）。 */
  readonly size?: QrCardSize;
  /**
   * 码面中心图标（如资产 `Coin`）。库默认纠错档 M（可恢复约 15% 码面），图标连白圈须控制在约 5% 码面内
   * （lg 码 196 上 36pt 图标）——别塞大图。想拉到纠错档 H 得补 `@types/qrcode`（0.4.0 类型面没透出 `errorCorrectionLevel`，运行时其实收）。
   */
  readonly logo?: ReactNode;
  /** 只收布局类（外边距 / 对齐 / 定位）。 */
  readonly className?: string;
  readonly testID?: string;
}

export function QrCard({ value, size = "md", logo, className, testID }: QrCardProps) {
  const { code, quietZone } = SIZE_METRICS[size];
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={className}
      style={{ padding: quietZone, borderRadius: RAD.card, backgroundColor: QR_SURFACE }}
    >
      <QRCodeStyled data={value} size={code} padding={0} color={QR_INK} />
      {logo !== undefined && (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <View style={{ padding: LOGO_RING, borderRadius: RAD.full, backgroundColor: QR_SURFACE }}>
            {logo}
          </View>
        </View>
      )}
    </View>
  );
}
