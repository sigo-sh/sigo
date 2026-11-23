// 杠杆 sheet 的**同构骨架**——与 `LeverageSheetView` 逐块同构的静态占位（副标题位 / 步进盒 / slider 轨
// + 刻度行 / tier 单行 / 常驻风险提示 / CTA），只占高度不可交互。
//
// 为什么非要占高：原生 sheet 的 `auto` 档高度跟内容走。未就绪态若只渲染一个裸 spinner（旧行为），
// 弹窗会先开成一小条、等权威帧到了再撑开——那次高度变化落在开场动画途中，肉眼就是「弹出后又顿一下」。
// 三态同高，二次撑高自然消失。
//
// SIGLA-868 的条件高杠杆告警已退役；SIGLA-1218 风险提示恒在，骨架按同一译文占高，不需旧的
// `reserveRiskNote` 条件开关。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { Skeleton } from "../../../ui";

/** 就绪态的刻度档位数：`leverageTickValues` 恒产出 5 个。 */
const TICK_SLOTS = ["tick-1", "tick-2", "tick-3", "tick-4", "tick-5"];

function Bar({ className, animated }: { className: string; animated: boolean }) {
  return <Skeleton className={`rounded-xs ${className}`} animated={animated} />;
}

export function LeverageSheetSkeleton({
  overlay,
  showPlaceholders = true,
}: {
  /**
   * 居中盖在骨架上的内容。**只给「不是在加载」的话要说**（市场不可用 = 说明文案）——
   * 加载态不再叠 spinner（SIGLA-643）：色块自己在脉冲，再压一个转圈是两套说同一件事。
   */
  overlay?: ReactNode;
  /** false = 占位块整体隐形，只留高度（市场不可用态：不该暗示「马上就有内容」）。 */
  showPlaceholders?: boolean;
}) {
  return (
    <View className="gap-4 pt-1">
      {/* 占位块对读屏隐形：它只是量高度的尺子，`—` 不该被读出来；有意义的只有 overlay。
          占位字符一律 `—`，绝不写数字——SIGLA-510 的教训是任何预置杠杆值都会被当成用户的选择。 */}
      <View
        className={showPlaceholders ? undefined : "opacity-0"}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View className="gap-4">
          {/* 副标题位：币对 + current leverage，单行灰条。 */}
          <Bar className="-mt-1 h-3.5 w-2/5" animated={showPlaceholders} />

          {/* ± 步进盒：`ui/LeverageStepper` 的外壳同尺寸（高 56 / fixed 圆角 `RAD.card` 14）。 */}
          <Skeleton className="h-14 rounded-card" animated={showPlaceholders} />

          {/* slider 轨 + 刻度行：盒模型照抄 `ui/PercentSlider` + 5 个数字档位。 */}
          <View className="gap-1.5">
            <View className="px-0.5 py-1.5">
              <View className="h-6 justify-center">
                <Skeleton
                  className="absolute right-0.5 left-0.5 h-0.5 rounded-xs"
                  animated={showPlaceholders}
                />
              </View>
            </View>
            <View className="flex-row justify-between px-0.5">
              {TICK_SLOTS.map((slot) => (
                <Text key={slot} className="text-caption font-semibold text-transparent">
                  —
                </Text>
              ))}
            </View>
          </View>

          {/* Max position size 单行（`ui/Row` 的行高）。 */}
          <Bar className="h-[18px] w-full" animated={showPlaceholders} />

          <Skeleton className="rounded-xs" animated={showPlaceholders}>
            <Text className="font-normal text-label leading-[18px] text-transparent">
              <Trans>Note that setting a higher leverage increases the risk of liquidation.</Trans>
            </Text>
          </Skeleton>

          {/* CTA：`Button size="xl"` = h-14 + text-title（SIGLA-1411，5 档刻度）。 */}
          <Skeleton
            className="h-14 items-center justify-center rounded-card px-3"
            animated={showPlaceholders}
          >
            <Text className="text-title font-bold tracking-[-0.01em] text-transparent">—</Text>
          </Skeleton>
        </View>
      </View>

      {/* 只有真有话要说时才盖一层：加载态没有 overlay，脉冲本身就是「在加载」。 */}
      {overlay === undefined ? null : (
        <View className="absolute inset-0 items-center justify-center px-2">{overlay}</View>
      )}
    </View>
  );
}
