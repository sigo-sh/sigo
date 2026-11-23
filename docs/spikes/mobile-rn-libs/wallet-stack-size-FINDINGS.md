# EVM / 钱包栈占 JS 包 24.5%：真实用量、重复副本与按需加载 — SIGLA-670

**票**：[SIGLA-670]（从 wayfinder map SIGLA-606 毕业，经 SIGLA-619 判定「不是准入问题、是已准入依赖的按需加载问题」；ADR-0126 §决策 5 记为准入判据的结构性盲区）
**日期**：2026-09-14
**基线 commit**：`9a2643965`（干净工作区；`git status --porcelain` 空）
**基线**：Expo SDK **57.0.21** / RN **0.86.3** / Hermes / React Compiler 已开 · `viem` **2.51.3** · Release 口径（`dev=false, minify=true`）
**判官**：React Native 官方文档 · Expo 官方文档 · Metro 源码（本仓 `node_modules` 实读）· Expo Atlas 实测
**范围**：`apps/mobile` 的 iOS bundle。EVM / 钱包 / 登录栈的**真实用量、物理副本、模块格式、首屏求值图**，以及 Hermes 下按需加载的可行性。
**没做的事**：🔴 **未做任何实现改动**（判据见 §7）· Android 未测（队列裁决，与 SIGLA-609 §4.4 的留白同向）· 未接 `expo-observe`（会引新依赖，票面禁止）· 未动签名 / 下单 / 充提路径。

> 本文是**事实 + 引证**。本票**不提 ADR**——建议的改动（依赖去重 / 登录栈延迟求值）各自需要独立的票 + 实测差，见 §7。

---

## 1. 结论摘要

| # | 票面问题 | 结论 |
|---|---|---|
| 1 | **22% 里多少是真的被执行到的？** | 🔴 **大头是重复副本，不是用量。** EVM/钱包栈实测 **7,273.9 KiB = 全 bundle 的 24.5%**，其中 **约 4.47 MiB（≈ 全 bundle 的 15.4%、这个栈的 63%）是同一份库的多份物理副本 + 同一副本的 CJS/ESM 双格式**：`ox` 在 bundle 里有 **5 份**、`@noble/curves` **5 份**、`abitype` **4 份**、`viem` **2 份且 root 那份 CJS/ESM 并存**。见 §3.1 |
| 1b | **是不是「打包姿势问题」？** | 🔴 **是，而且机制比票面猜的更具体。** Expo SDK 54+ 默认开 tree-shaking，但官方明文**只对 `import`/`export` 语法生效，`module.exports`/`require` 的文件不会被摇**。本仓 **4,546.5 KiB（全 bundle 的 15.3%）的 EVM 代码是 CommonJS 形态**，tree-shaking 碰不到。对照实证：viem 的 `_esm` 构建磁盘 1363 个文件、进包 **324 个（24%）**；`_cjs` 构建磁盘 1362 个、进包 **1043 个（77%）**，其中 **703 个是链定义**——而本仓只用 **5 条链**。见 §3.2 |
| 2 | **能不能按需加载？** | 🔴 **原生生产包上，「分包」这条路官方明说走不通；能动的只有「延迟求值」。** Expo 官方：「Async routes do not support native production apps yet」，且「Apps using the Hermes Engine will not benefit as much from bundle splitting as the bytecode is already memory mapped ahead of time」；RN 官方：RAM bundle 与 Hermes **不兼容**，release 下字节码「loaded to memory on-demand and does not need to be parsed」。⇒ **少打包字节 ≠ 少冷启动**。见 §4 |
| 3 | **Reown 的 3.7% 与 Privy 的关系：是否都在首屏路径上** | 🔴 **两条登录路径都在首屏，而且是模块级副作用。** `src/boot/RootLayout.tsx` 静态 import `readIdentity.tsx`，后者同时静态 import `@privy-io/expo` 与 `@reown/appkit-react-native`；`appKit.ts` 在**模块顶层**就调 `createAppKit(...)`。Atlas 图实测：根 layout 求值前的启动闭包只有 **1,724 模块 / 7.01 MiB**，根 layout 一求值立刻变成 **6,387 模块 / 26.38 MiB（全包的 93%）**，**EVM 栈 100% 落在首屏求值图内**。见 §5 |
| 4 | **收益门槛（冷启动实测差）** | 🔴 **本票拿不到实测差，故按票面判据「不做」。** 冷启动口径是 SIGLA-632 的 `expo-observe` 四指标，而 **SIGLA-632 仍是 Todo、`expo-observe` 未装**（`apps/mobile/package.json` 无该依赖）；装它 = 引新依赖，票面明令禁止。⇒ 结论写进本文，实现留给后续票。见 §6 |

