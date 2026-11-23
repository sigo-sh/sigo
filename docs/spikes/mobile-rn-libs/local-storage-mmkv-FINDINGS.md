# 本地存储：MMKV 替换 AsyncStorage 的收益与迁移路径 — FINDINGS（SIGLA-611）

> **票面问题**：`apps/mobile` 的 AsyncStorage 该不该换成 `react-native-mmkv`？
> **硬约束**：票面写「Expo SDK 54」**已过期**。本文一律按**实测基线 Expo SDK 57 / RN 0.86.3 / React 19.2.3 / New Arch 已开 / Hermes / 纯 CNG（`ios/` 已 gitignore、零 patches、零自写 config plugin）/ pnpm `node-linker=hoisted` / EAS** 判。
> **判据⑥ 用 SIGLA-620 改写后的三态措辞**，不用票面旧版。
> **性能边界**（SIGLA-609 已裁）：本票不挂 609，性能主张要么自带 micro-bench，要么明说「待实测」；**不引第三方 benchmark**（含 MMKV README 那张图，只能标注为「官方宣称」）。
> **采集日期**：2026-09-11 ｜ **采集 commit**：`ebf55cdfc`（develop，工作区有 2 个已跟踪文件被修改）
> **边界**：本文只摆事实与引证，**不做「引不引」的裁决**——裁决归后续 wayfinder grilling 会话。

---

## 1. 结论摘要（事实，不含裁决）

| # | 轴 | 事实状态 |
|---|---|---|
| 1 | **版本** | npm `latest = 4.3.2`（2026-06-22）；GitHub 仓库 2026-08-29 迁到 `margelo/react-native-mmkv` 组织，`pushed_at = 2026-09-03`，未 archive，MIT |
| 2 | **V4 = Nitro Module** | 4.x 硬依赖 peer `react-native-nitro-modules`（`latest 0.37.1` / 2026-08-27）。**本仓当前零 Nitro**（`pnpm-lock.yaml` 零匹配）⇒ 引 MMKV = 同时引入两个新原生包 |
| 3 | **判据⑥** | 🔴 **第③态「矩阵无收录」**——`node_modules/expo/bundledNativeModules.json`（expo 57.0.21，123 条）对 `mmkv` / `nitro` **零收录**。现役 `@react-native-async-storage/async-storage` 是矩阵 `2.2.0` × 实装 `2.2.0`，**第①态完全对齐** |
| 4 | **判据①～⑤** | ① New Arch：RN Directory 标 `newArchitecture: true`，V4 文档写「thanks to Nitro 也向后兼容 old arch」→ **过**；② 无 config plugin 也不需要（纯 autolinking，4.3.2 tarball 内**无** `app.plugin.js`）→ **过**；③ iOS + Android + Web 三端 → **过**；④ 近 12 个月持续发版 + 近两周有 commit → **过**；⑤ 可退出（9 个 adapter 文件，seam 已就位）→ **过** |
| 5 | **调试路径** | MMKV README 列的唯一 caveat「remote debugging (Chrome) 不再可能」在本仓**已失效**——RN 官方：Remote JavaScript Debugging **已于 RN 0.79 移除**，本仓 0.86.3。README 推荐的替代 Flipper 本身也已于 RN 0.74 从模板移除。当前调试面是 React Native DevTools，**不受 JSI 同步调用影响** |
| 6 | **Expo Go** | 🔴 **会破**。`package.json` 的 `start:go`（`expo start`）与 `README.md` §A 的「Expo Go 跑公共行情屏」路径失效——MMKV 含原生代码、不在 Expo Go 内置集、RN Directory 无 Expo Go 标记，而本仓 storage 在 **boot 路径**上（`RootLayout.tsx:54-58` 模块级） |
| 7 | **测试环境** | MMKV 自带 Jest/Vitest 自动 mock（`isTest()` 探 `VITEST_WORKER_ID`）。但 `createMMKV.ts` 在**模块顶层** import `react-native` 与 `react-native-nitro-modules`，本仓 vitest 是 jsdom 且已有 **111 个测试文件** `vi.mock("react-native")`；6 个测试文件直接 `vi.mock` async-storage 说明符 ⇒ 需改写。**是否一装就绿：待实测** |
| 8 | **盘点实数** | 🔴 **不是 14 处**。见 §5：**9 个非测试 import 点 / 15 处非 import 引用 / 24 条引用行**；含测试共 **15 个文件**引用该说明符 |
| 9 | **「一帧闪烁」** | 🔴 **票面前提与实现不符**：本仓**没有闪烁**，因为 `MobileBootstrapProvider` 是一道 **boot spinner 门**（locale / tradeSettings / marketSelector / theme / fonts 五条全 true 才放行）。同步 API 消掉的是**门的等待时长**，**不是闪烁**。而门里的 `fontsLoaded`（`expo-font`）与存储无关 ⇒ **spinner 不会消失** |
| 10 | **真正无门的那一处** | `useAccountActivityPreferences`（React Query，`query.data ?? DEFAULT`）——`HistoryScreen.tsx:111` / `useOpenOrdersProjection.ts:47` 首帧渲染默认偏好；且 `HistoryScreen.tsx:117` 的 `aggregateFills` **真实改变 HL fills 读取**，等于可能先发一次参数错的请求 |
| 11 | **🔒 敏感分界** | `expo-secure-store` 存的是 **secp256k1 agent 私钥**（`agentKeyStore.ts:13-65`），iOS Keychain / Android Keystore + `WHEN_UNLOCKED_THIS_DEVICE_ONLY`。**绝不迁 MMKV**。MMKV 的 `encryptionKey` **不改变这条结论**——官方明写「默认明文存盘、靠沙箱保护」，且**密钥由开发者自管、MMKV 不存不管**，key 必须以 JS 值传入 ⇒ 非 Keychain/Keystore 等价物 |
| 12 | **迁移路径** | 官方有一份 `docs/MIGRATE_FROM_ASYNC_STORAGE.md`（一次性 `getAllKeys` 遍历 + `hasMigratedFromAsyncStorage` 标志位 + 逐 key `removeItem`）。**它与本仓的 zustand `skipHydration` + 两道 Provider 门不直接兼容**，见 §8 |
| 13 | **性能** | 🔴 **本票不自带 micro-bench，全部标「待实测」**。包体积 JS 侧可现查（§9.1）；冷启动 / 读写延迟需 Release 构建 + 真机，归 SIGLA-632（未开工）。Android 运行时基线大佬已裁留白 |

---

## 2. 版本与维护活跃度（2026-09-11 现查）

### 2.1 `react-native-mmkv`

| 项 | 值 | 来源 |
|---|---|---|
| npm `latest` | **4.3.2**，发布 **2026-06-22T08:27:45Z** | `npm view react-native-mmkv` |
| npm `beta` | `4.0.0-beta.12`（2025-09-26，已被 4.0.0 正式版取代） | 同上 |
| license | MIT | 同上 |
| peerDependencies | `{ react: "*", react-native: "*", react-native-nitro-modules: "*" }` | `npm view react-native-mmkv@4.3.2` |
| dependencies | **无**（零运行时 npm 依赖） | 同上 |
| GitHub | 🔴 **已迁到 `margelo/react-native-mmkv`**（原 `mrousavy/…` 走 301 重定向） | `api.github.com/repositories/341816758` |
| stars / open issues | 8,500 / 19（其中 issue 4 条、其余为 PR） | 同上 |
| `pushed_at` | **2026-09-03T04:42:38Z** | 同上 |
| archived | `false` | 同上 |

**近 12 个月发版节奏**（判据④ 的证据，`npm view … time`）：

| 版本 | 日期 |
|---|---|
| 4.0.0 | 2025-10-20 |
| 4.0.1 | 2025-11-18 |
| 4.1.0 | 2025-12-04 |
| 4.1.1 | 2026-01-07 |
| 4.1.2 | 2026-01-28 |
| 4.2.0 | 2026-03-04 |
| 4.3.0 | 2026-03-20 |
| 4.3.1 | 2026-04-07 |
| **4.3.2** | **2026-06-22** |

**近期 commit**（`api.github.com/repositories/341816758/commits`）：

