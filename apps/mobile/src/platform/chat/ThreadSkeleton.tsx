// 线程骨架（ADR-0229 §1，SIGLA-1899）：同步中还没有内容、或首次落点还没稳定时顶着，不判空线程。
// 版式对齐就绪态气泡（`ui/patterns/chat/Bubble`）：bot 左侧 card 气泡（py-12、行高 24、max 88%）、用户右侧气泡（py-10、行高 23），
// 间距与列表同一份（gap-14 / px-gutter），自下而上排（同 `startRenderingFromBottom`），骨架 → 内容切换时底部那几条不挪位。
// ⚠️ Mobile kit 暂无此稿（SIGLA-1899 偏差，待补稿），按 DS 规则先出。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Skeleton, SkeletonBlocks } from "../../ui";

// radius-exempt: 与 chat 套件气泡同圆角 22（稿 `MobileChatBubble`），骨架占的就是气泡的版式
const BUBBLE = "rounded-[22px] px-gutter";

/** 气泡里的 N 行正文：透明文字量高，跟就绪态的字号 / 行高走（不手写 h-*）。 */
function Lines({ count, leading }: { count: number; leading: string }) {
  return (
    <Text className={`text-title ${leading} text-transparent`}>
      {Array.from({ length: count }, () => "—").join("\n")}
    </Text>
  );
}

export function ThreadSkeleton({
  insetTop,
  insetBottom,
  testID = "bot-thread-skeleton",
}: {
  insetTop: number;
  insetBottom: number;
  testID?: string;
}) {
  const { t } = useLingui();
  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      accessibilityLabel={t`Loading`}
      pointerEvents="none"
      className="absolute inset-0 bg-background"
      // 与列表内边距同一份：顶 = 导航栏 + 4，底 = 浮层高 + 16
      style={{ paddingTop: insetTop + 4, paddingBottom: insetBottom + 16 }}
    >
      <SkeletonBlocks className="flex-1 justify-end gap-[14px] px-gutter">
        <Skeleton className={`w-[80%] self-start ${BUBBLE} py-[12px]`}>
          <Lines count={2} leading="leading-[24px]" />
        </Skeleton>
        <Skeleton className={`w-[46%] self-end ${BUBBLE} py-[10px]`}>
          <Lines count={1} leading="leading-[23px]" />
        </Skeleton>
        <Skeleton className={`w-[88%] self-start ${BUBBLE} py-[12px]`}>
          <Lines count={3} leading="leading-[24px]" />
        </Skeleton>
      </SkeletonBlocks>
    </View>
  );
}
