import { lazy } from "react";

// Bot 面板只在用户切到 Bot tab 时才渲染：线程渲染器与 bot 内核不进交易首屏（ADR-0331 §6，arch:bundle-budget 守）。
// 懒组件单独成模块并导出，Fast Refresh 才能接住它（react-doctor only-export-components）。
export const LazyTradeBotDock = lazy(() =>
  import("./TradeBotDock").then((module) => ({ default: module.TradeBotDock })),
);