**一句话**：这 24.5% 里**约三分之二是打包产物的重复，不是业务真的用了这么多代码**；但**在 Hermes 上删字节换不来冷启动**，真正值钱的是**把登录栈挪出首屏求值图**——而那需要先有冷启动度量。

---

## 2. 口径与复现

```sh
cd apps/mobile
EXPO_ATLAS=1 npx expo export --platform ios --output-dir <scratch>/dist
# atlas.jsonl 落 apps/mobile/.expo/atlas.jsonl（本轮 73,708,269 B = 70.3 MiB）
```

🔴 `.expo/atlas.jsonl` 含每个模块的原始与转换后源码，Expo 官方要求按机密源码对待，**不得进仓**（SIGLA-609 §4.1 已立此约束）。本轮产物全部落 scratchpad，跑完删除；仓内只留本文的聚合数字。

| 指标 | 本轮（`9a2643965`） | SIGLA-609 首测（`31645cc35`，iOS） |
|---|---|---|
| Hermes bytecode | **20,108,263 B** | 19,995,136 B |
| 模块数 | **6,900** | 6,732 |
| transformed JS 合计 | **29.01 MiB** | 28.70 MiB |

`20,108,263 B` 与 SIGLA-671 收口时报的 `.hbc` 数字**逐字节一致** ⇒ before 基线以当前 HEAD 重测成立，未沿用票面里 609 的旧数字。

归因口径沿用 609：**transformed 源码字节数**（Metro 转换后、Hermes 编译前），不是 Hermes 字节码的逐包占用。百分比只作**相对量级**使用，**不得**当作「删掉 X 就省 Y MiB 字节码」的承诺（§8）。

聚合脚本：`~/sigla-evidence/SIGLA-609/atlas-agg.py`（609 留下的）+ 本轮新写的一次性分析脚本（物理副本/格式拆分、反向依赖图、启动闭包、what-if 剪边）。**聚合结果与脚本存 Git 外证据目录 `~/sigla-evidence/SIGLA-670/`**（`atlas-ios.json` + `*.py` + `export.log`）；`atlas.jsonl` 已删除。

---

## 3. Q1：22% 里多少是真的被执行到的

### 3.1 物理副本与双格式——按「谁把它带进来的」拆开

同一个包名在 bundle 里可能有**多份物理副本**（版本不兼容 → pnpm 嵌套），同一份副本又可能**CJS 与 ESM 双份都进包**（不同 import 点解析到不同构建）。609 的 per-package 归因把它们合并成一行，看不见这层。拆开后：

| 包 | 物理副本（嵌在谁下面） | 格式 | KiB | 模块 |
|---|---|---|---|---|
| `viem` | `<root>` | **CJS** | **1,592.3** | 1,043 |
| `viem` | `<root>` | **ESM** | **962.7** | 324 |
| `viem` | `@privy-io/are-addresses-equal` | CJS | 414.9 | 163 |
| `ox` | `@polymarket/client` | ESM | 765.0 | 95 |
| `ox` | `@walletconnect/core` | CJS | 308.0 | 86 |
| `ox` | `@reown/appkit-react-native` | CJS | 308.0 | 86 |
| `ox` | `viem` | CJS | 298.6 | 72 |
| `ox` | `@privy-io/are-addresses-equal` | CJS | 106.4 | 26 |
| `@noble/curves` | `ox` | CJS | 489.1 | 30 |
| `@noble/curves` | `@polymarket/client` | ESM | 249.3 | 15 |
| `@noble/curves` | `@scure/bip32` | ESM | 133.1 | 7 |
| `@noble/curves` | `@scure/bip32` | CJS | 132.3 | 7 |
| `@noble/curves` | `viem` | CJS | 125.3 | 9 |
| `@noble/curves` | `viem` | ESM | 120.1 | 7 |
| `@noble/curves` | `@privy-io/are-addresses-equal` | CJS | 119.1 | 7 |
| `@scure/bip39` | `<root>` | ESM / CJS | 177.8 / 176.8 | 11 / 11 |
| `abitype` | `ox` · `viem`×2 · `<root>`×2 · `@privy-io/are-addresses-equal` | 混 | 332.5 合计 | 154 |
| `@noble/hashes` | `<root>`×2 · `@nktkas/hyperliquid` | 混 | 271.1 合计 | 32 |
| `@noble/ciphers` · `@scure/base` · `@scure/bip32` | `<root>`，各自 ESM/CJS 双份 | 混 | 181.3 合计 | 8 |
| | | **合计** | **7,273.9 KiB** | **2,195** |

