import { createLazyFileRoute } from "@tanstack/react-router";

import { TradePage } from "@/pages/trade/TradePage";

// 客户端按需加载的 component（重模块图：TradePage + 全套 hooks/WS/签名器）
export const Route = createLazyFileRoute("/$locale/trade/$")({
  component: TradePage,
});
