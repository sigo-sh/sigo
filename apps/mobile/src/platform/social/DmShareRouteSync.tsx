// 分享卡片选择器的路由桥（SIGLA-2145）：`shareDmCard()` 只负责把卡片放进 store，
// 这里监听 store 并 push `/share-dm`。放在根部，业务入口（订单卡 / 行情头 / Bot Run）不必各自
// 依赖 expo-router——它们保持纯展示，测试也不用 mock 导航。
import { useEffect } from "react";
import { useRouter } from "expo-router";

import { useDmCardShareState } from "@sigla/social";

export function DmShareRouteSync() {
  const router = useRouter();
  const { selecting } = useDmCardShareState();
  useEffect(() => {
    if (selecting !== null) router.push("/share-dm");
  }, [selecting, router]);
  return null;
}