**7,273.9 KiB = 全 bundle 的 24.5%**（609 报 22.1%，口径差在 609 没把嵌套副本算进各自包名）。

物理副本数（`node_modules` 实查，版本确有偏移）：

* `ox`：**5 份进包**（磁盘上 mobile 图内 `0.9.3` / `0.14.25` / `0.14.27` / `0.14.34`）
* `@noble/curves`：**5 份进包**（`1.9.1` / `1.9.7`）
* `abitype`：**4 份进包**（`1.2.3` / `1.2.4`）——ox · viem · `<root>` · @privy-io/are-addresses-equal，其中 viem 与 `<root>` 两份还各自 CJS/ESM 双格式
* `viem`：**2 份进包**（root `2.51.3` + `@privy-io/are-addresses-equal` 的 `2.56.0`）

**去重后的下界**（每个包只留「最大的那一份副本 + 一种格式」，不假设跨副本能取并集的更优解）= **2,699.8 KiB（2.64 MiB）** ⇒ **重复浪费 = 4,574.1 KiB（4.47 MiB）= 全 bundle 的 15.4%，占这 24.5% 的 63%。**

⇒ **票面第 1 问的答案：这 22% 里被真正用到的业务代码远小于 22%；大头是重复副本与双格式。**

### 3.2 为什么 tree-shaking 没救回来——CJS 形态

Expo 官方（Tree shaking and code removal）：

> Tree-shaking is **enabled by default in SDK 54 and later**.
> Tree-shaking only runs in production bundles and **can only run on modules that use `import` and `export` syntax. Files that use `module.exports` and `require` will not be tree-shaken.**

本仓确在生效路径上：`getDefaultConfig(apps/mobile).transformer.getTransformOptions(…, {dev:false, platform:'ios'})` 实测返回 `{"transform":{"experimentalImportSupport":true,"inlineRequires":false}}`。

**对照实证（同一个 `viem@2.51.3`，同一次 export）**：

| 构建 | 磁盘 `.js` 文件数 | 进包模块数 | 留存率 |
|---|---|---|---|
| `viem/_esm` | 1,363 | **324** | **24%** |
| `viem/_cjs` | 1,362 | **1,043** | **77%** |

`_cjs` 那 1,043 个（root 副本口径）里，**703 个是 `_cjs/chains/definitions/*`（611.8 KiB）+ `_cjs/chains/` 另 2 个模块（155.9 KiB，含 `index.js` barrel）= 767.7 KiB**。磁盘上 `_cjs/chains/definitions` 正好 **703 个 `.js`** ⇒ **链定义 100% 全量进包**，而本仓（mobile 可达面）只用 **5 条链**：`arbitrum` / `arbitrumSepolia` / `hyperEvm` / `hyperliquidEvmTestnet` / `polygon`。对照：`_esm/chains/definitions` 磁盘上同为 703 个文件，**进包 0 个**。

**⇒ 同一个 barrel，ESM 那边摇掉了，CJS 那边一个不落全进来。** 这就是票面猜的「打包姿势问题」，机制坐实。

分格式小计：

| | KiB | 占全 bundle |
|---|---|---|
| **CommonJS 形态（tree-shaking 按官方文档碰不到）** | **4,546.5** | **15.3%** |
| ESM 形态（tree-shaking 生效） | 2,727.3 | 9.2% |

### 3.3 为什么有的 import 落到 CJS、有的落到 ESM

Metro 的 package-exports 条件匹配（本仓 `node_modules/metro-resolver/src/utils/matchSubpathFromExportsLike.js:18`）：

```js
const conditionNames = new Set([
  "default",
  context.isESMImport === true ? "import" : "require",
  ...context.unstable_conditionNames,
  ...
]);
```

本仓 `unstable_conditionNames` 实测为 **`[]`**，而 `viem` 的 exports 每个子路径都是 `{types, import, default}` ⇒ **条件集退化成「`isESMImport` 说了算」**：`true` 走 `_esm`，`false` 走 `_cjs/`（`default`）。本地起 `metro-resolver` 复现，对 `viem/chains` 与 `viem/accounts` 两个 specifier 均逐条命中该行为。

Atlas 图里的**实际落点**（「从 viem 外部指进来」的入口模块全集）：

