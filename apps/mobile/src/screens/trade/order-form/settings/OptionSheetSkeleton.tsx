// 「选项列表 + Confirm」型配置 sheet 的**同构骨架**——`MarginModeSheetView` 与 `AccountTypeSheetView`
// 是同一副身板（每行 15px 标题 + 12px 多行说明 + 分隔线，末尾 xl CTA），故共用这一副占位。
//
// 为什么非要占高：原生 sheet 的 `auto` 档高度跟内容走。未就绪态若只渲染一个裸 spinner（旧行为），
// 弹窗先开成一小条、数据到了再撑开——那次高度变化落在开场动画途中，肉眼就是「弹出后又顿一下」。
// 三态同高，二次撑高自然消失。
//
// 高度对齐是**近似**的：说明文案的真实行数随语言与字号换行，`descriptionLines` 只按当前 en-US 实测
// 取值；条件出现的提示块（margin mode 的切换约束、portfolio margin 的资格提示）同样不预留。误差在
// 一两行内，与旧行为几百 px 的塌陷不是一个量级。
//
// 占位块走 `ui` 的 `Skeleton`：可见态由外层 `SkeletonBlocks` 统一驱动一条脉冲；隐形态（`showPlaceholders=false`）
// 静态不脉冲——那时不是在加载，且透明块上跑无限动画纯属白耗 UI 线程。
import type { ReactNode } from "react";
import { View } from "react-native";

import { Skeleton, SkeletonBlocks } from "../../../../ui";

function Bar({ className, animated }: { className: string; animated: boolean }) {
  return <Skeleton className={`rounded-xs ${className}`} animated={animated} />;
}

/** 一个选项行：`py-3.5` + 底分隔线，标题 15px、说明 12px `leading-relaxed`（实测行高约 19.5px，占位条取 17px + gap-1 凑齐，占位条照此取高）。 */
function OptionRowPlaceholder({
  descriptionLines,
  animated,
}: {
  descriptionLines: number;
  animated: boolean;
}) {
  return (
    <View className="flex-row items-start justify-between gap-3 border-b border-hair py-3.5">
      <View className="flex-1 gap-1">
        <Bar className="h-[22px] w-2/5" animated={animated} />
        <View className="gap-1">
          {Array.from({ length: descriptionLines }, (_, line) => (
            <Bar
              key={line}
              className={line === descriptionLines - 1 ? "h-[17px] w-3/5" : "h-[17px] w-full"}
              animated={animated}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

export function OptionSheetSkeleton({
  overlay,
  descriptionLines,
  leadLines = 0,
  showPlaceholders = true,
}: {
  /** 居中盖在骨架上的内容（加载态 = spinner；不可用 = 说明文案）。 */
  overlay: ReactNode;
  /** 逐行的说明占几行——数组长度即选项行数。 */
  descriptionLines: readonly number[];
  /** 列表之上的引导说明占几行（Account Type 有一句，margin mode 没有）。 */
  leadLines?: number;
  /** false = 占位块整体隐形，只留高度（「连钱包」这类终态：不该暗示「马上就有内容」）。 */
  showPlaceholders?: boolean;
}) {
  const placeholders = (
    <>
      {leadLines > 0 && (
        <View className="mb-1 gap-1">
          {Array.from({ length: leadLines }, (_, line) => (
            <Bar
              key={line}
              className={line === leadLines - 1 ? "h-[17px] w-2/3" : "h-[17px] w-full"}
              animated={showPlaceholders}
            />
          ))}
        </View>
      )}
      {descriptionLines.map((lines, index) => (
        <OptionRowPlaceholder key={index} descriptionLines={lines} animated={showPlaceholders} />
      ))}
      {/* CTA：`Button size="xl"` = 56 高 + `RAD.card` 圆角，外层 `pt-3` 同就绪态。 */}
      <View className="pt-3">
        <Skeleton className="h-[56px] rounded-card" animated={showPlaceholders} />
      </View>
    </>
  );

  return (
    <View className="gap-1 pt-1">
      {/* 占位块对读屏隐形：它只是量高度的尺子，有意义的只有 overlay。 */}
      {showPlaceholders ? (
        <SkeletonBlocks>{placeholders}</SkeletonBlocks>
      ) : (
        <View
          className="opacity-0"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {placeholders}
        </View>
      )}

      <View className="absolute inset-0 items-center justify-center px-2">{overlay}</View>
    </View>
  );
}
