import { QueryClient } from "@tanstack/react-query";

import { mobileQueryDefaults } from "./queryDefaults";

/**
 * 壳级唯一 QueryClient（SIGLA-714 / SIGLA-1631）。
 *
 * 从 `RootLayout` 提出来是为了让 React 树之外的账户清理路径（移除 / 重置钱包）也能按钱包
 * 精确清本人资料缓存；默认值仍只在 `queryDefaults.ts` 一处定义。
 */
export const mobileQueryClient = new QueryClient({ defaultOptions: mobileQueryDefaults });