| 解析结果 | 由谁指进来 |
|---|---|
| `_esm/index.js`（裸 specifier `viem`） | `contexts/account` ×7 · `contexts/funds` ×6 · `contexts/prediction` ×3 · `@privy-io/*` ×3 · `@polymarket/*` ×5 |
| `_cjs/chains/index.js`（`viem/chains`） | `apps/mobile/src/platform/auth/appKit.ts` · `readIdentity.tsx` · `contexts/account/src/infrastructure/ensureWalletChain.ts` · `contexts/prediction/.../fetchWithdrawalQuote.ts` · `PolygonChainReader.ts` · `@polymarket/client/dist/viem.js` · `@privy-io/js-sdk-core/dist/esm/index.mjs` |
| `_cjs/accounts/index.js`（`viem/accounts`） | `apps/mobile/src/platform/auth/agentKeyStore.ts` · `contexts/account` ×3 · `@polymarket/client/dist/viem.js` |
| `_cjs/utils/index.js` · `_cjs/actions/index.js` | `@privy-io/*` · `@polymarket/client` |

规律是**按 specifier 形态分的**：**裸包名 → ESM，子路径 → CJS**，与「谁 import 的」无关——同一个文件（`contexts/account/src/infrastructure/localAgentKey.ts`）里 `from "viem"` 落 ESM、`from "viem/accounts"` 落 CJS；同一个第三方 `.mjs`（`@privy-io/js-sdk-core`）里也是 `viem` 落 ESM、`viem/chains` 落 CJS。

🔴 **未解**：`isESMImport` 由 Metro 的源码位置谓词决定（`node_modules/metro/src/ModuleGraph/worker/collectDependencies.js:355-362`，`unstable_isESMImportAtSource(loc)`）。**为什么子路径 import 语句在这一步被判成非 ESM，本轮没查清**——本地 resolver 复现证明了「条件一翻，构建就换」，但复现不出真实管线里裸/子路径的这道分叉。这是后续票的**第一顺位问题**：它一旦解开，`viem/chains` 就能落到可摇的 ESM 侧，§3.2 那 767.7 KiB 是直接候选。

### 3.4 🔴 改我们自己的 import 姿势救不了

票面允许「若确认是打包姿势问题 ⇒ 改 import 姿势，在本票做」。**实测证明这条路在本仓是死的**：

* `viem` 的 exports 只有 27 个键、**没有按链的子路径**（无 `viem/chains/definitions/arbitrum`），`unstable_enablePackageExports` 默认 `true` ⇒ 深路径进不去。
* 就算我们五个 import 点全部改写/自持链常量，**`@polymarket/client/dist/viem.js` 与 `@privy-io/js-sdk-core` 仍然 import `viem/chains`** ⇒ 那 703 个链定义**照样进包，净收益 0**。
* 同理，裸 `viem` 的 root barrel 被 `@privy-io/expo` / `@privy-io/ethereum` / `@polymarket/clob-client-v2`（4 个文件）钉住，改我们的 `from "viem"` → `from "viem/utils"` 一样省不下来。

⇒ **杠杆不在 import 点上**，在 ① Metro 的解析条件（§3.3 的未解项）② 依赖图去重（pnpm overrides）。两者都不在本票的改动边界内，且后者直接动签名栈的密码学库版本（§7）。

---

## 4. Q2：Hermes 下按需加载到底省不省

**官方结论有三条，方向一致：**

1. **原生生产包不支持路由级分包。** Expo Async Routes：「**Async routes do not support native production apps yet.**」「When bundling for production **on native platforms**, all suspense boundaries **will be disabled**.」
2. **就算能分，Hermes 也拿不到多少。** 同页：「**Apps using the Hermes Engine will not benefit as much from bundle splitting as the bytecode is already memory mapped ahead of time.**」
3. **RAM bundle 这条老路已死。** RN 官方 Optimizing JavaScript loading：RAM bundles「**Not supported when using Hermes.** Hermes bytecode is not compatible with the RAM bundle format, and provides the same (or better) performance in all use cases.」同页对 release 的描述：「JavaScript code is fully compiled to bytecode ahead of time. **Bytecode is loaded to memory on-demand and does not need to be parsed** like plain JavaScript does.」

⇒ **票面那句「`unpackedSize` 与 bundle 占比不等于启动期解析成本」是对的，而且比预想的更绝对：在 Hermes release 下，进了包但没被 `require` 到的模块，其启动成本接近 0（只占磁盘 / IPA 体积与地址空间，不占 parse 时间）。**

