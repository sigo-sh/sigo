// root 入口（issue 01；SIGLA-1654 改落 Bot，SIGLA-2350 / ADR-0286 §1 定为 Chats）—— 无 auth gate，
// 启动直接 redirect 到默认 tab，不按登录态分叉（未登录也落 Chats，屏自己按五态渲染）。
// 落点取 `TabsLayout` 的 `DEFAULT_TAB`，与底栏第一格同源。
import { Redirect } from "expo-router";

import { DEFAULT_TAB } from "./TabsLayout";

export function RootIndexRoute() {
  return <Redirect href={`/(tabs)/${DEFAULT_TAB}`} />;
}
