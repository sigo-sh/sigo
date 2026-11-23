# FINDINGS — `apps/mobile` 首步 prototype（内核可移植性实证）

> **问题（prototype 要回答的唯一核心未知）：** HL SDK 的 `WebSocketTransport` / `HttpTransport`
> （`@nktkas/hyperliquid@0.32.2`）能否在 React Native(Hermes) 跑通、要补哪些 polyfill？
> 范围 B：骨架 + 一条只读纵切（永续市场列表 / testnet）。决策见 ADR-0033。

状态：✅ **已实证（iOS 模拟器跑通）** — 2026-06-21

---

## Verdict（一句话结论）

**✅ 三层 React-free 金融内核可在 Hermes 直接复用。** HL SDK 两个 transport 都在 RN(Hermes) 跑通：
testnet `/info`（HttpTransport）取到 **208 个真实永续 universe**，`allMids`（WebSocketTransport 经
`HyperliquidTransport` 扇出）**实时跳动**。**仅需 2 个 polyfill**（见 §2），Metro×pnpm 配置一把过、
无需改 perps（headless 子路径除外）。ADR-0033「选 RN ⇒ 内核一行不改直接复用」得到运行级证伪通过。

**实证证据**：两帧间隔 6s 截图，mid 实时变动 —— SOL 73.052→73.0815、BTC 64075.5→64091.5、
ETH 1732.7→1732.85、BNB 588.895→588.69（`apps/mobile` 本地 `/tmp/sigla-mobile-6.png` / `-7.png`）。

---

## 1. 关键架构发现：`@sigla/perps` barrel 不是平台中立的

> **✅ 已解决（2026-06-21，verdict 回灌主线时；2026-07-01 由 ADR-0049 收敛收官）：** 本节末「值得独立架构项
> 评估」的反转方案已落地——`.`（默认门）反转为平台中立 headless；**其后 ADR-0049 进一步收敛为纯 headless 单
> `.` 门、`/web` 子路径退役、JSX 全回壳**，空集探针 `pnpm arch:headless-purity` 强制 `.` 闭包纯净。下文
> `@sigla/perps/headless` 子路径**已删除**（折回 `.`）;mobile 现消费 `@sigla/perps` 默认门。**本节保留为
> prototype 时点的历史实证账，最终约定以 ADR-0049 为准。**

`index.ts` 的 Published Language barrel 混入大量 **web-only JSX View**（`PerpsKlineWidget` /
`PerpsOrderForm` / `@sigla/uikit`(Radix+react-dom) / `lucide-react`）。barrel 一经 `import` 即被
bundler 拉全图 → 在 RN(Hermes) **不可消费**。

**解法（已落地，最小改动，符合 ADR-0033 §3）：** 新增平台中立 headless 子路径出口
`@sigla/perps/headless`（`features/perps/src/headless.ts`），只发布 `usePerpMarkets` / `useMarketMid` /
`PerpMarket`。依赖图实证零 `react-dom`/`uikit`/`lucide`。mobile 只消费此子路径，web barrel 永不被 RN 触达。
（lint 铁律「禁 `@sigla/*/src/*` 深 import」不拦子路径出口，与既有 `./i18n` 同构。）

> **🔁 回灌主线（重要）：** 这是 mobile 复用的**通用 seam**——后续每个 feature 给 mobile 暴露读切片，
> 都应走 `@sigla/<ctx>/headless` 子路径，而非默认 barrel。`index.ts` 混 headless+web View 的现状对
> mobile 复用是结构性障碍，值得独立架构项评估：是否把 web View 收进 `@sigla/<ctx>/web` 子路径、
> 让 `.` 默认即 headless。

## 2. Polyfill 清单（Hermes 缺失全局补丁）— 实测最小集 = 2 个

落点：`apps/mobile/src/bootstrap.ts`（`index.js` 第一行 import，先于 React 树 / 任何 HL SDK 求值）。

| polyfill | 包 | 为什么需要 | 实证状态 |
|---|---|---|---|
| `Event` / `EventTarget` / `CustomEvent` | `event-target-polyfill@^0.0.4` | **硬需求**：Hermes 缺全局 `Event` 构造器，`@nktkas` WebSocketTransport 的事件机制在模块求值期即引用 → 不补直接崩在 `AppRegistry.registerComponent` 之前（`ReferenceError: Property 'Event' doesn't exist` → `"main" has not been registered`） | ✅ 实测崩溃→补后消失 |
| `URL` / `URLSearchParams` | `react-native-url-polyfill/auto` | HttpTransport 拼 endpoint 用 `URL`；RN 内置 URL 不完整。**预防性纳入**（与 Event 同轮补，未单独二分验证「移除是否真崩」；HttpTransport 在其在场下工作正常） | ✅ 在场即工作 |
| `TextEncoder` / `TextDecoder` | `fast-text-encoding` | **Privy 要求**（issue 04）：`@privy-io/expo` 钱包/会话栈用 textencoder | ⏳ 文档要求，待实跑 |
| `crypto.getRandomValues` | `react-native-get-random-values` | **Privy 要求**（issue 04）：embedded wallet/会话需安全随机数 | ⏳ 文档要求，待实跑 |
| ethers globals（crypto/BigInt 等） | `@ethersproject/shims` | **Privy 要求**（issue 04）：Privy 依赖 ethers 的全局垫片 | ⏳ 文档要求，待实跑 |
| `MessageEvent` | 自写（`src/boot/chatRuntimeShims.ts`，继承运行时 `Event`，缺了才补） | **Bot 对话（SIGLA-1656）**：RN 0.86 的 `setUpDOM` 装了 `Event` / `EventTarget` 但没有 `MessageEvent`；partysocket 在 RN 下走 `cloneEventNode`，每收一帧 `new MessageEvent(type, e)` 转给 `useAgent` | ⏳ 源码举证，待 SIGLA-1656 阶段 2 模拟器实跑 |
| `crypto.randomUUID` | `expo-crypto` 的 `randomUUID`（同文件，缺了才补） | **Bot 对话（SIGLA-1656）**：`react-native-get-random-values` 只补 `getRandomValues`；`useAgent` 的 RPC id 与 chat transport 的请求 id 直接调 `crypto.randomUUID()` | ⏳ 源码举证，待 SIGLA-1656 阶段 2 模拟器实跑 |