**那还剩什么可动的？只有「延迟求值」——把模块从首屏的 `require` 链上摘下去。** 两个前提事实：

* 本仓 **`inlineRequires: false`**（实测，见 §3.2）。RN 官方说 CLI 会自动内联 `require`（但不内联 `import`），本仓的 Expo 生产口径是关的；Atlas 里 `ensureWalletChain.ts` 的产物也确实是 `var _viemChains = require(_dependencyMap[0]);` 提在工厂函数顶部 ⇒ **静态 import 图 = 求值图，逐级同步展开。**
* expo-router 的 `require.context` 虚拟模块**本来就是懒的**：`apps/mobile/app?ctx=…` 产物是 `Object.defineProperties({}, { "./(tabs)/trade.tsx": { get() { return require(…) } }, … })`，路由模块只有被取到才求值。

⇒ **RN 侧真正可用的手段只有一条：让首屏不要静态 import 那些模块**（动态 `require()` / `React.lazy` 放在门后）。它**省不了一个字节**的包体积，**只可能省模块求值时间**——而模块求值时间必须实测，这就落回 Q4。

---

## 5. Q3：Reown 的 3.7% 与 Privy，是否都在首屏加载路径上

### 5.1 代码事实

`apps/mobile/app/_layout.tsx` 只有一行 `export { RootLayout as default } from "../src/boot/RootLayout"`。`src/boot/RootLayout.tsx` 顶部**静态** import：

* `"@walletconnect/react-native-compat"`（第 7 行，文件首条，ADR-0058 要求它先于任何 `@reown/*` 求值）
* `PrivyAuthProvider` ← `../platform/auth/readIdentity`
* `LoginSheet` ← `../screens/account/LoginSheet` · `EnableTradingSheet` ← `../screens/account/EnableTradingSheet`

`src/platform/auth/readIdentity.tsx` 同时静态 import **两条登录路径**：`@privy-io/expo`（`PrivyProvider` / `usePrivy` / `useEmbeddedEthereumWallet`）与 `@reown/appkit-react-native`（`AppKit` / `AppKitProvider` / `useAccount` / `useAppKit` / `useProvider`），外加 `viem/chains`。

🔴 `src/platform/auth/appKit.ts` 的 `createAppKit({...})` 写在**模块顶层**（`export const appKit = walletConnectProjectId === null ? null : createAppKit({…})`）——只要配了 `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID`，**这不只是「解析了代码」，是启动时真的跑了一次 AppKit 初始化**。

### 5.2 Atlas 图实证：根 layout 一求值，93% 的包就进了启动闭包

从 `apps/mobile/index.js` 出发做前向可达闭包，把 expo-router `require.context` 的懒 getter 边按「哪些路由被求值」分档：

| 启动闭包 | 模块数 | transformed | 其中 EVM/钱包栈 |
|---|---|---|---|
| 仅 bootstrap（尚未取任何路由模块） | 1,724（25%） | 7.01 MiB | **45.6 KiB（0.6%）** |
| ＋ `app/_layout.tsx` | **6,387（93%）** | **26.38 MiB** | **7,273.9 KiB（100% 的栈）** |
| ＋ `app/index.tsx` | 6,389（93%） | 26.38 MiB | 同上 |
| ＋ `(tabs)/_layout.tsx` ＋ `(tabs)/trade.tsx` | 6,614（96%） | 27.58 MiB | 同上 |
| 全部路由 | 6,900（100%） | 29.01 MiB | 同上 |

**⇒ 票面第 3 问的答案：两条登录路径都在首屏路径上，而且不是「顺带被打进包」，是「启动时被真的求值」。** expo-router 给的路由级惰性，被根 layout 的静态 import 清单基本抵消——**根 layout 一求值就把整包的 93% 拖进求值图。**

### 5.3 剪边 what-if（只剪 Atlas 图上的边，未改代码）

| 假想剪掉的边 | 启动闭包模块数 | transformed | EVM 栈 |
|---|---|---|---|
| 基线（＋ layouts ＋ trade tab） | 6,614 | 27.58 MiB | 7,273.9 KiB |
| `RootLayout ↛ readIdentity` | 5,783（**−831**） | 23.63 MiB（**−3.95 MiB**） | 6,022.5 KiB（−1,251.4） |
| ＋ `↛ LoginSheet` ＋ `↛ EnableTradingSheet` | 5,300（**−1,314**） | 21.46 MiB（**−6.11 MiB**） | 5,291.0 KiB（−1,982.9） |
| `RootLayout ↛ @walletconnect/react-native-compat` | 6,614（**±0**） | ±0 | ±0 |

