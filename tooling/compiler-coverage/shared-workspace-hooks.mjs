// 两壳共享的 perps/spot workspace hook——**同一份源文件，但两条 Babel 配置路径各判一次**：
// 它们进不进各壳的 babel pass 是两个独立事实（web 侧尤其：`.ts` 不是 `.tsx`），
// 故两个 shell 模块都把这四项并进自己的清单，报告里按 shell 各出一行。
export const SHARED_WORKSPACE_HOOKS = [
  {
    file: "contexts/perps/src/headless/hooks/order/useOrderTicket.ts",
    scope: "perps-workspace-hook",
  },
  {
    file: "contexts/perps/src/headless/hooks/market-data/usePerpsOrderBook.ts",
    scope: "perps-workspace-hook",
  },
  {
    file: "contexts/spot/src/headless/hooks/order/useSpotOrderTicket.ts",
    scope: "spot-workspace-hook",
  },
  {
    file: "contexts/spot/src/headless/hooks/market-data/useSpotOrderBook.ts",
    scope: "spot-workspace-hook",
  },
];
