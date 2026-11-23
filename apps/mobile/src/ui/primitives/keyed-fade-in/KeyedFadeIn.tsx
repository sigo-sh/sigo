// 自建原语 · 按 key 换内容时淡入（SIGLA-922）——`contentKey` 一变，整棵子树重挂并淡入，对齐 web
// `FundingDialogBody` 的 swapKey 淡入（资金面切资产时换整块面板，硬切会闪）。
//
// 只做 entering、不做 exiting：旧内容若淡出，会与新内容叠在同一帧里（与 web 同口径，无退场）。
// 🔒 key 一变子树即重挂，子树内的本地 state 随之清空——调用方要的就是「换资产 = 全新一面」。
// entering builder 必须是模块级常量（ADR-0122：内联会撞 React Compiler 禁手动 memo）。
import type { ReactNode } from "react";
import Animated, { FadeIn } from "react-native-reanimated";

import { motionDurations } from "../../foundation/motionTokens";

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