两条要读出来的：

* **上限是「少求值 1,314 个模块 / 6.11 MiB 的 transformed 代码」**，这是延迟登录栈能买到的最大值——**折算成毫秒是多少，本票测不出（§6）**。
* **EVM 栈只走掉 27%**：剩下 5,291 KiB 由 `contexts/funds` / `contexts/prediction` / `@polymarket/*` / `@nktkas/hyperliquid` 从行情与交易路径拖进来。⇒ **「钱包相关代码只在登录 / 签名 / 充提路径上用」这条票面前提，对 `@reown/*`+`@privy-io/*` 成立，对 `viem`/`ox`/`@noble/*` 不成立**——它们同时是 Polymarket 与 HL 读路径的依赖。
* `@walletconnect/react-native-compat` 单剪为 0，是因为它同时被 `appKit.ts` 首行拉着；它不是独立的贡献源。

### 5.4 登录 / 钱包家族的体积账（含各自嵌套副本）

| 家族 | 仅自身代码 | 含其嵌套的 EVM 副本 |
|---|---|---|
| `@reown/*` | 1,141.8 KiB（3.8%） | 2,288.6 KiB（7.7%） |
| `@walletconnect/*` | 884.2 KiB（3.0%） | 1,002.1 KiB（3.4%） |
| `@polymarket/*` | 712.9 KiB（2.4%） | 1,921.3 KiB（6.5%） |
| `@privy-io/*` | 438.0 KiB（1.5%） | 1,336.9 KiB（4.5%） |

「仅自身代码」口径下 `@reown/*` = **3.8%**，与 609 报的 ~3.7% 对上（交叉校验通过）。

---

## 6. Q4：收益门槛——为什么本票拿不到冷启动实测差

票面把冷启动口径钉死在 **SIGLA-632 的 `expo-observe` 四指标**（cold launch / bundle load / TTR / TTI）。事实：

* **SIGLA-632 状态 = Todo**，AC 第一条就是「装 `expo-observe@~57.0.20`」。
* `apps/mobile/package.json` 实查**无 `expo-observe`**（`dependencies` / `devDependencies` 均无）。
* 票面同时硬约束「🔴 **不要引新依赖**」。

⇒ **两条约束在本票内不可同时满足**：要么引依赖（违规），要么没有票面认可的冷启动口径。

另外两条也挡在前面：

* 有效的对照差需要**先把改动做出来**（延迟求值 / 改解析条件），而那属票面定义的「架构改动，先写 ADR 再说」；
* RN 官方明确性能必须在 **release build** 上测（dev 模式 JS 线程严重劣化）；本仓 iOS Release 构建 + 真机跑冷启动，正是 SIGLA-632 未完成的 AC。

**⇒ 按票面判据「拿不到实测差 ⇒ 不做，把结论写进 FINDINGS」，本票不做按需加载。** 本节即该结论的落点。

**后续票要跑的实验（口径已备好，照抄即可）**：

1. 先落 SIGLA-632（装 `expo-observe`、`ObserveRoot` 包根布局、splash 后 `markInteractive()`、iOS Release 构建 + 真机），拿到当前 HEAD 的 cold launch / bundle load / TTR / TTI 四项基线。
2. 再做 §5.3 的「把 `readIdentity` / `LoginSheet` / `EnableTradingSheet` 移出根 layout 静态 import」，同机同口径复测。
3. **判据**：TTI 差**若 < 测量噪声**（按 609 协议：P95 从原始毫秒数组重算，样本不足该轮作废）⇒ 不做，把负结果也写进 FINDINGS；差显著才推进，并按现状约束补 **testnet QA**（登录 / approveAgent / 下单全链路，web 与 mobile 各自验）。

---

## 7. 建议

### 7.1 本票**不做实现**——逐条对照票面判据

