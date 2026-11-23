// 钱包头（SIGLA-1455）—— Account 顶栏的唯一一份。
//
// 与 Trade 根页同形（ADR-0286 §4 2026-11-19 修订）：Account 根页**不放**抽屉触发件，也不挂原生导航栏，
// 屏顶只剩 `sub` 槽（Portfolio / Perps / Assets 三子 tab）贴安全区；抽屉在 Account 上靠左缘手势打开，
// 头像与红点只在 Chats 首页。账户切换 / 通知 / 设置仍只在抽屉里（§4「每个功能只有一个入口」）。
// 版式与 Trade 的 tabs 行逐项一致（`px-gutter` + 顶 8 + 底 12），两屏切换头部不跳。
import type { ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export function WalletTopBar({ sub }: { sub?: ReactNode }) {
  return (
    <SafeAreaView edges={["top"]}>
      {sub !== undefined && sub !== null && <View className="px-gutter pb-3 pt-2">{sub}</View>}
    </SafeAreaView>
  );
}
