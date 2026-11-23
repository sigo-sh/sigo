// 持仓 sheet 的未就绪占位（SIGLA-1443）：标题恒在 + 定高空 body，不转圈。
//
// 持仓帧走按地址共享的 feed store，sheet 只能从已渲染的持仓行进入 ⇒ 正常路径首帧即有数据，本分支
// 只在切账户那一瞬（新地址 store 尚无帧）才可能露面。故不做逐块同构骨架（`ui/Skeleton` 的约定是
// 骨架必须与就绪态同版式，五个 sheet 各画一套只为兜一个瞬态不值），也不放 spinner 暗示「在等数据」。
// 标题恒在是为了原生 `auto` 高度开场不从一条细缝撑开。
import type { ReactNode } from "react";
import { View } from "react-native";

import { SheetHeader } from "../../../ui";

export function PositionSheetPending({ title }: { title: ReactNode }) {
  return (
    <>
      <SheetHeader title={title} />
      <View className="min-h-[240px]" />
    </>
  );
}
