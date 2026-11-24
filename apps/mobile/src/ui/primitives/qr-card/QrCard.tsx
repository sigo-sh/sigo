// 二维码块：白底卡 + 深色码点，可选中心图标。码点与底恒为「近黑 on 纯白」，
// 不跟主题翻转——扫码器对反色 / 低对比码识别率差。码面对读屏隐身，完整文本由旁边那行念。
import type { ReactNode } from "react";
import { View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { RAD } from "../../foundation/radius.ts";

// 二维码识别约束，不是品牌 / 装饰色。
const QR_SURFACE = "#FFFFFF";
const QR_INK = "#0A0C0D";

export type QrCardSize = "md" | "lg";

/** 码面边长与白块静区（pt）：md = App 内地址卡 · lg = 分享卡。 */
const SIZE_METRICS: Record<QrCardSize, { readonly code: number; readonly quietZone: number }> = {
  md: { code: 140, quietZone: 15 },
  lg: { code: 196, quietZone: 12 },
};

const LOGO_RING = 4;

interface QrCardProps {
  /** 编进码里的内容（原文，不截断）。 */
  readonly value: string;
  readonly size?: QrCardSize;
  /** 码面中心图标；纠错档 M 下图标连白圈须控制在约 5% 码面内。 */
  readonly logo?: ReactNode;
  /** 只收布局类（外边距 / 对齐 / 定位）。 */
  readonly className?: string;
  readonly testID?: string;
}

export function QrCard({ value, size = "md", logo, className, testID }: QrCardProps) {
  const { code, quietZone } = SIZE_METRICS[size];
  return (
    <View
      {...(testID === undefined ? {} : { testID })}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      {...(className === undefined ? {} : { className })}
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