**polyfill 原则修正（issue 04）**：只读行情纵切守「报错才补」（Event 是硬需求 + URL 低风险预防）。Privy 这 3 个
是**例外**——`@privy-io/expo` installation 文档**明确列为预置要求**（钱包栈在模块求值期即用），非「报错才补」。
落 `bootstrap.ts` 顶部、先于 `PrivyProvider` 求值。**仍未触发**（v1 read-identity 不签名）：base64/fetch shim、
`structuredClone`、HL nonce/cloid（写路径，C 阶段）。

## 3. Metro × pnpm 配置（已落地 `metro.config.js`，一把过）

- `watchFolders = [monorepoRoot]`、`nodeModulesPaths = [app, root]`
- `resolver.unstable_enableSymlinks = true` + `unstable_enablePackageExports = true`（@sigla/* 用 `exports:"./src/index.ts"`，子路径同理）
- `extraNodeModules` pin React（根单例，全仓 override 19.2.6）/ react-native（mobile 唯一持有）防双实例 "Invalid hook call"
- **未**切全仓 hoisted（保持 pnpm isolated）。结果：iOS bundle 成功（991 modules，Hermes 字节码），零 "unable to resolve"。

## 4. testnet 引导（无需改 perps，缝已存在）

`bootstrap.ts` 在挂载前 `networkConfig.switchNetwork("testnet")`；`getPerpsRuntime()` 懒构造首次即拿
testnet client（标题实测 `208 markets` = testnet universe）。RN 下 `globalThis.localStorage` 不存在 →
storage=null 安全降级（无需 shim，设计已验证）。

## 5. 版本约束 / 卡点 / 环境限制

- **React 版本**：全仓 pnpm override 强制 `react@19.2.6`（Expo 54 期望 19.1.0）。expo 报 compat 提示但
  **实跑无碍**（单实例、hook 正常）。这正是 ADR-0033 预期的「样式地基/版本对齐另案」范畴，首步不处理。
- **本机无 Android SDK**（`ANDROID_HOME` 空）→ Android 半边脚手架就绪（app.json package / metro 通用），
  运行证明在 iOS 侧拿（Xcode 26.5 + iPhone 17 Pro 模拟器，Expo Go）。Android 运行验证留作 follow-up（需装 SDK）。
- **运行操作两个坑（harness/工具链，非代码问题）**：
  1. `expo start --ios` 在沙箱里走 `osascript`「把模拟器窗口前置」会被 automation 权限拒 → 整个 dev server
     退出。**绕法**：`expo start --go`（不带 `--ios`）保持 Metro 常驻 + `xcrun simctl openurl booted "exp://127.0.0.1:8081"` 手动深链。
  2. 冷构建首帧 ~23s，Expo Go 首次取 bundle 会超时显示红屏「Could not connect」——Metro 实际已送达。
     **热缓存后 reopen（~50ms）即正常**。
- **SafeAreaView deprecation**（RN WARN，非致命）：首步用 raw `StyleSheet` + `SafeAreaView` 占位；
  样式地基立项时随 `react-native-safe-area-context` 一并处理。

## 6. 不在本步范围（ADR-0033 / handoff 明确出界）

Privy/签名/写路径（C 阶段，需 `@privy-io/expo`+testnet QA）、K线/图表（Skia 原生模块）、移动端样式地基 +
设计 token 平台中立源、`features/*` 内开 `ui/native`（§3 已否）。

---

## 7. issue 01：expo-router 接入 + 市场列表生产化（真·v1 起步）

> prototype throwaway 纵切已升级为 v1 行走骨架（`.scratch/native-mobile-app/issues/01`）。骨架沉淀保留，按真设计生产化。

- **导航 = expo-router**（v6.0.24，SDK 54）：file-based 路由，`app/` 目录——`_layout.tsx`（根：QueryClientProvider +
  SafeAreaProvider + Stack）、`(tabs)/`（底部 tab：Markets/Account）、`market/[coin].tsx`（详情，issue 03 填）。
  入口 `index.js` 保「bootstrap 先于 expo-router/entry」顺序（polyfill/testnet 副作用必须最先求值）→ 故 `main` 仍
  `index.js` 不切 `expo-router/entry`，由 index.js `import "./src/bootstrap"; import "expo-router/entry";`。
- **peer 依赖**（`expo install` 取 SDK 54 兼容版）：`react-native-safe-area-context` `react-native-screens`
  `expo-linking` `expo-constants` `@expo/vector-icons`。**pnpm 隔离教训**：`@expo/vector-icons` 是 expo 传递依赖、
  隔离模式下不可直接 import（tsc `TS2307`）→ 必须加为**直接依赖**。
- **SafeAreaView deprecation 已消除**：改用 `react-native-safe-area-context` 的 `SafeAreaView` + 根 `SafeAreaProvider`
  （RN core 的已弃，react-doctor 此前报的 ×2 已清）。
- **市场列表生产化**：消费 `@sigla/perps` 默认门——`usePerpMarkets`（universe）+ `useMarketMid`（per-coin 实时 mid，
  FlatList 虚拟化每行自订阅）+ `useAllAssetCtxs` → `tickerFromAssetCtx` → `Ticker.dailyChange`（24h 涨跌**派生在
  entity**，未就绪保持 `null`，UI 只格式化百分比 + 着色，金融硬规则）。点行 `router.push('/market/<coin>')` 穿透到详情 stub。
- **临时调色板** `src/theme/colors.ts`：集中 prototype 散落 hex，**非最终方案**——issue 02 样式地基 spike 用平台中立
  设计 token 单一源替换。
- **验证**：mobile `tsc` 净；`pnpm typecheck`（全仓 baseline）0 新增；`arch:headless-purity` 绿；react-doctor 0 bug；
  **`expo export --platform ios` 一次性打包成功**（Hermes 字节码 3.83MB，零 "unable to resolve"/转译错误）= 模拟器外
  最强编译验证（expo-router 路由树 + 全 import 在 RN 上下文通）。模拟器实跑 UI 待大佬本地确认。

## 8. issue 03：行情详情屏（只读）+ headless 读切片懒迁

> 行情详情从 stub 升级为只读（头/盘口/成交）。验证 ADR-0049「懒迁」：把 perps 已有读 hook 发布到 `.`門 供 RN 消费。

- **发布到 `@sigla/perps` `.`門（每个过 `arch:headless-purity` 探针确认传递闭包零 web 栈）**：`useAssetCtx` /
  `useOrderBook` / `useRecentTrades` / `useLastPriceChange` / `useFundingCountdown` / `usePerpMarket` + 类型
  `LastPriceChange`/`PriceChange`/`PerpTrade` + 新建 domain 读模型 `projectOrderBook`（盘口累计深度派生归 domain，
  6 单测）。这些 hook 本就存在（web 在用），ADR-0049 只是把它们从内部提升为 Published Language——零业务改动。
- **RN View 壳内手写**（消费 `.`門，未在 features/perps 开 `ui/native`）：`MarketHeader`（last+方向/mark/oracle/
  24h 涨跌经 `Ticker.dailyChange`（Mark vs prevDayPx）/24h vol/OI/funding+倒计时）、`OrderBookView`（买卖档+深度条，宽度比 = `total/maxTotal`
  是 UI 渲染非金融算术）、`RecentTradesView`（side 着色+时间格式化）。派生全在 entity/projection，View 只格式化。
- **l2Book / trades WS 实证（状态：架构同构，运行时待本地）**：盘口/成交经 `HyperliquidTransport` 扇出的
  `l2Book`/`trades` channel，与 prototype 已证的 `allMids` **同一 WS 同一扇出机制**（ADR-0008）——`expo export` 编译通过，
  但帧级实时跳动需模拟器实跑确认（沙箱无 GUI）。**切 coin 重置**：`useOrderBook`/`useRecentTrades`/`useAssetCtx` 均
  per-coin `storeFor(coin)`+`retain(coin)`，新 coin 从空/undefined 起步 → szDecimals 串台 bug 结构性消除（非补丁）。
- **K线 deferred v1.1**：HL K线在 web 走 TradingView（charting-library，web-only）；RN 需 Skia 原生模块（dev client）。
  本屏不含 K 线，留 v1.1 独立切片。
- **funding 倒计时 RN 坑**：perps `useSecondTick` 有 `typeof window === "undefined"` 守卫，RN 无全局 `window` → 定时器
  永不启动（倒计时冻结）。故壳内另写 RN-safe `src/hooks/useSecondTick.ts`（裸 `setInterval`）。`useFundingCountdown`
  本身无 window 守卫（`setInterval`+`Date.now`）→ RN 安全，正常发布复用。
- **验证**：mobile `tsc` 净 / 全仓 typecheck baseline 0 新增 / `arch:headless-purity` 绿 / react-doctor 0 bug /
  `projectOrderBook` 单测 6 过 / `expo export ios` 打包成功（Hermes 3.84MB）。⚠️ perps 既有组件 `.test.tsx` 42 失败是
  **pre-existing**（clean HEAD 即失败，uikit 组件在 vitest/jsdom 下解析为 undefined）——与本切片无关（组件测试走相对
  路径不引 barrel），属测试基建债，另案。

## 9. issue 02：样式地基 spike（选型证据 + 决策 NativeWind v5-preview + token 源）

> spike 证据 → HITL 门 → **大佬定 NativeWind v5-preview + TW4** → 已采纳跑通（见末「决策 + 采纳」）。

### spike A —— RN 样式方案版本矩阵（关键发现：NativeWind 尚无稳定 Tailwind-v4 版）

本仓库 web 用 **Tailwind v4**（`^4.2.1`，uikit + apps/web）。NativeWind 现状（npm 实查）：

| 方案 | 版本/状态 | 与本仓库的契合 | 风险 |
|---|---|---|---|
| NativeWind **4.2.5**（latest stable） | peer `tailwindcss >3.3.0`，实为 **Tailwind v3** 心智 | 与 web TW4 的 `@theme` token 模型**两套范式**（mobile 需另维 TW3 config） | 稳，但 token 与 web 分叉 |
| NativeWind **5.0.0-preview.4** | 支持 **Tailwind v4** | 能与 web TW4 token 对齐、className 心智一致 | **preview 未稳**，金融 App 关键路径承担预览依赖风险 |
| **Tamagui** | 稳定 | RN-first、自带 token + 编译期优化、性能好 | 新范式、无 web className 平价、接入较重 |
| **raw StyleSheet + 共享 TS token** | 即用 | 零样式库风险；token 单一源喂两端 | 无 className 复用，组件多了样板偏多 |

**核心结论**：「NativeWind ⇒ 与 web 平价」这条**当前不成立**——NativeWind 没有稳定的 Tailwind-v4 版（4.x=TW3、v5=preview）。v1 屏数少（只读几屏），不值得为 className 平价上 preview 依赖。

### spike B —— 平台中立设计 token 源（已落 seed）

- 真值源 = `packages/uikit/src/styles/theme.css`（CSS 变量，oklch+hex）。注释里「变量来源 uikit/src/tokens/」目录**实际不存在**（stale）——今日无 TS token 源。
- **已落 seed**：`apps/mobile/src/theme/colors.ts` 重构为平台中立 token 模块，值对照 theme.css dark 主题取（RN 不解析 oklch → 落 hex）。**修正分叉**：prototype `--long #0ecb81` → web 真值 `#2ebd85`；accent 由 Binance 黄 `#f0b90b` → Sigla 品牌海港青 `#1fd6d6`。
- **完整平台中立（喂 web+mobile 同源）= 后续 refactor**：需把 TS token 提到共享包 + 由其生成 web CSS 变量（web 现读 CSS 变量，反向收编成本另案）。spike 只证可行 + 落 seed。

### 决策 + 采纳（大佬拍板 = NativeWind v5-preview + TW4）

我的推荐是「raw + 共享 token」（避 preview 风险），**大佬选 NativeWind v5-preview + Tailwind v4**（要 web className 平价 + TW4 token 同心智）。已采纳并跑通——以下是 preview 在本栈（Expo SDK 54 / RN 0.81 / pnpm-isolated / expo-router）的**实证踩坑账**（这正是 spike「v5 稳度待核」要的）：

- **配置**：`global.css`（`@import "tailwindcss"` + `@theme` token，值同 colors.ts/web）；`babel.config.js` 加 `nativewind/babel`（= `react-native-css/babel`）**不加** v4 式 `jsxImportSource`；`metro.config.js` `withNativeWind({input:"./global.css"})`；`nativewind-env.d.ts`；根 `_layout` `import "../global.css"`。
- **坑 1（致命）`nativewind/jsx-runtime` 解析失败**：babel-preset-expo(SDK54) 检测到 nativewind 会注入 **v4 式 `jsxImportSource: nativewind`** → 全量文件 emit `import {jsx} from "nativewind/jsx-runtime"`，但 **v5 无此出口**（v5 className 走 react-native-css babel 插件、非 jsx-runtime swap），pnpm 隔离下还崩 expo-router。**解**：metro `resolveRequest` 把 `nativewind/jsx-runtime` 别名回标准 `react/jsx-runtime`（className 由插件独立处理，不受影响）。
- **坑 2 缺原生依赖**：`nativewind/babel` 要 `react-native-worklets/plugin`；`react-native-css` 运行时要 `react-native-reanimated`。**解**：`expo install react-native-worklets react-native-reanimated`。
- **坑 3 WARN 噪音**：打包期大量 `Attempted to import nativewind/jsx-runtime ... not listed in exports, falling back` WARN——非致命（已被坑 1 的别名兜住），但刷屏。
- **token 类名**：`@theme --color-{name}` → 工具类 `bg-bg`/`bg-surface`/`border-border`/`text-fg`/`text-muted`/`text-long`/`text-short`/`text-accent`。imperative 色（ActivityIndicator/Ionicons/Stack 导航 options/盘口深度条动态宽 %）仍走 `colors.ts`（导航 options 是 JS style 对象、className 表达不了）。
- **结果**：全部屏（市场列表/详情头/盘口/成交/账户占位）转 className 打包成功（`expo export ios` Hermes **5.37MB**，较纯 RN 3.84MB 大，因 reanimated/worklets/nativewind 运行时）。mobile tsc 净 / baseline 0 新增 / arch:headless-purity 绿 / react-doctor 0。**className 实际渲染待模拟器实跑确认**（沙箱无 GUI；打包通过 = 编译层无误）。
- **后续**：完整平台中立（web+mobile 同源、由 TS token 生成 web CSS）仍是 refactor，另案。preview 依赖固定在 `5.0.0-preview.4`，升级需复核坑 1 别名是否仍需。

## 10. issue 04：Privy 读身份登录（social/embedded，仅拿地址不签名）

> read-identity-only（ADR-0013）：Privy 登录拿 **master address** 喂只读账户数据，**不引入写能力栈**。
> HITL 拍板「social 先行、外部钱包另立切片」（issue 07）。`@privy-io/expo@0.69.3`。
> **状态：编译层全绿**（mobile tsc 净 / `expo export ios` 打包成功 Hermes 9.39MB 零 unable-to-resolve /
> react-doctor 0 / 全仓 typecheck baseline 0 新增 / arch:headless-purity 绿 / eslint 0）；
> **实跑登录待大佬本地 dev client**（沙箱无 GUI/无法 prebuild，见 §5）。

- **依赖**：`@privy-io/expo` + peer（`expo-apple-authentication`/`expo-application`/`expo-crypto`/
  `expo-secure-store`/`expo-web-browser`/`react-native-webview`/`react-native-passkeys`/
  `@privy-io/expo-native-extensions`/`expo-clipboard`/`react-native-svg`/`react-native-qrcode-styled`）。
  peer 走 `expo install` 拿 SDK54 兼容版（FINDINGS 既定教训）。
- **polyfill**：3 个 Privy 强制项落 `bootstrap.ts`（见 §2 表 + 原则修正）。
- **metro package-exports 兼容**（Privy 官方配方，合进既有 resolveRequest）：`isows` 关 exports、`jose` 强制
  browser 条件、`@privy-io/*` 开 exports。**⚠️ 故意不套官方的 zustand 规则**——那是针对 zustand@4 的，本仓库
  只有 zustand@5（Privy expo 自身也依赖 ^5.0.4），盲套会弄坏 app 靠 `./*` exports 解析子路径的 zustand@5，无收益有风险。
- **dev client**：Privy 含原生模块 → 脱离 Expo Go，需 `expo prebuild` + pods（README B 模式）。公共行情屏仍 Expo Go。
- **read-identity seam**（`src/auth/`）：消费方读自有 `ReadIdentityContext`（`{status, address}`），**不直接调
  Privy hook** → 未配 env（`privyConfig=null`、不挂 PrivyProvider）时恒安全默认 `unconfigured`，公共屏不崩。
  Privy hook 只在已挂 Provider 的 `ReadIdentityBridge` 内调。master address = embedded eth 钱包首地址归一化
  （`selectMasterAddress` 纯函数）。
- **env 驱动**：`EXPO_PUBLIC_PRIVY_APP_ID`（可复用 web app）+ `EXPO_PUBLIC_PRIVY_CLIENT_ID`（RN 比 web 多需，
  Dashboard 单建 mobile client）。`.env.example` + README 已写。
- **登录方式**：email OTP（`useLoginWithEmail` 两段式发码/验码）+ Google/Apple social（`useLoginWithOAuth`），
  embedded wallet `createOnLogin: users-without-wallets` 自动建。**零写能力**：无 approveAgent/签名/下单；
  **零外部钱包**（→ issue 07）。
- **验证**：mobile `tsc` 净；`expo export ios` 打包成功（Hermes 9.39MB，零 unable-to-resolve，仅 2 条
  `@noble/hashes/crypto.js` 良性 file-based fallback WARN）；实跑登录拿地址 = 大佬本地 dev client。

## 11. issue 05：账户只读屏（摘要/持仓/挂单/成交）

> issue 04 拿到的 master address 喂 perps `.`門 账户读 hook，填 Account tab 四区只读数据。**纯只读无写按钮**。
> **状态：编译层全绿**（mobile tsc / expo export 9.42MB / react-doctor 0 新 / typecheck baseline 0 新增 /
> arch:headless-purity 绿 / eslint 0）；**testnet 真数据实跑待大佬本地 dev client**。

- **发布到 `.`門（过 arch:headless-purity）**：持仓 PnL/Position Value 需实时 mark 重算 → 发布 `useMarkPrice`
  + 纯 application 层 `MarginService`（`viewForPosition` 给 notional/unrealizedPnL/ROE/marginRatio/liq，
  传递闭包零 web 栈）；成交历史 `useUserFills`；读模型类型 `AccountSummary`/`Position`/`Order`/`Fill` 供 RN View 标注。
  **关键发现**：持仓本身在 `AccountSummary.positions` 里（`useAccountSummary` 已发布即拿），无需单独 positions hook。
- **RN View（apps/mobile/src/components/account/，只读）**：`AccountSummaryCard`（权益/可用/已用保证金+占用率/
  未实现 PnL，派生在 entity）、`PositionsSection`（每行 `PositionRow` 行级 `useMarkPrice(coin)` + MarginService，
  镜像 web 行级直订）、`OpenOrdersSection`（Order 读模型，无 cancel）、`TradeHistorySection`（Fill 读模型，netClosedPnl）。
- **零写**：无 cancel/close/改单按钮、无写调用；账户 WS 实时更新由 `useAccountRead` 的 `useAccountStream` 内置（白嫖）。
- **size 展示用 `formatSizeForDisplay`**（sub-lot→"0"），非 `formatSizeFormatted`——后者对 dust 档位抛错炸页
  （见 perps「展示 vs 提交」+ commit 57dcee51 同类修）。
- **React Compiler 警告**：react-doctor 报 issue 04 `readIdentity.tsx` useMemo「冗余」——mobile Compiler 关闭故误报，
  该 manual memo 正当（issue 04 review 已认可），保留。

## 12. mobile-ui-kit：自建视觉原语层 + gesture-handler 接入（ADR-0035）

> 设计稿 `docs/.../Hyperliquid-builder-App/src/ui.jsx`（~14 个交易盘视觉原语）生产化成 `apps/mobile/src/ui/` 自建
> 原语层。**不引任何视觉组件 kit**，唯一第三方行为库 `@gorhom/bottom-sheet`（+ peer `react-native-gesture-handler`）。
> **状态：编译层全绿**（mobile tsc 0 / vitest 16 绿 / react-doctor 新增 0）；**iOS 模拟器观感 + prebuild 待大佬本地实跑**。

### 原语层地基（issue 01）

- **落点 `apps/mobile/src/ui/`**：与业务组件 `src/components/` 分开；唯一消费方是 `apps/mobile`，按 YAGNI 不建包，
  第二个 RN 消费方出现再抽 `packages/mobile-uikit`（对称 web `@sigla/uikit`）。barrel `src/ui/index.ts` = 原语清单。
- **dark token 扩展（三处同源）**：`src/theme/colors.ts`（imperative 色）+ `global.css`（`@theme` className 色）
  补齐原语依赖的 tier；命名以 web `theme.css` 为单一权威（不 fork mockup 词汇，`long/short` 沿用不改 `up/down`）。
  - 复用 theme.css 已有值：`surface2`(=`--surface-2` #242424)、`surfaceHi`(=`--secondary` #303030)、
    `text2`(=`--muted-foreground` #808080)、`upDim`/`downDim`(=`--long/short-wash` α0.2)、`accentText`(=`--primary-foreground`)。
  - web 确实缺的 tier 顺势补进 `packages/uikit/src/styles/theme.css`（dark+light 双块，保同源、web 未回归）：
    `--muted-foreground-2`(#5c5c5c text3)、`--scrim`、`--hair`、`--primary-dim`(accent 淡填充)。
- **gesture 共享底座**：装 `react-native-gesture-handler@~2.28`，App 根（`app/_layout.tsx`）挂 `GestureHandlerRootView`
  （最外层）。这是 PercentSlider(#04) 与 Sheet(#05) 的共享 native 前置。**⚠️ 新增原生模块 → iOS prebuild 须重跑**。

### 原语清单（issue 01~05，全 NativeWind className）

- **视觉无行为**：`Button`（accent/up/down/surface/ghost × sm/md/lg × full/disabled）、`Card`、`Segmented`、`Chip`、
  `Tag`（neutral/up/down/accent）、`Toggle`、`Stepper`、`Row`、`IconButton`、`Header`(safe-area inset)、`BottomNav`(expo-blur 毛玻璃)、`Inset`。
- **有交互**：`PercentSlider`（#04，见下）、`Sheet`（#05，见下）。
- **设计偏好落地**（mockup CLAUDE.md「最小化边框 + 填充态」**优先于** mockup 字面）：`Button` surface/ghost 变体不描边
  （填充/纯文字），存量 bordered 盒迁移时一并去边框。
- **字体 deferred**：Hanken Grotesk / JetBrains Mono 未接入，mono 数字暂用 `tabular-nums` 占位（PRD Further Notes 允许）。

### PercentSlider + 测试 seam（issue 04）

- **交互数学抽 React-free 纯函数** `percentSliderMath.ts`：`positionToPercent`(px→%clamp[0,100]整数)、`snapToNotch`(档位吸附)、
  `clampPercent`(严格越界守卫)。组件 `PercentSlider.tsx` 只接线手势（gesture-handler `Gesture.Pan` + reanimated `runOnJS`）与渲染。
- **严格越界守卫**：`clampPercent` 关键不变量 = `v ∈ [0,100] ⇒ clampPercent(v) === v`（全等）。渲染期守卫写
  `if (clampPercent(v) !== v) onChange(...)`，区间内永不触发同值 setState（避免渲染期无同值 bailout 的无限重渲，
  见 memory「渲染期 setState 无同值 bailout」）。组件渲染期仅 clamp 取显示值、**不** setState。
- **vitest 基建**：`apps/mobile` 原无 test runner → 加 `vitest@^4.1.9` devDep + `"test": "vitest run"` script（范式对照
  `features/perps/.../calculators/*.test.ts`，纯函数无需 config）。`percentSliderMath.test.ts` 16 例覆盖 clamp 边界 /
  notch 吸附 / 严格越界守卫。`pnpm --filter mobile test` 绿。

### Sheet（issue 05）

- **`@gorhom/bottom-sheet@^5.2` 封装**（ADR-0035 选它而非 true-sheet = handle/圆角/动画像素可控、设计保真优先）。
  `BottomSheetModalProvider` 挂 App 根（gesture 根内）；`Sheet` 受控（`open`/`onClose`），用 ref 桥接 gorhom 命令式
  `present`/`dismiss`，用户下拉/点 scrim 关闭经 `onDismiss` 同步回父。含 handle / scrim / 标题栏 / `BottomSheetScrollView`
  可滚动 / `keyboardBehavior` 键盘避让。**demo**：账户屏点地址卡开 Sheet 看完整地址（`AccountIdentityPanel`）。
- **⚠️ prebuild**：`@gorhom/bottom-sheet` 跑在已装 reanimated/worklets 上，但其依赖 gesture-handler 是新原生模块 → 同 #01 须重跑 prebuild。

### 一屏迁移（issue 01 穿透验证）

- `AccountSummaryCard`（bordered View → `Card`）、`AccountIdentityPanel`（bordered 盒 → `Card`、bordered 登出 → `Button surface`
  + Sheet demo）。证明 token→原语→消费整条管线通。

### 第三方组件 className 注意

- NativeWind v5 对 core RN 组件 className interop 可靠；对第三方组件（`expo-blur` `BlurView`、gorhom
  `BottomSheetScrollView` 的 `contentContainer*`）**改走显式 inline style**，不赌其 className/contentContainerClassName interop。

### 大佬本地待办（编译层之外，无法在 agent 环境验）

1. **iOS prebuild 重跑 + pods**：新增原生模块 `react-native-gesture-handler`（+ gorhom 依赖它）→ `pnpm --filter mobile ios`
   （或 `expo prebuild --clean` 后跑）。
2. **iOS 模拟器观感对照设计稿** `ui.jsx`：填充面/无边框/品牌青、Segmented 选中阴影、Tag tone 着色、Header 刘海避让、
   BottomNav 毛玻璃、PercentSlider 拖拽/点档位/填充、Sheet 下拉关闭/点 scrim/滚动/键盘避让。
3. **web 回归**（theme.css 加了 4 个 dark + 4 个 light CSS 变量，纯 additive，web 暂未消费）：扫一眼无样式漂移。

## 运行方式（一条命令）

```bash
# 无自定义原生模块 → Expo Go 即可跑通（最快路径，验证 Hermes 运行时）
pnpm --filter mobile start:go     # Metro 起后：xcrun simctl openurl booted "exp://127.0.0.1:8081"
                                  # （或在 Expo Go 里手动输 URL；沙箱外可直接按 i 开 iOS）

# 将来引入 Privy/Skia 等原生模块后切 dev client（需 prebuild + pods）：
pnpm --filter mobile ios
```

> 本 app 起于「证伪内核可移植性」的 throwaway 纵切（结论见 §Verdict），现已进入真·v1 构建
> （PRD `.scratch/native-mobile-app/`，v1 = 只读观察版 · iOS 优先）。骨架沉淀保留、按真设计逐切片生产化（§7 起）。
> 运行方式：issue 01 起含 expo-router；公共行情屏仍可 Expo Go，引入 Privy（issue 04）后切 dev client。

## 13. 外部钱包 Enable Trading：approveAgent 经 WalletConnect 需钱包侧有目标 EVM 链（testnet 实证）

外部钱包（MetaMask via Reown/WalletConnect）做 master、方案B 本地 agent（ADR-0058 §3 Addendum）。testnet
真机验 Enable Trading 时踩坑：

- **现象**：点「开启交易」→ 步骤1 授权交易代理 → 报「Failed to sign the typed data using the wallet」，
  **手机 MetaMask 不弹**。metro 日志 = `@walletconnect/sign-client: {"context":"client"} Invalid chainId`。
- **根因**：approveAgent 的 EIP-712 签名域 `chainId = HL signatureChainId`（**testnet=421614 Arbitrum Sepolia**，
  `networkConfig` 单一源）。WalletConnect v2：dapp 提议链、**钱包只批准它自己已配置的链**。MetaMask 默认**没有
  Arbitrum Sepolia** → 该链不进 WC session namespace → 在其上签 → sign-client 在发到钱包**之前**就 `Invalid
  chainId` 拒（故手机不弹、非用户拒签）。
- **解**：钱包侧添加并切到 **Arbitrum Sepolia**，重连钱包（新 session 带上该链）→ approveAgent 正常弹签。
  **大佬 2026-07-05 实测：MetaMask 加 Arb Sepolia 后即通。**
- **教训 / 交付约束**：外部钱包用户首次 Enable Trading 前，钱包必须已配 HL 目标网络对应的 EVM 链（testnet=Arb
  Sepolia / mainnet=Arbitrum One）。属 Reown WC 接入层，与方案A/B 正交。
- **✅ UI 已加固（commit 4d717f36）**：`describeEnableTradingError`（遍历 error+cause 链，nktkas
  AbstractWalletError 把 WC 错包进 `.cause`）——`Invalid chainId` → 「请在钱包加/切到 Arbitrum Sepolia 重连再试」、
  拒签→取消提示、deposit→账户未激活；Enable Trading 说明窗对外部钱包**前置**提示「请先切到 <目标网络>」预防该坑。

## 14. `userSetAbstraction`：有仓 / 有挂单 / 有活跃 TWAP 时**禁止离开 unified account**（testnet 实证，官方文档未写）

SIGLA-503 在原生 Mobile 补 Account Type 入口时的 testnet 签名活路径实证。

- **官方文档只写了模式清单，没写切换前置条件**：[Account abstraction modes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)
  列出 Unified Account / Portfolio Margin / Manual（+ 已停用的 DEX Abstraction）与「builder code 地址须在
  standard 模式才计 builder fee」「portfolio margin 与 unified account 每日 50k user actions 上限」，
  **通篇没有一句**说明什么状态下不许切模式。
- **实测（2026-09-05，共享 testnet 账号 `0x6098…4012`，持仓 SOL + BTC）**：Unified → Manual
  （`userSetAbstraction { abstraction: "disabled" }`，master wallet 直签）被 HL 明确拒绝，原文逐字：

  ```
  Cannot disable unified account with open positions, open orders, or active TWAP orders
  ```

- **拒绝是确定态**：拒绝后再读 `info.userAbstraction` 仍是 `"unifiedAccount"`，权威模式一点没动
  （不是「写了一半」）。故壳把这类失败当 **rejected** 渲染即可，不需要 unknown/对账窗口。
- **交付约束**：客户端**不要**自己推导「能不能切」——该边界既没进官方文档，措辞也可能随时变
  （本仓是下游第三方客户端）。Account Type sheet 因此不做任何本地预校验，直接把 HL 的拒绝原文清洗掉
  协议尾巴后原样透出，用户看到的就是 HL 说的那句话（同 SIGLA-100 对 `updateLeverage` 的口径）。
- **发布门**：共享 testnet 钱包只要还挂着仓位 / 挂单 / TWAP，就**跑不出**离开 unified account 的成功
  往返；生产发布前需要一个干净（零仓、零挂单、零活跃 TWAP）的 testnet 账号补这一条成功路径的 QA。

## 15. HL spot assetCtx **不发 `dayBaseVlm`**（perps 发），故现货头部拿不到「币本位 24h 量」

SIGLA-597 给 chart 屏打通现货 candle feed 时，头部四格要照 perps 摆
（24h High / Low / **币本位量** / USD 量），第三格在现货侧没有数据源。

- **官方文档**：[Info endpoint · Spot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot)
  的 `spotMetaAndAssetCtxs` 响应里，asset context 只有
  `dayNtlVlm` / `markPx` / `midPx` / `prevDayPx`（外加 `coin` / `circulatingSupply` /
  `totalSupply` 这几个 spot 专属项）——**没有 `dayBaseVlm`**。
  perps 侧 [Perpetuals](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals)
  的 `metaAndAssetCtxs` 才有它。本仓 ACL 与之一致：`SpotTicker` 无 `dayBaseVlm` 字段，
  perps `Ticker` 有 `dayBaseVlm` + `isDayBaseVlmAvailable`。
- **可换算吗**：不能可靠换算。`dayNtlVlm / markPx` 只是把「24h 名义额」按**当前**价折回币量，
  与真实成交币量在价格波动大的 24h 里差得很远——那是臆造数字，不是派生。
- **落地**：现货 chart 头部第三格改印 **`Market cap`**（`markPx × circulatingSupply`，
  两个字段 spot ctx 都有），格数与摆位与 perps 一致；不留空壳、不塞换算值。
  实测（2026-09-11，mainnet HYPE/USDC，iPhone 17 模拟器）：`Market cap $16.92B`。
- **给后来者**：任何「现货也照 perps 那样显示币本位量」的需求，先回到这条——数据源不存在，
  不是我们没接。要真做，得另找 `candleSnapshot` 的 `v`（币本位成交量）按 24h 累加，
  那是另一条口径，别和 `dayNtlVlm` 混着摆。

## 16. Agents SDK 客户端（`agents@0.30.0`）在 Hermes 上的实测（SIGLA-1656，iPhone 17 模拟器 iOS 26.5）

本地 bot Worker（`wrangler dev`，DO / KV 本地、会话 RPC 远程到 staging）+ DeepSeek 流式回声替身，dev client 走 metro。

- **模块求值**：`agents/react`（静态 import `capnweb` / `partysocket`）、`agents/chat/react`（`ai` / `@ai-sdk/react` / streams）在 Hermes 下求值无报错，无红屏、无 LogBox。capnweb 只被求值、未启用（传输层保持默认 `cf-websocket`）。垫片只需两项：`MessageEvent`、`crypto.randomUUID`（§2 表），补上后连接、流式、取消、续流全部跑通。
- 🔴 **异步 `query` + Suspense 的坑**：`useAgent` 的异步 `query` 在首挂载时经 `use()` 挂起。**没提交的挂载不保留 state**，所以缓存键里任何 `useState` 产出的值（本仓的挂载 id、连接代号）只要放在 Suspense 边界里面，每次重试都是新值 ⇒ 缓存键变 ⇒ 再换一张票 ⇒ 再挂起。实测现象：`POST /ws-ticket` 无限刷屏、从不发 `/ws`、屏一直 Loading。修法：这类值挂在 Suspense 边界**外面**传进来（`useConnectionGeneration`，`screens/bot/chat/useBotChat.ts`）。
- **WS 升级请求带 header**：RN `new WebSocket(url, undefined, { headers: { Authorization } })` 发出的升级请求里，本地 node 服务**收到了** `authorization: Bearer …`（同时带 `origin: http://<host>`）。也就是说 RN 能走 header 鉴权；本仓仍按 SIGLA-1617 用一次性 ticket 走 query，长 token 不进 URL。（只验了 iOS 模拟器，Android 未测。）
- **前后台与「僵尸 OPEN」**：
  - 实测：裸 WebSocket 在后台 33 秒期间 `readyState` 一直是 1；JS 被挂起，帧在原生侧排队，回前台后一次性补投（tick 108～123 在 0.12 秒内到齐），之后正常收帧。**模拟器上没复现僵尸 OPEN**。
  - 这不能外推到真机：真机进后台会被系统掐 socket 或长时间挂起，没测，归真机 QA。
  - 本仓的做法不依赖这个结论：按 ADR-0130，App 一变 `inactive`，屏需求就失效，bot 连接当场主动关闭（1000）；回到 `active` 时开**新一代**连接、现换新票。实测从后台回来约 0.5 秒连上，服务端续流把切走期间的输出补齐（b011 → 回来时 b259 → b300，300 词连续无缺）。