| 票面判据 | 本轮事实 | 处置 |
|---|---|---|
| 「若是**打包姿势问题** ⇒ 改 import 姿势可在本票做」 | 是打包姿势问题，**但杠杆不在 import 点**：我们的五个 `viem/chains` import 点全改掉，第三方（`@polymarket/client` / `@privy-io/js-sdk-core`）仍把同一个 CJS barrel 拉进来，**净收益 0**（§3.4） | **不做** |
| 「若要做**按需加载 / 路由级分割** ⇒ 先写 ADR + 必须有冷启动实测差」 | 原生生产包不支持路由级分割（官方）；可做的是「延迟求值」，属架构改动；冷启动实测差**在零新增依赖约束下拿不到**（§6） | **不做**，结论落本文 |
| 「🔴 绝对不要为了省字节动签名 / 下单 / 充提路径的正确性」 | 唯二有量级收益的杠杆（pnpm 去重、Metro 解析条件）**都直接改签名栈跑的密码学库版本或构建**：`ox` 0.9.3↔0.14.34、`@noble/curves` 1.9.1↔1.9.7 跨在 WalletConnect / Privy / Polymarket 的签名依赖上 | **不做**，且不建议在没有 testnet QA 的票里做 |
| 改动边界（允许碰 `apps/mobile/package.json` / `pnpm-lock.yaml`） | 去重需要 **workspace 根**的 `pnpm.overrides`，`apps/mobile/package.json` 改不动它 | 超边界，不做 |

**⇒ 本票交付 = 本 FINDINGS + 两张后续票的建议，零代码改动。**

### 7.2 建议：**有条件做**，拆两张票、按顺序

**票 A（先做，收益确定、风险低）：修 Metro 解析条件，把 `viem` / `ox` 的子路径导入落到可摇的 ESM 侧。**

* 前置：解开 §3.3 那个未解项（为什么子路径被判成非 ESM 导入）。
* 候选做法：在 `apps/mobile/metro.config.js` 的 `resolveRequest` 链上给 `viem` / `ox` 显式补 `unstable_conditionNames: ["import"]`（与仓内既有的 `isows` / `valtio` / `jose` 三条同形，都是「按包逐一覆盖解析条件」）。
* 收益（Atlas 口径，上限）：CJS 侧 4,546.5 KiB 中最直接的一块是 `viem/_cjs/chains` 的 **767.7 KiB**——ESM 侧同一 barrel 的链定义**进包数为 0**。
* **blast radius**：🔴 **改的是签名栈实际运行的 viem 构建（CJS → ESM）**。源码同源、行为应等价，但这是**登录 / approveAgent / 下单 / 充提全链路的运行时替换**，按仓内现状约束**必须 testnet QA 跑通**（web 与 mobile 各自验）。改动面：`apps/mobile/metro.config.js` 一处 + 一次 Atlas 前后对照。**不碰任何业务代码。**
* 度量：Atlas 前后（本文 §2 口径）+ `.hbc` 字节数。**注意这是体积主张，不是性能主张**——不许拿它声称冷启动收益。

**票 B（依赖 SIGLA-632，收益待测）：把登录栈移出首屏求值图。**

* 前置：**SIGLA-632 落地**（`expo-observe` 四指标可读），否则连判据都没有。
* 做法：`RootLayout` 不再静态 import `readIdentity` / `LoginSheet` / `EnableTradingSheet`；`appKit.ts` 的模块级 `createAppKit(...)` 改成首次需要时惰性建。
* 收益上限：少求值 **1,314 模块 / 6.11 MiB transformed**（§5.3）。**字节收益为 0**（Hermes 下字节本就按需 mmap）。
* **blast radius**：🔴 **最高。** 动的是登录身份来源与 AppKit 生命周期——`readIdentity` 是 ADR-0013 / ADR-0058 的归一点，`appKit` 的 provider 是签名入口。求值顺序还压着一条硬约束：`@walletconnect/react-native-compat` **必须先于任何 `@reown/*` 求值**（ADR-0058），惰性化很容易破坏它。⇒ **必须先写 ADR**（「首屏求值图边界」是架构决策），再实现，再 testnet QA。
* **判据**：冷启动 TTI 差不显著 ⇒ **不做**，把负结果写进 FINDINGS。

**不建议做**：pnpm `overrides` 强行统一 `ox` / `@noble/curves` / `abitype` / `viem` 版本。收益虽大（4.47 MiB 重复的大部分），但它把 WalletConnect / Privy / Polymarket 三套签名实现钉到未经它们验证的密码学库版本上——**收益是体积，代价是签名正确性**，不划算。若日后要做，得单独立票 + ADR + 三条签名链路各自的 testnet 实证。

---

## 8. 限制与不可复现因素