```
2026-08-29  chore: Update links after move to margelo org (#1087)
2026-08-23  chore: Run CI on iOS 26 (#1085)
2026-08-23  feat: Upgrade `MMKVCore` to 2.4.2 on iOS (#1081)
2026-08-20  fix: Mark react-native-nitro-modules peer dependency as optional (#1083)
2026-06-22  chore: release 4.3.2
2026-06-22  feat: Bump MMKV Core fork to add support for react-native 87 (#1074)
2026-06-04  feat: Add `checkContentChanged()` and reactively listen to it in hooks (#1071)
2026-06-04  feat: Add `recoveryStrategy` config option (#1066)
```

⚠️ **两条与「装哪个版本」直接相关的未发版 commit**：
- `#1083`（2026-08-20）把 `react-native-nitro-modules` peer 标为 **optional** —— **尚未进 4.3.2**，故今天装 4.3.2 必须显式装 nitro（`pnpm` 会对缺失 peer 报 warning）。
- `#1074`（2026-06-22）已进 4.3.2，声明支持到 **react-native 0.87**；本仓 0.86.3 在其内。

🔴 **唯一 open 的功能性 bug**：[#1082](https://github.com/margelo/react-native-mmkv/issues/1082)（2026-08-02，仍 open）——「`deleteMMKV()` crashes on next foreground: AppState listener still calls `checkContentChanged()`」。本仓若不调 `deleteMMKV()` 则不触发，但它证明 4.3.x 的 AppState listener 生命周期有已知缺陷。

### 2.2 `react-native-nitro-modules`（V4 的硬前置）

| 项 | 值 |
|---|---|
| npm `latest` | **0.37.1**，发布 **2026-08-27T09:45:20Z** |
| license | MIT |
| peerDependencies | `{ react: "*", react-native: "*" }` |
| 仓库 | `github.com/margelo/nitro` |
| 近期发版 | 0.36.0（2026-06-30）→ 0.36.5（2026-07-31）→ 0.37.0（2026-08-20）→ 0.37.1（2026-08-27） |

🔴 **版本号仍是 `0.x`**——按语义化版本，minor 升级即可含 breaking change，且近三个月发了 7 个版本。这是一条与「稳定底座」相反方向的事实。

**Nitro 官方最低要求**（<https://nitro.margelo.com/docs/minimum-requirements>）：

| 项 | 要求 | 本仓基线 |
|---|---|---|
| react-native | **0.75 或更高** | 0.86.3 ✅ |
| Xcode | **16.4 或更高** | 未核（CNG，`ios/` 不入库） |
| Swift | **5.9 或更高** | 未核 |
| Android `compileSdkVersion` | **34 或更高** | 未核（`android/` 未生成） |
| Android `ndkVersion` | **27 或更高** | 未核 |

本仓 `ios/Podfile:19` 的 deployment target 是 `15.1`（CNG 生成、gitignore）。Nitro 的 Xcode / Swift / NDK 要求是**构建工具链**下限而非运行时下限；**本轮未在本仓实测**，列入 §11。

### 2.3 现役 `@react-native-async-storage/async-storage` 的对照事实

| 项 | 值 |
|---|---|
| 本仓实装 | `2.2.0`（`apps/mobile/package.json:49`，精确钉版无 `^`/`~`） |
| SDK 57 矩阵 pin | `2.2.0`（`node_modules/expo/bundledNativeModules.json:7`）⇒ **判据⑥ 第①态，完全对齐** |
| npm `latest` | **3.1.1**（2026-05-29） |
| 3.x 线首发 | 3.0.0（2026-02-23） |

🔴 这是 SIGLA-620 那条 Sentry 事实的**镜像**：现役依赖在矩阵里完全对齐（第①态零举证），但**上游主线已走到 3.x**，矩阵钉的是落后一个 major 的 2.2.0。换言之，「留着 AsyncStorage」在判据⑥ 上零成本，在判据④ 上则是「跟着 Expo 矩阵滞后」。

---

## 3. 逐条过准入六判据

判据⑥ 用 **SIGLA-620 改写后的三态措辞**（原文）：

> **⑥ 该库不得成为升 Expo SDK 的单点阻塞。** Expo 矩阵 pin 是**证据**，不是规则。按三态分别处理：① 在矩阵内且版本对齐 → 直接过；② 在矩阵内但故意脱钉 → 登记 `expo.install.exclude` + 脱钉理由 + 复核触发条件；③ 矩阵无收录 → 由判据 ①②④ **独立举证** + 登记复核触发条件。

### 3.1 对照表

| 判据 | `react-native-mmkv@4.3.2` | `react-native-nitro-modules@0.37.1` |
|---|---|---|
| **① New Architecture 官方支持** | ✅ RN Directory `newArchitecture: true`；README 写「Uses **JSI** and **C++ NitroModules** instead of the "old" Bridge」；V4 升级指南另写「**Backwards compatible for old architecture** again thanks to Nitro」 | ✅ Nitro 官方文档：Hybrid Objects 建在 `jsi::NativeState` 上（New Arch 路径）；同时可运行在任何用 JSI 的环境 |
| **② config plugin 可用或纯 JS** | ✅ **不需要 config plugin**。README 的 Expo 安装是 `npx expo install react-native-mmkv react-native-nitro-modules` + `npx expo prebuild`，靠 `react-native.config.js` 的 CLI autolinking。🔴 **4.3.2 的 tarball 里没有 `app.plugin.js`**（`files` 数组声明了它，但实际文件不存在——实测 `npm pack react-native-mmkv@4.3.2` 后 `ls package/app.plugin.js` = No such file） | ✅ 同为 autolinking 原生包 |
| **③ iOS + Android 双端对等** | ✅ RN Directory `ios/android/web = true/true/true`；README 有独立的 Web 实现（`src/createMMKV/createMMKV.web.ts`，落 `localStorage`，且**明写 Web 不支持 `encryptionKey` 与 `path`**）。平台差异：iOS 独有 `AppGroupIdentifier`（Info.plist）与 `$MMKVLogLevel`（Podfile）；Android 独有 `MMKV_logLevel`（gradle.properties） | ✅ 双端 |
| **④ 近 12 个月有维护活动** | ✅ 9 次发版（2025-10-20 ~ 2026-06-22）+ 最近 commit 2026-08-29。但**距上次发版已 2 个半月**，且 `#1083`（peer optional）等修复未发版 | ✅ 极活跃（三个月 7 版）；但版本号仍 `0.x` |
| **⑤ 可退出** | ✅ 替换成本能估：本仓 storage 全部走 **9 个 adapter 文件**（§5），且 7 处的签名是注入式 seam（默认参数 = `AsyncStorage`）。退出 = 把默认参数换回去 + 一次反向数据迁移 | ✅ 随 MMKV 一起进出 |
| **⑥（620 三态）** | 🔴 **第③态：矩阵无收录**。`node_modules/expo/bundledNativeModules.json`（expo `57.0.21`，共 **123** 条）对 `mmkv` **零匹配** | 🔴 **第③态：矩阵无收录**，对 `nitro` 同样零匹配 |

### 3.2 判据⑥ 第③态要求的「独立举证 + 登记复核触发条件」

按 620 的条文，第③态要由 ①②④ 独立举证——上表 ①②④ 三条对两个包**均过**。条文还要求**登记复核触发条件**。

🔴 **事实订正**：SIGLA-620 的裁决表写「`apps/mobile/package.json` → `expo.install.exclude`（本仓当前**无** `expo` 字段，本票的实现票首次创建）」。**该字段今天已存在**：

```jsonc
// apps/mobile/package.json:115-120
"expo": {
  "install": {
    "exclude": [
      "typescript"
    ]
  }
}
```

但要注意条文本身：`expo.install.exclude` 是给**第②态（矩阵内脱钉）**用的登记位置；对第③态，`expo install` 本来就不会改写非矩阵包的版本，**往 exclude 里写 mmkv 没有机器效果**。第③态的「登记」当前**在本仓没有载体**——620 只说「同样登记复核触发条件」，没定登记在哪。这是一个**条文留白**，见 §11。

---

## 4. 调试路径与测试环境

### 4.1 MMKV 自己列的两条 Limitation（README 原文）

> - react-native-mmkv V4 requires react-native 0.76 or higher.
> - Since react-native-mmkv uses JSI for synchronous native method invocations, remote debugging (e.g. with Chrome) is no longer possible. Instead, you should use [Flipper](https://fbflipper.com) or [React DevTools](https://react.dev/learn/react-developer-tools).

**逐条对本仓核**：

| README 说的 | 本仓事实 |
|---|---|
| 要求 RN ≥ 0.76 | 本仓 **0.86.3**（`apps/mobile/package.json`）✅ |
| 「remote debugging (Chrome) 不再可能」 | 🔴 **这条 caveat 已失效**。RN 官方 `other-debugging-methods` 原文：**"Remote JavaScript Debugging has been removed as of React Native 0.79."** 本仓 0.86.3 ⇒ 这条路径**早已不存在**，MMKV 拿不走本仓还有的东西 |
| 「改用 Flipper」 | 🔴 **建议本身过期**。Flipper 的原生集成在 **RN 0.73 弃用、0.74 从模板移除**。当前 RN 官方调试面是 **React Native DevTools**（内建，Dev Menu「Open DevTools」或 CLI 按 `j`） |
| React DevTools | ✅ 已整合进 React Native DevTools 的 Components / Profiler 面板 |

⇒ **净结论（事实）**：在 RN 0.86.3 基线上，MMKV 的 JSI 同步调用**不再有已知的调试路径代价**。React Native DevTools（CDP over Hermes）不依赖被 MMKV 破坏的那条 remote-JS 通道。MMKV 另提供两个可选调试集成：`@rozenite/mmkv-plugin`、`reactotron-react-native-mmkv`（均非必须）。

### 4.2 Expo Go —— 🔴 这条会真的破

Expo 官方 `using-libraries` 原文：

> "Expo Go is a playground for students and learners to quickly try out React Native. It does not include all of the native code required to support every library."

含原生代码的库与 Expo Go 不兼容，除非在 React Native Directory 上带 Expo Go 标记。**实测 RN Directory API：`react-native-mmkv` 的 `expoGo` 字段为空**（对照：`ios/android/web` 均为 `true`）。矩阵（`bundledNativeModules.json`）也无收录。

本仓**仍保留 Expo Go 路径**：

- `apps/mobile/package.json` → `"start:go": "expo start"`
- `apps/mobile/README.md` §A「Expo Go（公共行情屏，最快）」：「市场列表 / 行情详情（盘口·成交）无自定义原生模块 → Expo Go 即可」

🔴 **MMKV 会把这条路径整个打掉，而不只是打掉某几屏**——因为 storage 在 **boot 路径**上：

```
apps/mobile/src/boot/RootLayout.tsx:54   void configureTradeSettingsStorage(mobileTradeSettingsStorage);
apps/mobile/src/boot/RootLayout.tsx:55   void configureMarketSelectorPreferencesStorage(mobileTradeSettingsStorage);
apps/mobile/src/boot/RootLayout.tsx:58   void startMobileThemeRuntime();
```

这三行是**模块级**语句，在任何屏挂载前求值；`localeStore.ts:21-43` 的 `persist` 同样在模块求值时 hydrate。故 `createMMKV()` 在 Expo Go 里拿不到原生模块 ⇒ **启动即失败**，不是「某屏不可用」。

（注：纯 CNG 是本仓的有利条件——README §B 的 dev client 路径、`pnpm ios` / `ios:build`、EAS 云构建都走 prebuild，**不需要手改 `Podfile` / `MainApplication.kt`**，MMKV 的 autolinking 自动生效。CNG 消掉的正是「手改原生工程」这一类常见坑；它**消不掉** Expo Go 这一条。）

### 4.3 测试环境（本仓是 vitest + jsdom）

MMKV README：

> "A mocked MMKV instance is automatically used when testing with Jest or Vitest, so you will be able to use `createMMKV()` as per normal in your tests."

**实测该自动 mock 的判定逻辑**（`npm pack react-native-mmkv@4.3.2` → `package/src/isTest.ts`）：

```ts
export function isTest(): boolean {
  if (global.process == null) return false
  return (
    process.env.JEST_WORKER_ID != null || process.env.VITEST_WORKER_ID != null
  )
}
```

`package/src/createMMKV/createMMKV.ts` 的前几行：

```ts
import { Platform } from 'react-native'
...
import { getMMKVFactory, getPlatformContext } from '../getMMKVFactory'

export function createMMKV(configuration?: Configuration): MMKV {
  if (isTest()) {
    return createMockMMKV(configuration)   // 内存 Map，非持久
  }
  ...
}
```

而 `package/src/getMMKVFactory.ts` 第一行是 `import { NitroModules } from 'react-native-nitro-modules'`。

**对本仓的三条后果（全部需实现票验证，本轮未实测）**：

1. 自动 mock 走的是 `isTest()` 的**运行时**分支，但 `react-native` 与 `react-native-nitro-modules` 是**模块顶层 import**，无论是否测试环境都会被求值。本仓 vitest 是 **jsdom** 环境（`tooling/vitest-config/index.mjs:53`），且仓内已有 **111 个测试文件**写了 `vi.mock("react-native")`——说明裸 import `react-native` 在本环境下不能天然工作。
2. 现有 **6 个测试文件**直接 `vi.mock("@react-native-async-storage/async-storage", …)` 并对 mock 的 `setItem` / `getItem` 做断言：
   - `src/platform/theme/themeRuntime.test.ts:24`
   - `src/platform/trade-settings/mobileTradeSettingsStorage.test.tsx:37`
   - `src/screens/chart/kline/KlineChart.test.tsx:36`
   - `src/screens/chart/kline/runtime-bridge/KlineChart.drawings.test.tsx:35`
   - `src/screens/chart/kline/runtime-bridge/KlineChart.preferences.integration.test.tsx:33`
   - `src/screens/chart/kline/runtime-bridge/KlineChart.readout.integration.test.tsx:37`

   MMKV 的自动 mock 是**内存 Map，不可被外部断言**（`createMockMMKV.ts` 内部闭包），所以这 6 个文件的断言方式要改写，不是改个 import 就完。
3. 另有 2 个测试文件走**注入**而非 `vi.mock`（`useAccountActivityPreferences.test.tsx`、`scopedFavoritesStorage.test.ts`），这两个**不受影响**——它们已经是「传一个 memory storage 进去」的形态。这也是 §3 判据⑤「可退出」的正面证据。

---

## 5. 仓内 AsyncStorage 盘点（🔴 实数订正）

### 5.1 实数

SIGLA-606 现状表写「AsyncStorage **14 处**」。**本轮实测对不上任何一种口径**，逐种口径给数：

| 口径 | 实数 | 命令 |
|---|---|---|
| 非测试源码里的 `import AsyncStorage from "…"` | **9** | `grep -rn 'from "@react-native-async-storage/async-storage"' apps/mobile/src \| grep -v '\.test\.'` |
| 非测试源码里对 `AsyncStorage` 标识符的**非 import** 引用 | **15** | 同上，去掉 import 行 |
| 非测试源码里的 `AsyncStorage` 引用行合计 | **24** | 9 + 15 |
| 引用该说明符的文件数（含测试） | **15**（9 非测试 + 6 测试 `vi.mock`） | `grep -rln … \| wc -l` |
| 全仓（含 `package.json` 与注释）出现处 | **17** | 见 §12 |

**14 都不是其中任何一个**。本文以「**9 个非测试 import 点 / 15 处非 import 引用**」为准。

### 5.2 三分类逐条（`file:line`）

#### 类 A · zustand persist（3 个 adapter 文件 → 4 个 store）

| # | adapter | `file:line` | 接到哪个 store | persist 配置 |
|---|---|---|---|---|
| A1 | `localeStore` 自持 | `apps/mobile/src/platform/i18n/localeStore.ts:1,33` | `useMobileLocaleStore` | `createJSONStorage(() => AsyncStorage)`；**无 `skipHydration`** ⇒ 建 store 时即 hydrate；`onRehydrateStorage` 置 `hydrated: true`（`:35-40`） |
| A2 | `mobileTradeSettingsStorage` | `apps/mobile/src/platform/trade-settings/mobileTradeSettingsStorage.ts:1,7` | `tradeSettingsStore`（`packages/trade-settings/src/store/tradeSettingsStore.ts:132-155`） | `skipHydration: true`（`:144`）+ 壳侧 `configureTradeSettingsStorage` `await persist.rehydrate()`（`:158-164`） |
| A3 | 同 A2 | 同上 | `useMarketSelectorPreferencesStore`（`packages/trade-settings/src/market-selector/marketSelectorStore.ts:41-44`） | **不用 persist middleware**，自写 hydration；`configureMarketSelectorPreferencesStorage` 显式 `isPromiseLike` 分叉（`:87-93`） |
| A4 | `createScopedFavoritesStorage` | `apps/mobile/src/platform/favorites/scopedFavoritesStorage.ts:1,14` | `coinFavoritesStore` / `spotFavoritesStore`（经 `packages/shared-kernel/src/storage/createLocalKeySetStore.ts:49-83`） | `skipHydration: true`（`:70`）+ `configureLocalKeySetStorage` `await rehydrate()`（`:77-83`）；按 network 物理分桶 `sigla:favorites:<network>:` |

#### 类 B · 偏好项（非 zustand）

| # | 文件 | `file:line` | 键 | 消费方 / 门 |
|---|---|---|---|---|
| B1 | 主题偏好 | `apps/mobile/src/platform/theme/themeRuntime.ts:9,45,73` | `sigla.mobile.theme` | `startMobileThemeRuntime()` 在 `RootLayout.tsx:58` 模块级起跑；`markThemeHydrated` 在 `finally`（`:85`）⇒ 进 boot 门 |
| B2 | 盘口 grouping | `apps/mobile/src/platform/order-book/mobileOrderBookPreferences.ts:1,12` | 由 shared-kernel 给 key | `MobileRuntimeProviders.tsx:19` 创建；被 `packages/shared-kernel/src/hl-acl/order-book/HlOrderBook.ts:210` `await loadGrouping(...)` 消费。🔴 seam 类型**硬编码 Promise**：`HlOrderBook.types.ts:41-42` |
| B3 | 账户活动偏好 | `apps/mobile/src/platform/account-activity/useAccountActivityPreferences.ts:9,55` | `sigla-account-activity-preferences-v1`（`contexts/portfolio/…/accountActivityPreferences.ts:30`） | 🔴 **无门**。React Query，`preferences = query.data ?? DEFAULT_…`（`:73`）。消费方：`src/screens/history/HistoryScreen.tsx:111`、`src/screens/trade/useOpenOrdersProjection.ts:47` |
| B4 | K 线图表偏好 | `apps/mobile/src/screens/chart/kline/preferences/mobileChartPreferences.ts:1,80` | `sigla:mobile:chart-preferences:v1`（`:14`，payload 内另有 `version: 2`） | `chartPreferencesController.ts:64-67` 异步 hydrate；门在 `KlineChart.tsx:211` `if (!preferencesState.isHydrated) return null` |

#### 类 C · 缓存 / 第三方库托管的会话态

| # | 文件 | `file:line` | 内容 | 备注 |
|---|---|---|---|---|
| C1 | Reown AppKit storage | `apps/mobile/src/platform/auth/reownStorage.ts:4,18,21,22,26,29,32` | WalletConnect 连接态 / 会话（跨启动 autoReconnect 依赖，ADR-0058） | 🔴 契约由第三方给死：`@reown/appkit-react-native` 的 `Storage` 接口**全 Promise**（`getKeys` / `getEntries` / `getItem` / `setItem` / `removeItem`）。同步 API 在此**零收益**。另注意 `getKeys()`（`:18`）与 `getEntries()`（`:21-22`）今天返回的是 **AsyncStorage 全库键**，把 `sigla.mobile.theme` / `sigla-trade-settings` / favorites 全都交给 AppKit——已存在的跨域泄漏面 |
| C2 | K 线画线 | `apps/mobile/src/screens/chart/kline/drawing-bridge/mobileChartDrawingStorage.ts:1,90` | 每（network, kind, identifier）一条 K 线画线序列化（`:80-87` 拼 key） | 唯一可能写入**大 payload** 的一处（画线集合无上限）；`useChartDrawingController.ts:24` 消费 |

### 5.3 seam 类型面（决定「换成同步 API」到底要改多少）

| seam 类型 | 定义处 | 是否已容纳同步 |
|---|---|---|
| `TradeSettingsStorage` | `packages/trade-settings/src/store/tradeSettingsStore.ts:71-75` | ✅ `string \| null \| Promise<string \| null>` |
| `MarketSelectorStorage` | `packages/trade-settings/src/market-selector/marketSelectorStorage.ts:6-10` | ✅ `MaybePromise<…>` |
| `LocalKeySetStorage`（favorites） | `packages/shared-kernel/src/storage/createLocalKeySetStore.ts:9-13` | ✅ 复用 zustand `StateStorage`（本身即 MaybePromise） |
| `MobileStringStorage`（favorites 壳侧） | `apps/mobile/src/platform/favorites/scopedFavoritesStorage.ts:5-9` | ❌ 硬 `Promise<…>` |
| `MobileOrderBookPreferenceStorage` | `apps/mobile/src/platform/order-book/mobileOrderBookPreferences.ts:5-8` | ❌ 硬 `Promise<…>` |
| `HlBookGroupingPreferenceStore` | `packages/shared-kernel/src/hl-acl/order-book/HlOrderBook.types.ts:41-42` | ❌ 硬 `Promise<…>`（跨 context 契约） |
| `AccountActivityPreferenceStorage` | `apps/mobile/src/platform/account-activity/useAccountActivityPreferences.ts:24-27` | ❌ 硬 `Promise<…>` |
| `MobileChartPreferencesStringStorage` / `…Storage` | `…/preferences/mobileChartPreferences.ts:28-36` | ❌ 硬 `Promise<…>` |
| `MobileDrawingStringStorage` / `MobileChartDrawingStorage` | `…/drawing-bridge/mobileChartDrawingStorage.ts:27-41` | ❌ 硬 `Promise<…>` |
| Reown `Storage` | `@reown/appkit-react-native`（第三方） | ❌ 不可改 |

⇒ **9 个 adapter 里，只有 3 个（A2/A3/A4 的公共 seam）在类型上已经能直接吃同步 storage**；其余 6 个要改签名才拿得到同步收益，其中 2 个在跨 context / 第三方契约上（`HlOrderBook.types.ts`、Reown `Storage`）。

---

## 6. 「同步 API 能否消掉 zustand persist 冷启动一帧闪烁」—— 逐条核实

### 6.1 机制先钉死：zustand 5.0.14 对同步 storage 确实走同步 hydration

本仓 zustand **5.0.14**（`apps/mobile/package.json:97` 声明 `^5.0.8`，`node_modules` 实装 5.0.14）。实测其 `persist` 实现：

```js
// node_modules/zustand/esm/middleware.mjs:305-329
const toThenable = (fn) => (input) => {
  try {
    const result = fn(input);
    if (result instanceof Promise) return result;      // 异步 → 交给 Promise 链
    return { then(onFulfilled) { return toThenable(onFulfilled)(result); }, catch(){ return this; } };
  } catch (e) { ... }
};
```

```js
// node_modules/zustand/esm/middleware.mjs:469-472
if (!options.skipHydration) { hydrate(); }
return stateFromStorage || configResult;
```

以及 `createJSONStorage` 对同步值不包 Promise：

```js
// node_modules/zustand/esm/middleware.mjs:294-298
const str = storage.getItem(name) ?? null;
if (str instanceof Promise) return str.then(parse);
return parse(str);
```

⇒ **机制上成立**：storage 返回非 Promise 时，整条 hydrate 链在 `persistImpl` 里**同步跑完**，`stateFromStorage` 在 store 创建返回值那一行就已是持久值，`hasHydrated()` 首帧即为 `true`。MMKV 官方也给了现成的 zustand 适配（`docs/WRAPPER_ZUSTAND_PERSIST_MIDDLEWARE.md`，`getItem` 走 `storage.getString(name) ?? null`，同步）。

### 6.2 但本仓今天**没有闪烁**——有的是一道 boot spinner 门

`apps/mobile/src/boot/MobileBootstrapProvider.tsx:33-45`：

```tsx
if (
  !localeHydrated ||
  !tradeSettingsHydrated ||
  !marketSelectorHydrated ||
  !themeHydrated ||
  !fontsLoaded
) {
  return (
    <View className="flex-1 items-center justify-center bg-bg">
      <ActivityIndicator color={colors.accent} />
    </View>
  );
}
```

注释写得很直白（`:27` / `:29-30`）：「主题偏好也进这道门：持久值读回前放行导航树，就会先以错误主题闪一帧」「字体是异步装载的，先放行会以系统 SF 渲染一帧再整屏跳字形」。

⇒ **票面假设的「一帧闪烁风险」在四个 store 上已经被这道门治掉了**，代价换成了 **boot spinner 的等待时长**。所以同步 API 在这四处买到的**不是消闪烁，是缩短 spinner**。

🔴 **而且 spinner 不会因为换 MMKV 就消失**——门的第五个条件 `fontsLoaded` 来自 `expo-font` 的 `useFonts`（`src/platform/theme/fonts.ts:48-62`，9 个字体 face），与 storage 完全无关。**MMKV 把门里 4/5 个条件变成首帧即真，第 5 个照旧异步。**

### 6.3 逐 store 判：同步 storage 之后各自会怎样

| store | 今天 | 换成同步 storage 后 | 是否首帧即 hydrated |
|---|---|---|---|
| `useMobileLocaleStore`（A1） | `persist` 无 `skipHydration`，模块求值时发异步读 | `createJSONStorage` 同步返回 ⇒ `onRehydrateStorage` 在**模块求值期**同步跑完 | ✅ 是 |
| `tradeSettingsStore`（A2） | `skipHydration:true`；`RootLayout.tsx:54` 模块级调 `configureTradeSettingsStorage` | `hydrate()` 链同步跑完，`onRehydrateStorage`（`:148-152`）同步置 `hydrated: true`；外层 `await` 只是多一个 microtask，不影响 store 状态 | ✅ 是 |
| `useMarketSelectorPreferencesStore`（A3） | 同上，`RootLayout.tsx:55` | `configureMarketSelectorPreferencesStorage` 的 `isPromiseLike` 分叉（`marketSelectorStore.ts:87-90`）直接走同步 `finishHydration` ——**这条路径是代码里已经写好的**，注释原文：「同步 localStorage 保持首帧前恢复，AsyncStorage 则返回 hydration promise」 | ✅ 是 |
| 主题（B1） | `startMobileThemeRuntime()` 是 `async`，`await AsyncStorage.getItem`（`themeRuntime.ts:73`） | 🟡 **仅换 storage 不够**：函数签名仍是 `async` 且有 `await`，`markThemeHydrated` 落在 `finally` ⇒ 至少推到一个 microtask。要首帧即真，须把 `:73` 改成同步读并把函数改成同步 | 🟡 需一并改写 |
| favorites（A4） | `MobileFavoritesProvider.tsx:11-23`：`useState(false)` + `useEffect` 里 `void hydrateMobileFavorites().finally(setHydrated)`，未完成时 `return null` | 🔴 **换 storage 完全不解决**——门是 **effect 驱动**的，首帧必然 `hydrated === false` 渲染 `null`。要消掉得改 Provider 本身（改成同步初始化或去掉这道门） | ❌ 否 |

### 6.4 真正「首帧看到错值」的那一处

**`useAccountActivityPreferences` 是唯一无门的**（`apps/mobile/src/platform/account-activity/useAccountActivityPreferences.ts:54-97`）：

```ts
const query = useQuery({ queryKey: QUERY_KEY, queryFn: async () => { … await storage.getItem(…) … }, staleTime: Infinity, gcTime: Infinity, retry: false });
const preferences = query.data ?? DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;   // :73
```

消费方两处：

- `src/screens/history/HistoryScreen.tsx:111`
- `src/screens/trade/useOpenOrdersProjection.ts:47`

**这一处的后果不止是视觉**。`HistoryScreen.tsx:112-117` 的注释与代码：

```
// Aggregate 必须改变**真实的 fills 读取**（HL `aggregateByTime`），不是壳内合并相邻卡片，
…
aggregateFills: preferences.tables.tradeHistory.aggregate,
```

`contexts/portfolio/.../accountActivityPreferences.ts:53-54` 同样写着「真实改变 fills 读取（HL `aggregateByTime`），不是壳内合并相邻卡片」。

⇒ 用户若把 `aggregate` 持久成非默认值，冷启动进历史页会**先以默认值发一次 HL fills 请求**，偏好落地后再改参数重发。同理，各表的 `ordering` / 筛选也先按默认值渲染一帧。

**同步 storage 在这一处是可兑现的**：React Query 支持同步 `initialData`，把 `storage.getItem()` 的同步结果直接喂进去即可首帧命中。但要改 `AccountActivityPreferenceStorage` 的签名（`:24-27` 当前硬 `Promise`），而该契约的**解析规则**住在 `contexts/portfolio`（两壳共用，web 侧接 `localStorage` 本就是同步的）。

**其余「无门」面的实际表现**：

- 盘口 grouping（B2）：`HlOrderBook.ts:210` `await loadGrouping(...)`，落在 shared-kernel 的订阅装配里，seam 类型硬 `Promise`（`HlOrderBook.types.ts:41-42`）——**跨 context 契约要改才拿得到同步**。
- K 线偏好（B4）：`KlineChart.tsx:211` `return null` ⇒ **不闪，改成空白**。同步后可去掉这个 `return null`。
- K 线画线（C1/C2 的 C2）：读完再喂给 WebView，WebView 本身就是异步宿主，收益最小。

---

## 7. 🔒 敏感数据分界（本节是硬边界，不是建议）

### 7.1 `expo-secure-store` 今天存的是什么（实读 `agentKeyStore.ts`）

`apps/mobile/src/platform/auth/agentKeyStore.ts`：

| 项 | 值 | 行 |
|---|---|---|
| 存什么 | **secp256k1 agent 私钥**（`viem` `generatePrivateKey()` 产出的 `0x` + 64 hex） | `:15,28,46,51-52` |
| 键 | `sigla.agentKey.<master 地址小写>` | `:17,24-26` |
| 后端 | `expo-secure-store` → iOS Keychain / Android Keystore | `:1,13,57-60` |
| 可访问性 | `WHEN_UNLOCKED_THIS_DEVICE_ONLY` | `:19-21` |
| 文件头自述的理由 | 「agent 是**低权限**（只能下单、动不了资金、master 可链上撤销），故存 OS Keychain（硬件加密 + App 沙箱）是标准姿态；`WHEN_UNLOCKED_THIS_DEVICE_ONLY` = 不进 iCloud 备份、绑本机。secp256k1 不能进 Secure Enclave(P-256)，Keychain 是正解」 | `:4-7` |

`app.json` 的 `plugins` 里已有 `"expo-secure-store"`；矩阵 pin `expo-secure-store => ~57.0.3`，实装 `~57.0.3`（`package.json:71`）⇒ 第①态对齐。

Expo 官方对 SecureStore 的存储机制表述：Android 存在 `SharedPreferences` 并**用 Android Keystore 加密**；iOS 走 **keychain services** 的 `kSecClassGenericPassword`。

### 7.2 🔴 分界（写死）

> **`expo-secure-store` 名下的一切（当前 = agent 私钥）永不迁 MMKV。** MMKV 默认不加密；即使开 `encryptionKey` 也不构成 Keychain / Keystore 的等价替代。两者是不同的信任模型：SecureStore 的密钥由 OS 安全硬件托管，MMKV 的密钥由应用自己拿在 JS 里。

### 7.3 `encryptionKey` 为什么不改变这条结论（官方原文）

MMKV README 对 `encryptionKey` 的说明（原文）：

> `encryptionKey`: The MMKV instance's encryption/decryption key. **By default, MMKV stores all key-values in plain text on file, relying on iOS's/Android's sandbox to make sure the file is encrypted.** Should you worry about information leaking, you can choose to encrypt MMKV.

Tencent MMKV 官方 wiki（iOS_advance § Encryption）：

> "By default MMKV stores all key values in plain text on file, relying on iOS's sandbox to protect the file from unauthorized access."

算法：**AES CFB-128**（默认）与 **AES CFB-256**（`encryptionType: 'AES-256'`）。**MMKV 自己不存也不管这把 key**——key 由调用方以 JS 值传入（`createMMKV({ encryptionKey: 'hunter2' })`），或事后 `storage.encrypt('hunter2')` / `storage.decrypt()`。

**由此推出的三条事实**：

1. **密钥必须先有个地方放。** 要真正加密，key 只能来自 ① 硬编码在 JS bundle（= 明文，Hermes 字节码可反出）② `expo-secure-store`（那就仍然依赖 SecureStore）③ 服务端下发（冷启动前拿不到，与「同步 hydration」这个唯一收益直接冲突）。
2. **同步性会被抵消。** 若 key 来自 SecureStore（异步），那 `createMMKV()` 必须等到 key 拿到才能建实例——本票追求的「首帧前同步读」当场失效。
3. **Web 端不支持。** `createMMKV.web.ts:12-14` 明写 `encryptionKey` 在 Web 上直接 `throw`。

⇒ **`encryptionKey` 的定位是「多一层静态盘上混淆」，不是「Keychain 替代」。** 分界不变。

---

## 8. 迁移路径

### 8.1 官方提供了什么

MMKV 官方有专门文档 `docs/MIGRATE_FROM_ASYNC_STORAGE.md`（README「Documentation」段列出）。核心是一次性全量搬迁 + 标志位：

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createMMKV } from 'react-native-mmkv';

export const storage = createMMKV();

export const hasMigratedFromAsyncStorage = storage.getBoolean('hasMigratedFromAsyncStorage');

export async function migrateFromAsyncStorage(): Promise<void> {
  const start = global.performance.now();
  const keys = await AsyncStorage.getAllKeys();
  for (const key of keys) {
    try {
      const value = await AsyncStorage.getItem(key);
      if (value != null) {
        if (['true', 'false'].includes(value)) storage.set(key, value === 'true');
        else storage.set(key, value);
        AsyncStorage.removeItem(key);
      }
    } catch (error) { console.error(`Failed to migrate key "${key}" …`, error); throw error; }
  }
  storage.set('hasMigratedFromAsyncStorage', true);
}
```

App 侧样例把它放在 `InteractionManager.runAfterInteractions` 里，未完成时渲染一个 `ActivityIndicator`。

另有一条**实例间**导入 API（不是 AsyncStorage → MMKV）：`storage.importAllFrom(otherStorage)`。

### 8.2 🔴 官方脚本套到本仓的五条不匹配

| # | 问题 | 具体 |
|---|---|---|
| 1 | **迁移本身是异步的** | 官方脚本 `await AsyncStorage.getAllKeys()` + 逐 key `await getItem` ——这把「同步 hydration」这个唯一收益在**首个版本的冷启动**上整个抵消（老用户第一次启动仍要等一轮异步遍历）。收益从第二次启动起兑现 |
| 2 | **和本仓的 boot 门顺序冲突** | 本仓 storage 在 `RootLayout.tsx:54-58` **模块级**求值、`localeStore` 在模块求值时 hydrate。迁移必须发生在**这些之前**，而官方样例把迁移放在组件 `useEffect` + `runAfterInteractions` 里——晚太多。需要把迁移前置成一段模块级/入口级 bootstrap（`index.js` 或 `RootLayout` 模块顶部之前） |
| 3 | **布尔判定会误伤** | 官方脚本把字符串 `"true"` / `"false"` 转成 boolean 存。本仓存的**全是 JSON 串**（`localeStore` 走 `createJSONStorage`、`tradeSettings`/favorites 同、`reownStorage.ts:29` `JSON.stringify(value)`、`mobileChartPreferences.ts:96` / `mobileChartDrawingStorage.ts:106` 手写 `JSON.stringify`）。唯一裸字符串是 **主题偏好**（`themeRuntime.ts:45` 直存 `"light"`/`"dark"`/`"system"`）与**盘口 grouping**（`mobileOrderBookPreferences.ts:16` 直存 `descriptorId`）——这两处取值都不是 `"true"`/`"false"`，故**本仓恰好不踩这条**，但换 key 语义时会 |
| 4 | **`removeItem` 未 await，失败回滚无锚点** | 官方脚本 `AsyncStorage.removeItem(key)` 不 await，且 `throw` 发生在中途时：部分 key 已搬走且已从 AsyncStorage 删掉，而 `hasMigratedFromAsyncStorage` 尚未置位 ⇒ **下次启动重跑迁移，但源数据已缺** 。要做可回滚必须改成「先全量写 MMKV → 置标志位 → 之后（或永不）再删 AsyncStorage」 |
| 5 | **Reown 的键会被一并卷走** | `reownStorage.ts:18,21-22` 今天靠 `AsyncStorage.getAllKeys()` / `multiGet()` 读**全库**。全量迁移后若 Reown 改读一个独立 MMKV 实例（不同 `id`），它会看不到自己的旧会话键 ⇒ **老用户 WalletConnect autoReconnect 断**（ADR-0058 依赖此持久化）。若共用默认实例则行为与今天一致（连同把全仓键暴露给 AppKit 的现状一起保留） |

### 8.3 zustand 侧的配合手段（官方 API，本仓已在用）

| 手段 | 位置 | 与迁移的关系 |
|---|---|---|
| `version` + `migrate` | zustand `persist` 选项；实现见 `node_modules/zustand/esm/middleware.mjs:392-405` | 用于**payload 形状**换版，不用于**后端**换库。后端换库时 key 与 payload 不变 ⇒ `version` 可保持不动 |
| `skipHydration` + 手动 `rehydrate()` | 本仓已用：`tradeSettingsStore.ts:144,163`、`createLocalKeySetStore.ts:70,82` | 🔴 **这是本仓迁移的天然挂点**——A2/A3/A4 三个 store 本来就等壳来注入 storage 并触发 rehydrate，迁移只要插在 `configureXxxStorage()` 之前即可，不必改 store |
| 自定义 storage 接口 | `createJSONStorage(() => storage)` | MMKV 官方 `WRAPPER_ZUSTAND_PERSIST_MIDDLEWARE.md` 给了三方法适配（`setItem`→`set`、`getItem`→`getString(name) ?? null`、`removeItem`→`remove`）。⚠️ 注意 **V4 把 `.delete()` 改名成 `.remove()`**（V4 升级指南），网上 V3 时代的适配片段不能照抄 |
| `onRehydrateStorage` | `localeStore.ts:35-40`、`tradeSettingsStore.ts:148-152` | 同步 storage 下这两个回调会在**模块求值期**执行，`localeStore.ts:38` 的 `activateMobileLocale(locale)` 因此会更早跑——**副作用时序变化，需实测** |

### 8.4 不需要迁移的那两处

- **K 线画线**（`mobileChartDrawingStorage.ts`）与 **K 线偏好**（`mobileChartPreferences.ts`）都有 payload 内版本校验（`:70` / `:69`），**版本不匹配即整份回落默认**。丢失 = 用户重设一次，无金融后果。
- **账户活动偏好** 同理（`accountActivityPreferences.ts:9-11`：「非法 JSON / 非对象 / 版本不匹配 → 整份回落默认值」）。

⇒ 若接受「老用户丢一次本地偏好」，可以**不写迁移脚本**，只保留 Reown 会话那一处（C1）—— 那一处丢了会让用户重连钱包。这条取舍归裁决会话。

---

## 9. 性能主张的状态

🔴 **本票不自带 micro-bench 数字。以下全部标注来源与状态，不得当实测用。**

### 9.1 官方宣称（**非实测，不得作为本仓收益依据**）

MMKV README Features 段写「**~30x faster than AsyncStorage**」，Benchmark 段的图注原文：

> "**MMKV vs other storage libraries**: Reading a value from Storage 1000 times. Measured in milliseconds on an iPhone 11 Pro, lower is better."

来源是 `mrousavy/StorageBenchmark` 仓库。按 SIGLA-606 的证据标准（「性能类主张必须附本仓实测数字，不接受引用第三方 benchmark」）与本票的边界，**此条仅登记为「官方宣称」，不作论据**。

### 9.2 可现查的包体积事实（JS 侧，npm registry）

| 包 | `dist.unpackedSize` | `dist.fileCount` |
|---|---|---|
| `react-native-mmkv@4.3.2` | 190,958 B（186.5 KiB） | 154 |
| `react-native-nitro-modules@0.37.1` | 580,742 B（567.1 KiB） | 292 |
| `@react-native-async-storage/async-storage@2.2.0`（现役） | 380,789 B（371.9 KiB） | 124 |

⚠️ 这是 **npm tarball 解包体积**，含原生源码 / codegen 产物 / 类型，**不是** 进 Hermes bytecode 的量，也**不是**原生二进制增量。SIGLA-609 的口径（`expo export` + Atlas transformed 字节）与原生侧体积（Release 构建）**本轮均未跑**。

**已有的包体积基线**（SIGLA-609，SDK 57，Release 口径）：Android Hermes bytecode **20,176,183 B / 6,807 模块**；iOS **19,995,136 B / 6,732 模块**。引入 MMKV 后的 delta ⇒ **待实测**（复跑同一条 `EXPO_ATLAS=1 npx expo export --platform ios --platform android` 即可出，零新增工具）。

### 9.3 待实测项与测量协议（若后续要出数）

本票的性能主张**全部未实测**。若实现票要补，须照 SIGLA-609 继承下来的四条协议办（原生触摸时间戳→首次可见像素 / hitch 绑当时刷新率 / 逐 artifact SHA256 且 P95 从原始毫秒数组重算 / 计时轮不与重型 profiler 叠跑），且：

| 待测项 | 口径建议 | 归属 |
|---|---|---|
| **冷启动 delta** | `expo-observe` 的官方四指标（cold launch / bundle load / TTR / TTI），before/after 各一轮 | SIGLA-632（未开工，iOS 真机首测） |
| **boot spinner 时长** | 本仓专有：从 `RootLayout` 模块求值到 `MobileBootstrapProvider` 放行。🔴 注意 `fontsLoaded` 是并行的另一条腿，**须分别打点**，否则 storage 的改善会被字体装载掩盖 | 实现票 |
| **单键读写延迟** | micro-bench：同一 key 读 N 次，MMKV `getString` vs AsyncStorage `getItem`，Release 构建、真机 | 实现票（**本票不做**） |
| **包体积 delta** | 复跑 609 的 Atlas 口径，对 20,176,183 / 19,995,136 取差 | 实现票 |
| **原生二进制 delta** | 一次 iOS Release 构建（`sigla-582-ipa-inspection.mjs`）；MMKVCore 是 C++ 静态库，JS tarball 大小说明不了它 | SIGLA-632 |
| **Android 侧一切** | 🔴 **留白**（SIGLA-609 大佬裁定）。emulator 数字不可当基线。复核触发条件：① 拿到任一 Android 真机；② 上架 Play 前；③ 任何以「低端 Android 兑现」为论据的票 | — |

🔴 **对本票的直接影响**：SIGLA-606 把「性能（低端 Android 兑现最明显）」写成整个性能档的排序依据，而 Android 运行时基线留白 ⇒ **MMKV 的性能收益在本仓当前一个数字都没有**。

---

## 10. 「若引入」与「若不引入」的事实后果（**不含推荐**）

### 10.1 若引入

| 面 | 事实后果 |
|---|---|
| 依赖 | +2 个原生包（`react-native-mmkv` + `react-native-nitro-modules`），两者**均在判据⑥ 第③态**；本仓由此成为 Nitro 的首个使用者，多一条 `0.x` 版本线要跟 |
| 调试 | Expo Go（`pnpm start:go` + README §A）**整条失效**；dev-client / EAS / React Native DevTools **不受影响** |
| 原生工程 | 纯 CNG ⇒ 零手改 `Podfile` / `MainApplication`，autolinking 自动生效；无需自写 config plugin |
| 测试 | 6 个 `vi.mock` async-storage 的测试文件要改写；MMKV 自带 vitest 自动 mock 但**在本仓 jsdom 下能否直接工作未验** |
| 冷启动 | 4/5 个 boot 门条件可变成首帧即真；**第 5 个（字体）照旧异步 ⇒ spinner 仍在**。favorites 的 effect 门要另改 Provider 才消得掉 |
| 代码面 | 6 个 seam 要从 `Promise<…>` 改成 `MaybePromise`，其中 2 个跨 context / 第三方（`HlOrderBook.types.ts:41-42`、Reown `Storage`——后者**改不了**） |
| 老用户 | 需要一次性迁移；官方脚本不能直接用（§8.2 五条）；不迁则丢本地偏好 + 丢 WalletConnect 会话 |
| 安全 | 分界不变：SecureStore 里的 agent key 不动。MMKV 默认明文落盘，靠 App 沙箱 |
| 性能 | **零本仓实测数字**；官方宣称 ~30x 读取（iPhone 11 Pro，第三方 benchmark 仓库，不作论据） |

### 10.2 若不引入

| 面 | 事实后果 |
|---|---|
| 依赖 | 维持 1 个原生包；判据⑥ 第①态（矩阵 `2.2.0` × 实装 `2.2.0`）零举证 |
| 上游 | 🔴 现役 `2.2.0` 与上游 `latest 3.1.1`（2026-05-29）差一个 major；Expo 矩阵在 SDK 57 仍钉 2.2.0。这与 SIGLA-620 里 Sentry 的形态同类（矩阵滞后于上游），只是**尚未出现 EOL 证据**——2.x 是否仍收修复本轮未查 |
| 调试 | Expo Go 路径保留（但本仓已有 Privy / Reown / gorhom / pager-view / webview 等原生模块，README §A 自己也只声称「公共行情屏」可用） |
| 冷启动 | boot spinner 维持现状（storage + 字体两条腿都异步）；`useAccountActivityPreferences` 的首帧默认值 + 可能的一次错参 fills 请求维持现状 |
| 代码面 | 零改动 |
| 其它候选 | Expo 官方文档另点名 **`expo-sqlite/kv-store`**——「provides the same API as `@react-native-async-storage/async-storage`」并「includes synchronous APIs」。`expo-sqlite` 在 SDK 57 矩阵内 `~57.0.2`（**判据⑥ 第①态**）。本票题面未问此项，**本文只登记存在性，不评估** |

---

## 11. 风险与未知（逐条，均为本轮未验）

1. 🔴 **MMKV 的 vitest 自动 mock 在本仓 jsdom 环境下能否直接工作未验**。`createMMKV.ts` 顶层 import `react-native`（`Platform`）与 `react-native-nitro-modules`；本仓 111 个测试文件手写 `vi.mock("react-native")` 说明裸 import 不天然可用。
2. 🔴 **pnpm `node-linker=hoisted` 下 MMKV + Nitro 的 autolinking 未验**。本仓零 patches、零自写 plugin，但 Nitro 有 codegen（`nitrogen/`）与 `fix-prefab.gradle`，在 hoisted monorepo 里的解析行为未测。
3. 🔴 **Nitro 的构建工具链下限未在本仓核对**：Xcode 16.4+ / Swift 5.9+ / compileSdk 34+ / NDK 27+。`ios/` 与 `android/` 均为 CNG 产物且不入库（`apps/mobile/.gitignore`），`android/` 本机尚未生成。
4. 🟡 **`react-native-nitro-modules` 仍是 `0.x`**，近三个月 7 次发版。minor 即可 breaking。
5. 🟡 **MMKV 距上次发版 2 个半月**（4.3.2 / 2026-06-22），已合未发的修复至少两条（`#1083` peer optional、`#1081` MMKVCore 2.4.2）。
6. 🟡 **已知 open bug** [#1082](https://github.com/margelo/react-native-mmkv/issues/1082)：`deleteMMKV()` 后下次回前台崩溃（AppState listener 仍调 `checkContentChanged()`）。本仓若不调 `deleteMMKV()` 不触发。
7. 🟡 **判据⑥ 第③态的「登记复核触发条件」在本仓无载体**。`expo.install.exclude`（`apps/mobile/package.json:115-120`，当前 `["typescript"]`）只对矩阵内的包有机器意义。SIGLA-620 的条文对第③态只说「同样登记」，没定登记在哪——这是条文留白，需 SIGLA-619 的总 ADR 补。
8. 🟡 **同步 hydration 会改变副作用时序**。`localeStore.ts:38` 的 `activateMobileLocale(locale)`、`tradeSettingsStore.ts:151` 的 `state?.setValues({})` 会提前到模块求值期执行；`marketSelectorStore.ts:56-68` 的 `mutationRevision` 竞态保护在同步路径下是否仍必要未验。
9. 🟡 **Reown 的 `getAllKeys()` 语义变化**（§8.2 第 5 条）——今天返回 AsyncStorage 全库键，MMKV 下取决于用不用独立实例 `id`。
10. 🟡 **MMKV 大 value 行为未验**：K 线画线（C2）是唯一无上限 payload；MMKV 有 `byteSize` / `trim()` / `compareBeforeSet` 等旋钮，本仓未评估。
11. ⚪ **AsyncStorage 2.x 是否仍收修复未查**（3.0.0 于 2026-02-23 发布）。若 2.x 已 EOL，则「留着不动」在判据④ 上也会变成有代价的选择——形态同 SIGLA-620 的 Sentry。

---

## 12. 引证索引

### 12.1 官方文档（权威源序：Expo > RN > 库官方 > npm/GitHub）

**Expo 官方**
- Using Expo SDK, React Native, and third-party libraries（含原生代码的库与 Expo Go 不兼容 / development builds / config plugins / prebuild）：<https://docs.expo.dev/workflow/using-libraries/>
- `@react-native-async-storage/async-storage`（「asynchronous, unencrypted, persistent, key-value storage API」；支持 Android / iOS / tvOS / macOS / Web / **Expo Go**）：<https://docs.expo.dev/versions/latest/sdk/async-storage/>
- Store data（AsyncStorage / SQLite / SecureStore 三者定位；`expo-sqlite/kv-store` 与 AsyncStorage 同 API 且带同步 API）：<https://docs.expo.dev/develop/user-interface/store-data/>
- SecureStore（Android = `SharedPreferences` + Android Keystore 加密；iOS = keychain services `kSecClassGenericPassword`；`WHEN_UNLOCKED_THIS_DEVICE_ONLY` = 不随备份迁移到新设备；历史上 iOS 拒绝超过约 2048 字节的值）：<https://docs.expo.dev/versions/latest/sdk/securestore/>

**React Native 官方**
- Debugging（React Native DevTools = 内建调试器；Dev Menu「Open DevTools」/ CLI 按 `j`）：<https://reactnative.dev/docs/debugging>
- Other Debugging Methods（🔴 **"Remote JavaScript Debugging has been removed as of React Native 0.79."**）：<https://reactnative.dev/docs/other-debugging-methods>
- RN 0.73 release blog（弃用内建 Flipper 集成）：<https://reactnative.dev/blog/2023/12/06/0.73-debugging-improvements-stable-symlinks>
- RN 0.74 release blog（从新项目移除 Flipper 原生库与 setup 代码）：<https://reactnative.dev/blog/2024/04/22/release-0.74>

**库官方**
- react-native-mmkv README（Features「~30x faster than AsyncStorage」/ Expo 安装 = `npx expo install … && npx expo prebuild` / `encryptionKey` 说明 / Limitations 两条 / 「A mocked MMKV instance is automatically used when testing with Jest or Vitest」）：<https://github.com/margelo/react-native-mmkv>
- V4 Upgrade Guide（V4 = Nitro Module；`new MMKV()` → `createMMKV()`；`.delete()` → `.remove()`；`AppGroup` → `AppGroupIdentifier`；「Nitro requires react-native 0.75.0 or higher」；MMKVCore 经 CocoaPods / Gradle Prefabs 分发）：<https://github.com/margelo/react-native-mmkv/blob/main/docs/V4_UPGRADE_GUIDE.md>
- Migrate from AsyncStorage（一次性 `getAllKeys` 遍历 + `hasMigratedFromAsyncStorage` 标志位 + `InteractionManager.runAfterInteractions`）：<https://github.com/margelo/react-native-mmkv/blob/main/docs/MIGRATE_FROM_ASYNC_STORAGE.md>
- zustand persist-middleware wrapper（`setItem`→`set` / `getItem`→`getString(name) ?? null` / `removeItem`→`remove`）：<https://github.com/margelo/react-native-mmkv/blob/main/docs/WRAPPER_ZUSTAND_PERSIST_MIDDLEWARE.md>
- 已知 open bug #1082（`deleteMMKV()` crashes on next foreground）：<https://github.com/margelo/react-native-mmkv/issues/1082>
- Nitro Modules — What is Nitro（「A framework for building powerful and fast native modules for JS」；Hybrid Objects 建在 `jsi::NativeState` 上）：<https://nitro.margelo.com/docs/what-is-nitro>
- Nitro Modules — Minimum Requirements（**react-native 0.75+ / Xcode 16.4+ / Swift 5.9+ / compileSdk 34+ / ndk 27+**）：<https://nitro.margelo.com/docs/minimum-requirements>
- Tencent MMKV wiki — iOS advance § Encryption（「By default MMKV stores all key values in plain text on file, relying on iOS's sandbox…」；AES CFB-128 / CFB-256；key 由调用方自管）：<https://github.com/Tencent/MMKV/wiki/iOS_advance#encryption>

**目录 / 注册表**
- React Native Directory API（`react-native-mmkv`：`newArchitecture: true`、`ios/android/web: true`、**`expoGo` 无值**、stars 8500、`updatedAt 2026-08-29`）：<https://reactnative.directory/api/libraries?search=react-native-mmkv>

### 12.2 本仓实测（2026-09-11，commit `ebf55cdfc`）

| 事实 | 取证方式 |
|---|---|
| Expo SDK 57 矩阵共 123 条，**无** `mmkv` / **无** `nitro`；`@react-native-async-storage/async-storage => 2.2.0`（`:7`）；`expo-secure-store => ~57.0.3`；`expo-sqlite => ~57.0.2`；`react-native => 0.86.3`（`:103`） | `node_modules/expo/bundledNativeModules.json`（`node_modules/expo/package.json` version = `57.0.21`） |
| `react-native-mmkv` latest `4.3.2` / 2026-06-22；peer 含 `react-native-nitro-modules` | `npm view react-native-mmkv --json` |
| `react-native-nitro-modules` latest `0.37.1` / 2026-08-27 | `npm view react-native-nitro-modules --json` |
| async-storage latest `3.1.1` / 2026-05-29；本仓实装 `2.2.0` | `npm view … --json` + `apps/mobile/package.json:49` |
| 仓库已迁 `margelo/react-native-mmkv`，`pushed_at 2026-09-03`，未 archive，19 open | `curl -sL api.github.com/repositories/341816758` |
| **4.3.2 tarball 内无 `app.plugin.js`**；`react-native.config.js` 只声明 autolinking；`isTest()` 探 `VITEST_WORKER_ID`；`createMMKV.ts` 顶层 import `react-native` + `getMMKVFactory` → `react-native-nitro-modules` | `npm pack react-native-mmkv@4.3.2` 后逐文件读 |
| 本仓 **零** Nitro | `grep -c "react-native-nitro-modules" pnpm-lock.yaml` = 0 |
| zustand 实装 `5.0.14`；`toThenable` 对非 Promise 走同步链（`middleware.mjs:305-329`）；`createJSONStorage` 不包装同步值（`:294-298`）；`persistImpl` 末行 `return stateFromStorage \|\| configResult`（`:472`） | 读 `node_modules/zustand/esm/middleware.mjs` |
| 9 个非测试 import 点 / 15 处非 import 引用 / 15 个文件（含 6 个测试 `vi.mock`） | `grep -rn --include='*.ts' --include='*.tsx' "AsyncStorage" apps/mobile/src` |
| 111 个测试文件 `vi.mock("react-native")` | `grep -rln 'vi.mock("react-native"' apps/mobile/src \| wc -l` |
| boot 门五条件 | `apps/mobile/src/boot/MobileBootstrapProvider.tsx:33-45` |
| `expo.install.exclude` 已存在（`["typescript"]`） | `apps/mobile/package.json:115-120` |
| iOS deployment target `15.1` | `apps/mobile/ios/Podfile:19`（CNG 产物，`.gitignore` 内） |
| Expo Go 路径仍在 | `apps/mobile/package.json` `"start:go": "expo start"` + `apps/mobile/README.md:10-18` |
| npm 解包体积 mmkv 190,958 B / nitro 580,742 B / async-storage 380,789 B | `npm view <pkg> dist.unpackedSize dist.fileCount --json` |

### 12.3 相关票与既有 FINDINGS

- **SIGLA-606**（父票 / wayfinder map）：准入六判据、证据标准、排序、现状基线表（「AsyncStorage 14 处」——本文 §5.1 订正）
- **SIGLA-620**（Done）：判据⑥ 三态改写原文；`expo.install.exclude` 登记范式；「Expo 矩阵 pin 是证据不是规则」
- **SIGLA-609**（Done）：性能度量协议四条 + 包体积首测（Android 20,176,183 B / iOS 19,995,136 B，模块 6807/6732）+ Android 运行时留白裁定 + 「`react-native-mmkv` **不在**矩阵（第③态，需独立举证 + 登记复核触发条件）」。FINDINGS：`docs/spikes/mobile-rn-libs/perf-baseline-FINDINGS.md`
- **SIGLA-632**（Todo，未开工）：iOS 运行时首测（`expo-observe` 接线 + Release 构建 + 真机冷启动 / 四屏滚动）
- **ADR-0058**：外部钱包 agent key 方案 B（`agentKeyStore.ts` 与 `reownStorage.ts` 的出处）
