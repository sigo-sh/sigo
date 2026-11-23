// React Query 缓存持久化的**接线层**（SIGLA-715）——把策略（`queryPersistPolicy.ts`）与介质
// （`mobileQueryPersister.ts`）合成 `PersistQueryClientProvider` 要的那一份 options。
// 本文件是三件套里唯一碰原生模块（`expo-application`）与运行时单例（`networkConfig`）的一份，
// 故也是唯一不进单测的一份——策略与介质各自可测。
//
// 🔒 判据⑥（ADR-0126 决策 2）登记结论：`@tanstack/react-query-persist-client@5.101.2` 属**③态**
// ——Expo SDK 57 的 bundledNativeModules.json 无此条目
// （https://github.com/expo/expo/blob/sdk-57/packages/expo/bundledNativeModules.json），矩阵不提供
// 证据，改由 ①②④ 独立举证（ADR-0126 决策 3 的权威源序：库官方 docs > npm 指标）：
//   ① New Architecture：纯 JS 包，`package.json` 无 `podspec` / 无 `android/` / 无 codegen ⇒
//      不触碰原生层，该判据不适用。官方 docs 亦只讲 JS 用法：
//      https://tanstack.com/query/latest/docs/framework/react/plugins/persistQueryClient
//   ② config plugin / 纯 JS：纯 JS，**不进 prebuild、不需重编 native**，只需 metro 重打包。
//   ④ 维护活跃：与 `@tanstack/react-query` 同仓同 release 列车（TanStack/query），本仓实装的
//      5.101.x 线之上在写票时已有 5.103.1（https://www.npmjs.com/package/@tanstack/react-query-persist-client）
//      ⇒ 近 12 个月持续发版。
//   ⑤ 可退出：删本文件 + 把 `RootLayout` 换回 `QueryClientProvider` 即回滚，无数据迁移
//      （落盘那条 KV 记录留在原地，下次装新包时被 buster 判废）。
// 🔴 **复核触发条件**（③态同样要登记，ADR-0126 决策 2）：满足任一即重走判据——
//   (1) `@tanstack/react-query` 升版本：本包**必须同步升到同一版本号**（理由见下），不同步即复核；
//   (2) 本包停滞满 12 个月无发版（判据④）；
//   (3) `dependency-admissions.jsonc` 落地（SIGLA-627）后，本条结论**搬进登记表**，本注释改为指路。
// **版本刻意钉死 `5.101.2`（不是 `^` 也不是 `~`）**：本包的 peer 是
// `@tanstack/react-query: ^<自身版本>`，用范围号会解析到比本仓实装的 react-query 更新的补丁号，
// 连带拖进**第二份** `@tanstack/query-core` ——两份 query-core 就是两套 `Query` 类，与 ADR-0063
// 那个 gorhom 双实例是同型的坑（实测：`~5.101.2` 解析到 5.101.4 时 query-core 出现 5.101.2 与
// 5.101.4 两份）。升 react-query 时**两处一起升**。
// ⚠️ ③态的登记载体 `apps/mobile/dependency-admissions.jsonc` 尚未落地（SIGLA-627 未做），故与
// `queryOnlineStatus.ts` 同一治法把结论记在源码里；别在后续票里再查一遍。
//
// 为什么用 `PersistQueryClientProvider` 而不是命令式 `persistQueryClient(...)`：前者在恢复完成前
// 把 `isRestoring` 播给树内所有 `useQuery`，这期间**不发请求**。命令式那条路恢复是异步的，首屏
// hook 会先打一轮网络、恢复再盖上来——既多一轮请求，又可能出现「先空、再旧、再新」三跳。
//
// ⚠️ 本模块在模块求值期读 `networkConfig.getCurrentNetwork()`。这安全的前提是
// `src/bootstrap.ts`（`index.js` 第一行 import）里按 `EXPO_PUBLIC_HL_NETWORK` 的 `switchNetwork` 已经跑过——
// 整条链：`index.js` → `./src/bootstrap` → `expo-router/entry` → `app/_layout.tsx` → `RootLayout`。
// 将来真上运行时切网入口时，**buster 必须跟着换**，否则两网缓存会互串（SIGLA-712）；届时
// 这里要改成「切网时重建 persister options」，不能继续吃模块求值那一次快照。
import type { PersistQueryClientProviderProps } from "@tanstack/react-query-persist-client";
import { nativeApplicationVersion, nativeBuildVersion } from "expo-application";

import { platformRuntime } from "../../boot/platformRuntime";
import { createMobileQueryPersister } from "./mobileQueryPersister";
import {
  buildQueryPersistBuster,
  QUERY_PERSIST_MAX_AGE_MS,
  shouldDehydrateMutation,
  shouldDehydrateQuery,
} from "./queryPersistPolicy";

/** `PersistQueryClientProvider` 的 `persistOptions`（`queryClient` 由 Provider 自己补）。 */
export const mobileQueryPersistOptions: PersistQueryClientProviderProps["persistOptions"] = {
  persister: createMobileQueryPersister(),
  maxAge: QUERY_PERSIST_MAX_AGE_MS,
  buster: buildQueryPersistBuster({
    appVersion: nativeApplicationVersion,
    buildVersion: nativeBuildVersion,
    network: platformRuntime.network.getCurrentNetwork(),
  }),
  dehydrateOptions: {
    shouldDehydrateQuery,
    shouldDehydrateMutation,
  },
};
