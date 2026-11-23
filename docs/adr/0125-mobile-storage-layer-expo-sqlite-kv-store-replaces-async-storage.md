---
status: accepted
date: 2026-09-12
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 移动端本地存储层：`expo-sqlite/kv-store` 取代 AsyncStorage，MMKV 否决

## Status

accepted（2026-09-12，wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 的收口票 [SIGLA-619](https://linear.app/forsigner/issue/SIGLA-619) 裁定）。

本题的 research 是 [SIGLA-611](https://linear.app/forsigner/issue/SIGLA-611)，其结论 comment 逐字写着「**research 已完成，裁决未做**——『MMKV 引不引』明确留给 SIGLA-619 收口」。事实底座 = [`docs/spikes/mobile-rn-libs/local-storage-mmkv-FINDINGS.md`](../spikes/mobile-rn-libs/local-storage-mmkv-FINDINGS.md)。

不 supersede 任何 ADR。与 [ADR-0058](./0058-mobile-external-wallet-reown-appkit-agent-delegation.md) 有一处交界：Reown AppKit 的 `Storage` 适配实现换底座，但其**契约与持久化语义不变**（决策 3）。

## 背景

票面问的是二选一：**「MMKV 替换 AsyncStorage 的收益与迁移路径」**。本 ADR 裁的是三选一——因为 research 在 §10.2 登记了一个票面从没问过的候选，而它在每一条准入轴上都支配 MMKV。

### 🔴 票面两条前提已被 SIGLA-611 实测推翻

| 票面 / map 现状表 | 实测 |
| -- | -- |
| 「AsyncStorage 14 处」 | **9 个非测试 import 点 / 15 处非 import 引用 / 24 条引用行 / 15 文件**（含 6 个测试 `vi.mock`）。14 不是其中任何一种口径 |
| 「同步 API 能消掉 zustand persist 冷启动一帧闪烁」 | 🔴 **本仓没有闪烁**。`MobileBootstrapProvider` 是一道 **boot spinner 门**（locale / tradeSettings / marketSelector / theme / fonts 五条全 true 才放行）。同步 API 消掉的是**门的等待时长**，不是闪烁；且第五条腿 `fontsLoaded`（`expo-font`）与存储无关 ⇒ **spinner 不会消失** |

⇒ 「更快启动」这个收益面**本仓举不出证**，本 ADR 不建立在它上面。

### 真正无门的那一处（本题唯一可兑现的功能收益）

`apps/mobile/src/platform/account-activity/useAccountActivityPreferences.ts:73`：

```ts
const preferences = query.data ?? DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
```

消费方两处：`screens/history/HistoryScreen.tsx:111` · `screens/trade/useOpenOrdersProjection.ts:47`。

🔴 **后果不止是视觉**：`HistoryScreen.tsx:117` 的 `aggregateFills` 按 `contexts/portfolio/.../accountActivityPreferences.ts:53-54` 的注释「**真实改变 fills 读取（HL `aggregateByTime`），不是壳内合并相邻卡片**」⇒ 用户把 `aggregate` 持久成非默认值后，冷启动进历史页会**先以默认值发一次 HL fills 请求**，偏好落地后再改参数重发。

### 🔴 决定性的一条：现役版本判据④ 不过

`@react-native-async-storage/async-storage` 的 Expo SDK 57 矩阵 pin 是 `2.2.0`，本仓实装 `2.2.0`——**判据⑥ 第①态完全对齐**。但 npm registry 现查：

| 版本线 | 最后发版 | 距今 |
| -- | -- | -- |
| **2.x（= 矩阵钉的这条线）** | **`2.2.0` / 2025-06-05** | 🔴 **15 个月零发版** |
| 3.x | `3.1.1` / 2026-05-29（`3.0.0` 起 2026 年内发 6 版） | 活跃 |

`dist-tags.latest = 3.1.1`。2.x 在 `3.0.0`（2026-02-23）之后**没有收到任何 backport**。

⇒ **判据④「近 12 个月有维护活动」在本仓实装的这条版本线上不过。** 这与 [SIGLA-620](https://linear.app/forsigner/issue/SIGLA-620) 处理 Sentry 时的形态同型（矩阵滞后于上游），区别在于 Sentry 那次矩阵钉的版本只是**旧**，这次矩阵钉的版本是**停更**。

🔴 **所以「维持现状不动」不是零成本选项**，它是把整条 storage 路径长期钉在一个 15 个月零更新的第三方包上。本 ADR 的三个选项里没有「不做」这一项。

## 决策

### 决策 1：`expo-sqlite/kv-store` 取代 AsyncStorage

准入六判据（判据⑥ 按 SIGLA-620 三态）：

| 判据 | `expo-sqlite`（提供 `expo-sqlite/kv-store`） | 证据 |
| -- | -- | -- |
| ① New Architecture | ✅ | Expo 官方「As of SDK 53, all `expo-*` packages in the Expo SDK support the New Architecture (including bridgeless)」（同 [ADR-0123](./0123-mobile-image-layer-expo-image-replaces-bare-rn-image.md) 引证） |
| ② config plugin / 纯 JS | ✅ **不需要 plugin**，走 Expo Modules autolinking；本仓纯 CNG，零手改原生工程 | [Expo SQLite 文档](https://docs.expo.dev/versions/latest/sdk/sqlite/) |
| ③ 双端对等 | ✅ 平台行 = **Android · iOS · macOS · tvOS · Web** | 同上 |
| ④ 近 12 个月维护 | ✅ 跟 SDK 发版（矩阵 `~57.0.2`） | `node_modules/expo/bundledNativeModules.json` |
| ⑤ 可退出 | ✅ 全部 storage 走 **9 个 adapter 文件**，退出 = 改回 import 路径 + 一次反向数据迁移 | FINDINGS §5.2 |
| ⑥ Expo 矩阵（三态） | ✅ **①态**，`expo-sqlite => ~57.0.2` | 同上 ⇒ **无需 `expo.install.exclude` 登记，无复核条件** |

四条 Expo 官方逐字事实（[docs.expo.dev/versions/latest/sdk/sqlite/](https://docs.expo.dev/versions/latest/sdk/sqlite/)）：

1. 「**drop-in replacement for the `@react-native-async-storage/async-storage` library**」；
2. 迁移 = 「change your import from `@react-native-async-storage/async-storage` to `expo-sqlite/kv-store`」；
3. **同步 API 是一等公民**：`setItemSync()` / `getItemSync()` 与异步变体并存；
4. 🔴 **Included in Expo Go: Yes**。

第 4 条是把 MMKV 判出局的其中一条（见决策 2）。

### 决策 2：MMKV 否决

`react-native-mmkv@4.3.2` 的判据①～⑤**全过**（FINDINGS §3.1 逐条）。否决不建立在它不好用上，而在**它被决策 1 的候选在每一条准入轴上支配**：

| 轴 | MMKV v4 | `expo-sqlite/kv-store` |
| -- | -- | -- |
| 判据⑥ | 🔴 **③态 ×2** —— `react-native-mmkv` 与其**硬 peer** `react-native-nitro-modules` 在矩阵里双双零收录 | ✅ **①态** |
| 新增原生包 | **2 个**，且本仓由此成为 **Nitro 的首个使用者**，多跟一条 `0.x` 版本线（近三月 7 版，minor 即可 breaking） | 1 个 Expo 一方模块 |
| Expo Go | 🔴 **整条失效**——`package.json` 的 `start:go` 与 `README.md` §A「Expo Go 跑公共行情屏」，而 storage 在 boot 路径上（`RootLayout.tsx:54-58` 模块级） | ✅ Included in Expo Go |
| 迁移 | 官方有 `MIGRATE_FROM_ASYNC_STORAGE.md`，但与本仓的 zustand `skipHydration` + 两道 Provider 门**五条不匹配**（FINDINGS §8.2） | 改 import 路径 |
| 同步 API | ✅ | ✅ |
| 判据④ | ✅ 过，但 🟠 距上次发版 2.5 个月，`#1083` / `#1081` 已合未发 | ✅ 跟 SDK |

**性能不参与举证**：MMKV README 的「~30x faster than AsyncStorage」出自第三方 benchmark 仓库（`mrousavy/StorageBenchmark`，iPhone 11 Pro），按 SIGLA-606 的证据标准「**性能类主张必须附本仓实测数字，不接受引用第三方 benchmark**」**不作论据**。本 ADR 对三个候选**一个性能数字都没有**，见 Consequences。

### 决策 3：同步 API 只在一处用，不为同步去动跨 context 与第三方契约

9 个 adapter 里**只有 3 个**在类型上已能吃同步（`TradeSettingsStorage` / `MarketSelectorStorage` / `LocalKeySetStorage` 都是 `MaybePromise`），其余 6 个硬 `Promise`，其中两个动不了或不该动：

- 🔒 `packages/shared-kernel/src/hl-acl/order-book/HlOrderBook.types.ts:41-42`（`HlBookGroupingPreferenceStore`）是**跨 context 契约、两壳共用**；
- 🔒 Reown 的 `Storage` 接口**全 Promise 且是第三方给死的**，改不了。

⇒ **裁定**：迁移时 **8 个 adapter 只改 import 路径、签名一律不动**；**只有** `AccountActivityPreferenceStorage`（`useAccountActivityPreferences.ts:24-27`）改成 `MaybePromise` 并用 `getItemSync()` 喂 React Query 的同步 `initialData`，修掉背景里那条「先发一次参数错的 HL fills 请求」。

🔴 该契约的**解析规则住在 `contexts/portfolio`**（两壳共用，web 侧接 `localStorage` 本就是同步的）⇒ 改签名对 web 壳是放宽不是破坏，但 blast radius 含 web，实现票要一并验。

**其余「无门」面明确不动**：盘口 grouping（跨 context 契约）· K 线偏好（`KlineChart.tsx:211` 是 `return null` 空白不是错值）· K 线画线（喂给 WebView，宿主本身异步，收益最小）。

### 决策 4：敏感数据分界不变

🔒 **`expo-secure-store` 名下的一切（当前 = `agentKeyStore.ts` 的 secp256k1 agent 私钥）永不迁进 KV storage。** 不论 MMKV 的 `encryptionKey` 还是 SQLite，都不构成 iOS Keychain / Android Keystore 的等价替代——SecureStore 的密钥由 OS 安全硬件托管，KV 层的密钥由应用自己拿在 JS 里。

MMKV README 与 Tencent MMKV wiki 均逐字写明「**By default MMKV stores all key values in plain text on file, relying on iOS's sandbox**」，且 **MMKV 自己不存也不管这把 key**。由此推出的三条使 `encryptionKey` 不可能成为替代：密钥本身得先有地方放（回到 SecureStore）· 若从 SecureStore 取则 `createMMKV()` 要等异步、同步性当场失效 · Web 端直接 `throw`。

这条与本决策选了哪个后端无关，**独立成立**。

## Consequences

### 复核触发条件

1. **`expo-sqlite` 脱离矩阵或版本不再对齐** ⇒ 判据⑥ 由①态转②/③态，按 SIGLA-620 登记。
2. **出现第二处必须同步读的面** ⇒ 决策 3 的「只改一处签名」重议；候选不重开，直接扩大 `getItemSync()` 的使用面。
3. **实测发现 SQLite 后端在本仓 boot 路径上慢于 AsyncStorage** ⇒ 重开。本 ADR 无任何性能数字，这条是**可证伪的**（补法见下）。
4. **MMKV / Nitro 进入 Expo 兼容矩阵** ⇒ 决策 2 的最大一条不对称消失，可重开——但 Expo Go 与「多跟一条 `0.x` 线」两条仍在。

### 🔴 已认的成本与风险

- **数据迁移 = 换底座**。`expo-sqlite/kv-store` 的后端是 SQLite，AsyncStorage 是它自己的后端 ⇒ **老数据读不到**。Expo 官方只说 API drop-in，**没有说数据自动带过去**。本仓的依据是 SIGLA-620 记录的大佬原话「**项目未上线**」⇒ 迁移成本按 0 认。🔴 **这是假设不是实测**：若其实已有真实用户，不迁移 = 丢本地偏好 **+ 丢 WalletConnect 会话**（`reownStorage.ts` 是 ADR-0058 的跨启动 autoReconnect 依赖）。实现票 AC-0 必须先向大佬确认这条前提，**确认不了就不要开工**。
- **测试面**：6 个测试文件 `vi.mock` 了 async-storage 说明符，要改写。本仓是 **vitest + jsdom** 且已有 111 个文件手写 `vi.mock("react-native")` ⇒ `expo-sqlite/kv-store` 在本仓测试环境下的 mock 形态**未验**。
- **性能零实测**。本 ADR 对 AsyncStorage / MMKV / kv-store 三者**一个本仓数字都没有**。补法（零新增工具）：包体积走 SIGLA-609 的 Atlas 口径对 Android `20,176,183 B` / iOS `19,995,136 B` 取差；冷启动走 [SIGLA-632](https://linear.app/forsigner/issue/SIGLA-632) 的 `expo-observe` 四指标。🔴 **boot spinner 时长要与** `fontsLoaded` **分别打点**，否则 storage 的改善会被字体装载掩盖。
- **Android 侧一切留白**（SIGLA-609 §4.4 大佬裁定）⇒ 本 ADR 的任何主张不得建立在「低端 Android 兑现最明显」上。
- **同步 hydration 会改变副作用时序**（FINDINGS §11-8）：`localeStore.ts:38` 的 `activateMobileLocale(locale)` 等会提前到模块求值期。本 ADR 的决策 3 把同步面收窄到一处，**这条风险随之收窄到那一处**，但实现票仍要核。

### 本题挖出、与选型正交的一条既存缺陷

🔴 `apps/mobile/src/platform/auth/reownStorage.ts:18,21-22` 的 `getKeys()` / `getEntries()` 今天返回的是 **AsyncStorage 全库键与全库值**——把 `sigla.mobile.theme` / `sigla-trade-settings` / favorites / K 线偏好与画线**全部交给第三方 AppKit SDK**。这是**已存在**的跨域泄漏面，与换不换底座无关（换后若不用独立实例仍然如此）。已单独开票，见下。

### 实现票

| 票 | 范围 |
| -- | -- |
| [SIGLA-667](https://linear.app/forsigner/issue/SIGLA-667) **A** | AsyncStorage → `expo-sqlite/kv-store`：9 个 adapter 改 import、8 个签名不动 + `AccountActivityPreferenceStorage` 改 `MaybePromise` 并接 `getItemSync()` 同步 `initialData`、6 个测试文件 mock 改写、AsyncStorage 依赖删除。🔴 **AC-0 = 先确认「不做数据迁移」的前提，确认不了就不要开工** |
| [SIGLA-668](https://linear.app/forsigner/issue/SIGLA-668) **B** | `reownStorage` 的全库键泄漏面收窄（独立实例 / key 前缀），与 A 正交 |

### 落地补记（SIGLA-816，2026-11-03）：连接配置收成单门

本 ADR 定底座时没有讨论 SQLite 连接配置。`expo-sqlite/kv-store@58.0.14` 的默认实例不给任何 PRAGMA，也就是 rollback journal 加 `busy_timeout = 0`。这种配置下，只要库上还有第二条连接拿着锁，写操作就会立刻报 `SQLiteErrorException: Error code 5: database is locked`。2026-09-21 和 2026-10-08 两次在设备上观察到的就是这个报错。

- **第二条连接从哪来**（读上游源码确认，`ios/SQLiteModule.swift` / `src/Storage.ts`）：原生层按「路径 + 打开参数」缓存连接，同参数打开时 `useNewConnection` 默认 false，复用同一条连接，所以 kv-store 平常只有一条连接。例外有两个。① `withExclusiveTransactionAsync` 每次都会新开一条连接，`setItem(key, fn)`、`multiSet`、`multiRemove`、`mergeItem` 都会走到它。② JS reload 时，`willDestroy` 关库失败会吞掉错误，旧连接因此泄漏。② 只出现在 dev。
- **裁定**：全壳只从 `apps/mobile/src/platform/storage/kvStore.ts` 拿 `kvStore`。这个门在任何读写之前，用同名、同参数（默认参数）打开 `ExpoSQLiteStorage`，拿到的就是 kv-store 之后会复用的那条缓存连接，然后在上面设 `busy_timeout = 3000` 并切 `journal_mode = WAL`。ESLint `KV_STORE_SINGLE_DOOR_BANS` 在 `src/**` 非测试文件里禁止直接 import `expo-sqlite/kv-store` 和 `expo-sqlite`。
- **没有选 JS 单连接写队列**：kv-store 平常本来就只有一条连接，JS 层排队治不到「另一条连接拿着锁」这一类问题。WAL 让读写互不阻塞，busy_timeout 让写写冲突先等待，这两项是 SQLite 官方针对多连接并发的标准配置。
- **实测**（iPhone 17e 模拟器，dev client）：修复前，库文件 `journal_mode=delete`；首装冷启加 3 次 JS reload，没有出现 `database is locked`，原症状在本次基线里没有复现。修复后，同样 3 次 reload，库文件变为 `journal_mode=wal`，`-wal` / `-shm` 文件正在写入，也没有出现 `database is locked` 或 `[kv-store]` 告警。
- **复核条件**：上游 kv-store 开放连接配置或自带 WAL / busy_timeout 时，删掉门里的 PRAGMA，保留单门。
