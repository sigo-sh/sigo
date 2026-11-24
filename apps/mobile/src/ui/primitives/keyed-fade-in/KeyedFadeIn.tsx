// 按 key 换内容时淡入：`contentKey` 一变，整棵子树重挂并淡入。
// 只做 entering、不做 exiting；key 一变子树内本地 state 随之清空。
import type { ReactNode } from "react";
import Animated, { FadeIn } from "react-native-reanimated";

import { motionDurations } from "../../foundation/motionTokens.ts";

const CONTENT_FADE_IN = FadeIn.duration(motionDurations.fade);

export function KeyedFadeIn({
  contentKey,
  children,
}: {
  readonly contentKey: string;
  readonly children: ReactNode;
}) {
  return (
    <Animated.View key={contentKey} entering={CONTENT_FADE_IN} className="flex-1">
      {children}
    </Animated.View>
  );
}