* 归因口径是 **transformed 源码字节**，不是 Hermes 字节码的逐包占用；Hermes 编译不保持逐模块线性关系。**所有百分比只作相对量级**，不构成「删掉 X 省 Y MiB 字节码」的承诺。
* §5.3 的 what-if 是**在 Atlas 静态图上剪边**，不是真的改代码重打包。它给的是「求值图上限」，不是实现后的实测值。
* §5.2 的启动闭包按「静态 import 边全部为同步求值」建模，依据是本仓 `inlineRequires: false` 的实测与 Atlas 产物形态；`require.context` 的懒 getter 已单独建模。仍有一类未建模的边：第三方包内部的函数内 `require()`（延迟求值）会让真实首屏求值量**小于**表中数字。
* `EXPO_ATLAS` 会改变 Metro 的序列化路径，**Metro bundle 耗时不能当构建性能基线**（沿用 609 §6）。
* 🔵 **Android 未测**（队列裁决）。本文所有数字与结论均为 **iOS**。与 SIGLA-609 §4.4 的 Android 运行时留白同向：**本文不以「低端 Android 兑现最明显」作任何论据**。
* 🔴 **本文没有任何运行时数字**。全部结论是「代码事实 + 打包事实 + 官方文档」，性能相关的主张一律标注为「待实测」。按 ADR-0126 决策 3，**包体积占比不是性能主张**。
* §3.3 的 `isESMImport` 分叉机制**未查清**，是票 A 的前置。

---

## 9. 引证

**React Native 官方**

* Optimizing JavaScript loading（release 下字节码 AOT 编译、按需载入内存、无需解析；RAM bundle 与 Hermes 不兼容；`require` 自动内联而 `import` 不内联，且内联会改变求值顺序甚至让某些模块永不求值）：<https://reactnative.dev/docs/optimizing-javascript-loading>
* Performance（务必在 release build 测性能）：<https://reactnative.dev/docs/performance>

**Expo 官方**

* Tree shaking and code removal（SDK 54+ 默认开启；只对 `import`/`export` 语法生效，`module.exports`/`require` 不被摇；仅生产包；side-effect 模块不移除）：<https://docs.expo.dev/guides/tree-shaking/>
* Async Routes（「Async routes do not support native production apps yet」；原生生产构建禁用 suspense 边界；Hermes 因字节码已 mmap 而从分包获益有限）：<https://docs.expo.dev/router/reference/async-routes/>
* Analyzing bundle size / Expo Atlas（`EXPO_ATLAS=true`；`atlas.jsonl` 按机密源码对待）：<https://docs.expo.dev/guides/analyzing-bundles/>
* `expo-observe` SDK 参考：<https://docs.expo.dev/versions/latest/sdk/observe/> ｜ EAS Observe 指标定义：<https://docs.expo.dev/eas/observe/reference/metrics/>

**本仓源码 / 依赖实读（`9a2643965`）**

* Metro 条件匹配：`node_modules/metro-resolver/src/utils/matchSubpathFromExportsLike.js:18`
* Metro `isESMImport` 判定：`node_modules/metro/src/ModuleGraph/worker/collectDependencies.js:355-362`
* `viem@2.51.3` exports（27 个键，无按链子路径；`.` 与 `./chains` 同为 `{types,import,default}`）：`node_modules/viem/package.json`
* 首屏静态 import 链：`apps/mobile/app/_layout.tsx` → `apps/mobile/src/boot/RootLayout.tsx:7,31,44,45` → `apps/mobile/src/platform/auth/readIdentity.tsx:6,7-14,15` → `apps/mobile/src/platform/auth/appKit.ts:10,13,14,36-39`
* 解析条件覆盖的既有先例（`isows` / `valtio` / `jose`）：`apps/mobile/metro.config.js`

**本仓实测（2026-09-14，iOS，Release 口径）**

* `.hbc` = 20,108,263 B ｜ 模块 6,900 ｜ transformed 29.01 MiB
* EVM/钱包栈 7,273.9 KiB / 24.5%（CJS 4,546.5 / 15.3% · ESM 2,727.3 / 9.2%）
* 启动闭包：bootstrap 1,724 模块 → ＋根 layout 6,387 模块（93%）
* 生产 transform 选项：`{"experimentalImportSupport":true,"inlineRequires":false}`

**相关**

* SIGLA-609 FINDINGS（Atlas 口径、per-package 归因、Android 留白、协议四条）：[`perf-baseline-FINDINGS.md`](./perf-baseline-FINDINGS.md)
* ADR-0126 §决策 3（性能主张须附本仓实测数字）/ §决策 5（准入判据的结构性盲区）
* ADR-0041 / ADR-0058（Privy embedded × Reown 外部钱包两条登录路径）
