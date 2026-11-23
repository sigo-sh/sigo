// 取数三态（加载 / 失败 / 空）—— 浏览面四个 surface + 详情面（整页与概率图）共用一套，
// 避免每处各写一份文案与留白。**住区块根**是因为两个面都消费它（兄弟面禁互引，共享件须上提）。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Card, Skeleton, SkeletonBlocks, SkeletonList, StatePanel } from "../../ui";

/**
 * 浏览卡骨架 —— 逐块对着 `PredictionCard` 排：同一个 `Card pad="none"` + `gap-3 p-[15px]`，
 * 40pt 缩略图（`PredictionThumb` 默认尺寸与 `rounded-card`）+ 两行标题 + 主体 + hair 分隔的页脚。
 *
 * 主体按 binary 形态排（两格 34pt 读数，`PriceReadout` 小档）——那是四种 kind 里最常见的一档。
 * multi / game 的主体更高，卡与卡之间因此会有高低差，但那是**列表内**的差，不会把上方内容顶走。
 */
function PredictionCardSkeleton() {
  return (
    <Card pad="none">
      <View className="gap-3 p-[15px]">
        <View className="flex-row items-start gap-2.5">
          <Skeleton className="h-10 w-10 rounded-card" />
          <View className="min-w-0 flex-1 gap-1.5">
            <Skeleton className="h-4 w-full rounded-xs" />
            <Skeleton className="h-4 w-3/5 rounded-xs" />
          </View>
        </View>
        <View className="flex-row gap-2">
          <Skeleton className="h-[34px] flex-1 rounded-sm" />
          <Skeleton className="h-[34px] flex-1 rounded-sm" />
        </View>
        <View className="flex-row items-center gap-3 border-t border-hair pt-2.5">
          <Skeleton className="h-3.5 w-16 rounded-xs" />
          <Skeleton className="ml-auto h-3.5 w-20 rounded-xs" />
        </View>
      </View>
    </Card>
  );
}

/**
 * 详情页骨架 —— 只排**两种 kind 都必有**的那两块：缩略图 + 标题行，以及紧随其后的一张卡
 * （updown 是读数卡、其余是概率图卡，两者都是 `Card`）。
 *
 * 🔴 刻意不往下排 stat strip / 候选梯 / Resolution：详情页的整体版式由 `view.kind` 决定，
 * 而加载态**还不知道** kind。少排的部分只会让真实内容在骨架下方长出来，上面这两块不动位置；
 * 多排一块猜错的，就是实打实的跳版。
 */
function PredictionDetailSkeleton() {
  return (
    <View className="gap-3 px-gutter pt-3">
      <View className="flex-row items-start gap-3">
        <Skeleton className="h-12 w-12 rounded-card" />
        <View className="min-w-0 flex-1 gap-1.5">
          <Skeleton className="h-5 w-full rounded-xs" />
          <Skeleton className="h-5 w-2/3 rounded-xs" />
        </View>
      </View>
      <Card className="gap-3">
        <Skeleton className="h-8 w-40 rounded-xs" />
        <Skeleton className="h-[180px] rounded-md" />
      </Card>
    </View>
  );
}

/**
 * 取数加载态（SIGLA-643：骨架取代居中 spinner）。
 *
 * 🔴 `variant` 不是装饰：本组件被**两种版式**的面共用——浏览面的就绪态是卡片流，详情面是整页。
 * 拿卡片流骨架去铺详情页就是承诺一个不会出现的版式。
 */
export function SurfaceLoading({ variant = "cards" }: { variant?: "cards" | "detail" }) {
  const { t } = useLingui();
  if (variant === "cards") {
    return (
      <SkeletonList
        testID="prediction-loading"
        accessibilityLabel={t`Loading prediction markets`}
        count={4}
        className="gap-3 px-gutter pb-6 pt-3.5"
        renderItem={() => <PredictionCardSkeleton />}
      />
    );
  }
  return (
    <View
      testID="prediction-loading"
      accessibilityRole="progressbar"
      accessibilityLabel={t`Loading prediction markets`}
      accessibilityLiveRegion="polite"
    >
      <SkeletonBlocks>
        <PredictionDetailSkeleton />
      </SkeletonBlocks>
    </View>
  );
}

/**
 * 失败态**必须给一条出路**：这几条读 hook 的自动重取是 60s 一轮（对齐服务端边缘 TTL），
 * 期间屏上除了这行字什么都没有——切走再切回也不重取（tab 屏不卸载、缓存还在错误态）。
 * 没有这颗按钮，一次瞬时网络抖动就是长达一分钟的死屏。
 */
export function SurfaceError({ onRetry }: { onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <StatePanel
      testID="prediction-error"
      fill
      message={t`Couldn’t load prediction markets. Please try again.`}
      onRetry={onRetry}
    />
  );
}

export function SurfaceEmpty() {
  const { t } = useLingui();
  return <StatePanel testID="prediction-empty" fill message={t`No markets found`} />;
}
