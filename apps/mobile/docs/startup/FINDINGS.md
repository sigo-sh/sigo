# mobile 冷启动实测与根布局常驻件盘点（SIG-155，ADR-0331 §6）

## 怎么测的

- 打点：`src/platform/startup/startupTrace.ts`。构建时设 `EXPO_PUBLIC_STARTUP_TRACE=<采集 URL>` 才记时，默认零开销；时间基准 Hermes `performance.now()`。
- 采集：`node tooling/mobile-performance/startup-collector.mjs <out.ndjson> 8172` 收 POST 的 JSON（release 包的 console 不外送，模拟器与宿主共用 localhost）。
- 被测物：testnet dev-client 壳（Debug 原生）加载**生产模式 JS**（`expo start --no-dev --minify`，Hermes 字节码口径同 release；原生层为 Debug 配置）。
  - 🔴 **与票面「release 构建」的偏差**：worktree 无 `ios/` CNG 产物，Release 原生全量重建 + 与其他会话共用一台机，不划算。原生层两组完全相同，A/B 差值只来自 JS 改动，但**绝对值不能当 release 冷启数字**。没有真机。
- 设备：iPhone 17 模拟器（iOS 26.5），guest 态（本机有一个钱包、未登录 Sigla 会话）。每组：terminate → 等 3 s → 深链启动 → 等首屏上报；第 0 次含 bundle 构建，丢弃，其后各 7 次取中位数。
- 起点 = `bootstrapDone`（`bootstrap.ts` 末尾，polyfill 之后）。引擎启动 / bundle 载入不在窗内，两组相同。「首屏可交互」= 启动幕布收起（`revealApp`，ADR-0240）——默认落点是 Chats（Bot tab），它不包 `ScreenDemandBoundary`，票面写的「首页 ScreenDemandBoundary 首次 focus」对现状不成立，幕布收起才是壳里现成、已被 Chats 屏用作「首屏画好」的信号。

## 改动前后（中位数，ms，各 7 次冷启动）

| 阶段 | 改动前 | 改动后（A 轮） | 改动后（B 轮，A/B 之后另起一轮） |
|---|---|---|---|
| 业务模块求值（bootstrapDone → RootLayout 模块级 bootstrap 跑完） | 1164 | 1280 | 1213 |
| hydration 门放行 | 146 | 152 | 146 |
| 导航树挂载 | 227 | 234 | 215 |
| 导航树挂载 → 幕布收起 | 483 | 462 | 449 |
| **bootstrapDone → 首屏就绪** | **2176** | **2132** | **2004** |

逐次总耗时：前 2176 / 2009 / 2191 / 2080 / 2042 / 2195 / 2266；后 A 2132 / 2392 / 2290 / 2119 / 2123 / 1909 / 2173；后 B 1974 / 2004 / 2000 / 2253 / 1956 / 2123 / 2101。

**读法（诚实版）**：改动后不劣于改动前（中位数 −44 ms / −172 ms），但同一代码的两轮之间就差 128 ms，**这个改善量级在噪声内，不能声称有显著提升**。原因合理：guest 态下被挪走的六个件首渲都返回 `null` 或只读本机快照，冷启本来就便宜；它们的真实成本在**已登录**态（待签 WS、云备份核对、`activeAssetData` 订阅、划转到账检测都要发网络请求）——这部分被挪出首屏关键路径，但本轮没有登录态的量化数据。冷启动大头是模块求值（约 1.2 s / 2.1 s），根布局的运行件不是主要矛盾，再往下压要动 bundle 内模块的加载面（SIG-154 的包体预算闸那条线），不在本票范围。

挪走的件在幕布收起后约 60–70 ms 内挂完（`deferredRuntimeMounted − curtainRevealed`）。

## 盘点表（`RootLayout` 的 Provider 与常驻 runtime 组件）

Provider 层（均不动：每层都是后面子树的依赖，且首渲成本在模块求值里，不在挂载里）：`GestureHandlerRootView` / `MobileShellProviders`（runtime 注册 + 键盘）/ 主题变量根 / `MobileBootstrapProvider`（hydration 门 + I18n）/ `PersistQueryClientProvider` / `SafeAreaProvider` / `LocalAccountTree` / `MobileFavoritesProvider` / `ThemeProvider` / `TradingWriteIntentProvider` / `MobileChaseRuntime`。

常驻 runtime 组件：

| 组件 | 判定 | 去向与理由 |
|---|---|---|
| `UserSessionBridge` | 启动必需 | 留。活跃账户 → 用户会话绑定，Chats 首屏的鉴权五态靠它。 |
| `UserProfileCacheSync` | 启动必需 | 留。登出 / 401 / 移除清缓存的生命周期，晚挂有「窗口内漏清」风险。 |
| `BotThreadLifecycle` | 启动必需 | 留。虽是 Bot 面专属，但登出 / 切账户要在任何屏清线程 store（SIGLA-1897 的原意），不能随面挂载。 |
| `DmShareRouteSync` | 启动必需 | 留。只订阅一个 store + router，成本可忽略，晚挂会丢分享卡 push。 |
| `NotificationRuntime` | 启动必需 | 留。冷启点推送进来要读 `getLastNotificationResponseAsync` 并路由，晚挂会让深链迟到。 |
| `ActiveMarketReconciler` | 启动必需 | 留。首次种子 active coin，Trade 屏首渲读它。 |
| `MobileChaseRuntime` | 某面专属但不可挪 | 留。Chase runner 被多个屏的确认 / 平仓 sheet 读（文件头铁律「在导航树之上」），按需挂载等于 provider 语义变化。 |
| `PhoneSignRuntime` | **可延迟** | 移 `DeferredRuntimes`。前台 WS + 补拉，后台不常驻；晚 ~2 s 不影响收件。 |
| `RestoredComputersPrompt` | **可延迟** | 移。一个（环境 × 地址）只查一次的网络请求 + 提示 sheet。 |
| `CloudBackupReconciler` | **可延迟** | 移。回前台核对云端清单，纯后台对账。 |
| `CloudBackupSync` | **可延迟** | 移。静默补传，纯后台。 |
| `TradeCapacityLease` | **可延迟**（本是 Trade 面专属） | 移。ADR-0130 修订要求它在 tab 边界之外常驻（不随 tab 焦点退订）；所以不挪进 Trade 屏，只推到首屏之后。Trade 屏几秒内才有人点杠杆入口，到那时租约早已就位。 |
| `CoreEvmTransferFlowRuntime` | **可延迟**（Funds 面专属） | 移。同理：必须脱离划转 sheet 常驻，故不挪进 Funds 屏，只延后。 |

机制：`DeferredMount`（`platform/startup/`）订阅启动幕布收起信号（RN 0.88 已无 `InteractionManager`，幕布是壳里现成的首屏就绪点），6 s 自带兜底计时器。`jsx-max-depth` 逼着单独成文件 `boot/DeferredRuntimes.tsx`。

未动：静态 `Stack.Screen` 声明（实测导航树挂载仅 ~220 ms，无可观成本）；路由结构；懒加载框架。

## 复跑

```sh
node tooling/mobile-performance/startup-collector.mjs /abs/out.ndjson 8172 &
cd apps/mobile && EXPO_PUBLIC_STARTUP_TRACE=http://localhost:8172/ CI=1 pnpm exec expo start --dev-client --no-dev --minify --port 8171
# 另一端：terminate → simctl openurl "<bundle id>://expo-development-client/?url=http://localhost:8171" → 等 collector 出一行；丢弃第 0 次
```

基线对照：临时把 `DeferredMount` 末行改成 `return children;`（不提交）重启 metro。
