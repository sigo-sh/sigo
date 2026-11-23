// TradingView Charting Library 公共 API
// 当前 vendor 版本：v27.004（vendor/v27/）

import { widget as runtimeWidget } from "../vendor/v27/charting_library.esm.js";

export type * from "../vendor/v27/charting_library";

export const widget = runtimeWidget;

/**
 * TradingView bundles 在浏览器侧的同源静态路径。
 * 与 `rsbuild.config.js` 的 `output.copy` 目标对齐：vendor 目录被拷贝到 `dist/chart_library/`。
 */
export const CHARTING_LIBRARY_PATH = "/chart_library/";
