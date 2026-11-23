---
status: accepted
date: 2026-09-11
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 移动端图片层：expo-image 全量替换裸 RN Image，显式 `memory-disk`，关掉 libdav1d

## Status

accepted（2026-09-11，wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 的决策票 [SIGLA-612](https://linear.app/forsigner/issue/SIGLA-612) grilling 产出）。

事实底座 = SIGLA-612 的 spike FINDINGS（[`docs/spikes/mobile-rn-libs/image-layer-expo-image-FINDINGS.md`](../spikes/mobile-rn-libs/image-layer-expo-image-FINDINGS.md)，对 Expo 官方 docs、RN 0.86.3 源码、`expo-image@57.0.5` 发行物解包、线上 CDN 响应头逐条实证）。

不 supersede 任何 ADR。与 [ADR-0122](./0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md) 有一处交界：0122 决策 2 把 `Coin.tsx:84` 的 `withTiming` 记为全仓仅有的 2 处之一，本 ADR 决策 4（改用内置 `transition`）连带决策 6（孤儿清理）删掉它 ⇒ **0122 决策 2 的实测基线从 2 处降为 1 处**，其复核条件 3（`withTiming` > 10）不受影响。

## 背景

本票开票时的问题陈述是：**「19 处裸 RN `Image` 该不该换成 `expo-image`？最直接的受益面是币种 logo——现在没有缓存层，行情列表滚动时重复拉取。」**

调研把这句话的**两个前提都证伪了**，本 ADR 因此裁的是一个与票面不同的问题。

### 🔴 前提一「19 处」不成立 —— 实际 3 处

穷举 `apps/mobile`（含 `app/` / `src/` / `webview-src/` / 脚本）：

| 口径 | 实测 |
| -- | -- |
| `import { Image } from "react-native"` | 2 文件 |
| `<Image` JSX 渲染点 | 2 处 |
| `<Animated.Image`（reanimated 包装的同一个 RN `Image`） | 1 处 |
| **渲染点合计** | **3 处 / 3 文件** |
| `ImageBackground` · `expo-image` 既有用法 · 第三方图片库 | 0 / 0 / 0 |
| **本地 asset / `require()` 图片** | **0 处** |

⇒ 票面第 2 项要求的「哪些是本地 asset（换了无收益）」**在当前代码里是空集**，3/3 全是远程图。19 出自 SIGLA-606 现状基线表（SDK 54 / RN 0.81.4 时代），口径已漂——与 SIGLA-609 订正「12 处 FlatList」→「10 文件 / 24 处」同型。

### 🔴 前提二「没有缓存层」不成立 —— 四层都在

| 层 | 实测 | 证据 |
| -- | -- | -- |
| manifest 请求 | React Query `staleTime 5min` / `gcTime 24h`，同 queryKey 全局 dedupe，且开机预取 | `useAssetLogo.ts:10-16`、`boot/RootLayout.tsx:68` |
| 图片 URL | 内容寻址 + `cache-control: public, max-age=31536000, immutable` | `packages/asset-branding/src/manifest.ts:94-103`；线上 HEAD 实测 `cf-cache-status: HIT` |
| 平台原生缓存 | `Coin.tsx:67` 已显式 `cache: "force-cache"` | RN 0.86.3 源码 |
| `loadedAssetLogos` | 🔴 **不是缓存**——9 行，一个 `Set<string>`，唯一用途是决定**要不要播那 100ms 淡入**。不缓存字节、不挡请求 | `loadedAssetLogos.ts:1-9`、`Coin.tsx:61` |

票面「没有缓存层」大概率来自第四层的命名误读。

⚠️ 顺带修正一条 RN 官方文档的过期信息：`ImageCacheEnum` 被 [RN docs](https://reactnative.dev/docs/image) 标为 iOS-only，**但 RN 0.86.3 源码里 Android 也实现了**——`ReactImageView.kt:319-328` → `ReactOkHttpNetworkFetcher.kt:43-56` 把 `force-cache` 翻成 OkHttp `maxStale(MAX)`。

⇒ **「缓存缺失」这个收益面不存在。本 ADR 裁的是下面两条真实存在的缺陷。**

## 决策

### 决策 1：引入 `expo-image`，三处渲染点全量替换

准入六判据（SIGLA-606「全过才准入」，判据⑥ 按 [SIGLA-620](https://linear.app/forsigner/issue/SIGLA-620) 三态）逐条：

| 判据 | 结论 | 证据 |
| -- | -- | -- |
| ① New Architecture | ✅ | Expo 官方原话「As of SDK 53, all `expo-*` packages in the Expo SDK support the New Architecture (including bridgeless)」；包内 `expo-module.config.json` 声明 `apple.modules: ["ImageModule"]` / `android.modules: ["expo.modules.image.ExpoImageModule"]`，走 Expo Modules API |
| ② config plugin / 纯 JS | ✅ | `app.plugin.js` 存在且**可选**，唯一 prop 是 iOS 的 `disableLibdav1d`；不装也能用 |
| ③ 双端对等 | ✅ | 两处不对等（`enableLiveTextInteraction` iOS 16+、`recyclingKey`/`clear*Cache` 无 Web）均不落本仓用例。podspec `:ios => '16.4'`，本仓实际部署目标**实测 = 16.4**（无 override、无 `expo-build-properties`，走 SDK 57 模板默认），零缺口 |
| ④ 近 12 个月维护 | ✅ | `57.0.5` 发布于 2026-09-11；57.0.x 三个月连发六版；CHANGELOG 有 Android bug fix 条目 |
| ⑤ 可退出 | ✅ | 3 处渲染点 + 1 条依赖。⚠️ `resizeMode` ↔ `contentFit` **不是 1:1**（RN 有 `stretch`/`repeat`，expo-image 对应 `fill` / 无 repeat） |
| ⑥ Expo 矩阵（三态） | ✅ **①态** | `node_modules/expo/bundledNativeModules.json` pin `~57.0.4`，`expo install` 装 `57.0.5`，对齐 ⇒ **无需 `expo.install.exclude` 登记**，无复核条件 |

**范围 = 3 处全换**，不留混用稳态：

| # | `file:line` | 图源 |
| -- | -- | -- |
| 1 | `apps/mobile/src/ui/Coin.tsx:66` | 自有 R2 CDN（币种 logo，22 个 `<Coin>` 调用点） |
| 2 | `apps/mobile/src/screens/prediction/PredictionThumb.tsx:24` | Polymarket 第三方 CDN |
| 3 | `apps/mobile/src/screens/prediction/browse/GameCardBody.tsx:19` | Polymarket 第三方 CDN |

不选「只换 `Coin.tsx`」的理由有二：① 同一 App 并存两种 Image 组件是更差的稳态，下一个人不知道该用哪个；② 第 2/3 处的图源是 Polymarket 第三方 CDN，缓存头不由本仓控制（与自有 R2 的 `immutable` 不同），恰是磁盘缓存收益最大处。

### 决策 2：引入的实质理由是两条已存在的缺陷，不是「缓存缺失」

🔒 **本 ADR 的收益主张只建立在这两条上。任何「expo-image 更快」的泛论不在本裁决的支撑范围内。**

#### 缺陷 A：iOS 每次进后台无条件清空解码图缓存

RN 的 `RCTImageCache` 在 `UIApplicationWillResignActiveNotification` 与内存警告时**整体清空**（`Libraries/Image/RCTImageCache.mm:48-54` 注册、`:62-68` `clearCache`）⇒ 每次从后台回到行情页，所有 logo 重新解码。

expo-image 走 `SDImageCache.shared`（`ios/ImageLoader.swift:10`），其内存层的清空触发条件**不同**——SDWebImage 头文件原话：

> `SDMemoryCache.h:72` — **A memory cache which auto purge the cache on memory warning and support weak cache.**

即**只在内存告警时清，不挂 resign-active**；且其下压着一层解码图/编码图磁盘缓存（`SDImageCache`），RN 侧对应位置只有 HTTP 层的 `NSURLCache`。

⚠️ 两条必须同时记下的限制：
- SDWebImage 的 `shouldUseWeakMemoryCache` 文档**点名了本仓这个症状**（「when app enter background and memory is purged, cause **cell flashing after re-enter foreground**」，`SDImageCacheConfig.h:58-61`），但它**默认 NO**（5.12.0 前才是 YES），且 expo-image 的 `ImageCacheConfig` 只暴露 `maxDiskSize` / `maxMemoryCost` / `maxMemoryCount` 三个字段（`ios/ImageCacheConfig.swift` 全文）⇒ **从 JS 打不开这个开关**。
- `shouldRemoveExpiredDataWhenEnterBackground` 默认 YES，但清的是**过期**磁盘数据，不是活缓存。

#### 缺陷 B：Android 上两处漏传 `cache` = 主动关掉 HTTP 存储

`PredictionThumb.tsx:24` 与 `GameCardBody.tsx:19` 的 source **没传 `cache`**。RN 0.86.3 的 `ImageCacheControl.DEFAULT` KDoc 原话：`Uses OkHttp's default cache control policy with no store.`

| JS 值 | OkHttp 请求头 |
| -- | -- |
| `reload` | `noStore().noCache()` |
| `force-cache` | `maxStale(Integer.MAX_VALUE, SECONDS)` |
| `only-if-cached` | `onlyIfCached().maxStale(MAX)` |
| **`default`（不传）** | 🔴 **`noStore()`** |

⇒ 这是**现存缺陷**，不是优化空间。

### 决策 3：缺陷 B 先用一行修掉，不押在本选型票上

给第 2/3 处补 `cache: "force-cache"`，两行，零依赖，**单开 bugfix 票立刻上**。

🔒 **理由是流程纪律，不是技术偏好**：一个已在生产的缺陷不该被一张尚未裁决的选型票扣作人质。副作用诚实认领——决策 1 落地时这两行会被删掉，属过渡品。

**它同时是对照基准**：补完这行之后，缺陷 B 就从 expo-image 的功劳簿上划走，决策 1 的价值主张被逼到只剩缺陷 A。

### 决策 4：显式 `cachePolicy="memory-disk"`；`transition` 取代自建淡入；`recyclingKey` 暂不加

- 🔴 **`cachePolicy` 必须显式写 `"memory-disk"`。** 官方默认是 `'disk'`，**不给内存层**（[docs](https://docs.expo.dev/versions/latest/sdk/image/)），而决策 2 缺陷 A 的收益恰恰在内存层。用默认值 = 迁移吃不到主要收益，这是本题最容易漏的坑。
- **`transition={100}` 取代 `Coin.tsx:80-90` 的手写 reanimated 淡入**，对齐现有时长。⚠️ 语义不等价：`transition` 官方定义是「switching the image source」时的过渡，**没有「本会话已加载过就跳过」的概念**，观感可能变成每次 mount 都淡入。⇒ 这条在实现期实机比对后定（见 Consequences 的验证条），退化则回退保留手写。
- **`recyclingKey` 本轮不加。** 官方点名它用于 FlashList 这类复用视图，本仓现在是 `FlatList`（不复用，走 unmount）。[SIGLA-610](https://linear.app/forsigner/issue/SIGLA-610) 尚在 Backlog，现在加是为未定的票预付成本；610 裁了换 FlashList 时它才是必需品。

### 决策 5：`disableLibdav1d: true`

iOS release `ios-arm64` framework 二进制合计 **6,194,208 B**，其中 `libavif` 一个占 **3,972,048 B = 64%**。开 `disableLibdav1d: true` 砍到 **2,222,160 B**，代价按官方原话是 `removes AVIF image support on iOS unless another decoder is available`。

本仓两个图源**当前均非 AVIF**：自有 R2 是标准化 192×192 透明 PNG（`docs/runbooks/market-icons-r2.md`）、Polymarket 是 `.png` / `.jpg`。

🔒 **复核条件（可证伪）**：R2 流水线或 Polymarket 任一开始下发 AVIF ⇒ 立即回滚该 flag。

### 决策 6：删 6 条孤儿；两壳渲染层就此分叉

根宪法「改动让 import / 变量 / 函数变成孤儿，必须清理」。逐符号已核（`grep` 穷举 `apps` / `contexts` / `packages`）：

| # | 符号 | 定义处 |
| -- | -- | -- |
| 1 | `loadedAssetLogos.ts` 整模块（mobile 副本） | `apps/mobile/src/platform/asset-branding/loadedAssetLogos.ts:1-9` |
| 2 | `isAssetLogoLoaded` | 同上 `:3` |
| 3 | `markAssetLogoLoaded` | 同上 `:7` |
| 4 | `wasLoaded` / `opacity` / `animatedStyle` | `Coin.tsx:61-63` |
| 5 | `Coin.tsx` 的 reanimated import | `Coin.tsx:4-9`（⚠️ 只在本文件孤儿化，`react-native-reanimated` 是全 App 依赖，**不可从 package.json 移除**） |
| 6 | `onLoad` 回调本体 | `Coin.tsx:80-90` |

**明确不能删**：`useAssetLogo` / `assetLogoManifestQueryOptions` / `identity.ts`（13 个测试 `vi.mock` 它）/ `packages/asset-branding/**`。

🔒 **`apps/web/src/platform/asset-branding/` 下的同名副本一行不动。** web 壳走 `<img>` 渲染、不用 expo-image，那套自建淡入是 web 唯一的实现。

⇒ `AssetLogo.tsx`（web）与 `Coin.tsx`（mobile）现在的**逐行同构就此打破**。本 ADR 判定该同构是**巧合，不是架构资产**——根宪法明写 JSX 渲染器住各自壳内，平台能力分叉是预期内的。**要求**：在 `packages/asset-branding` 留注释标明两壳渲染层已分叉，否则下一个人会把 web 那份当漏删的孤儿。

### 决策 7：加 ESLint 硬护栏

决策 1 选了全换 ⇒「mobile 不用裸 RN `Image`」成为一条不变量。给 `apps/mobile` 配 `no-restricted-imports`（`importNames: ["Image", "ImageBackground"]`，source `react-native`），**error 级**，报错信息指向本 ADR。`apps/web` 不受此约束。

🔒 与 ADR-0122 决策 5「不加新闸」的差异是**现存违例数不同**：0122 那题零违例（不为假想失败模式建闸），本题决策 1 落地后每一处新写的裸 `Image` 都是对已裁决结论的违反。**能上 lint 的不靠 review**——不加护栏，三个月后必有人写回裸 `Image`，ADR 变成没人读的历史文件。

### 决策 8：blurhash 不进本轮，因为本仓拿不到

票面把 `blurhash` 与 `placeholder` / `transition` 并列，但只有后两者今天能接。逐源核实：

1. 全仓 `grep -rni "blurhash\|thumbhash"` → **0 行**；
2. logo manifest schema 只有 `{path, sha256}`（`packages/asset-branding/src/manifest.ts:10-20`；线上 312 assets 实测确认键的并集就这两个），`parseAssetLogoManifest` 对未知形状直接 `throw` ⇒ 加字段要连 `schemaVersion` 一起动；
3. **生成流水线在仓外**（`docs/runbooks/market-icons-r2.md` 写明工具不属于 Sigla 仓库）⇒ 配 blurhash = 改仓外工具 + 重发 312 张 + schema 升版 + 两壳同步；
4. Polymarket gamma DTO 只有 `image` / `icon` 两个 URL 字段（`gammaDto.ts:146-147, 229-230, 241-242`），上游第三方，本仓无权加；
5. 客户端 `generateBlurhashAsync` **要先有原图**才能算，对首次闪烁无效。官方给的正路是 server-side 生成后随数据下发。

⚠️ 另记：本仓三处渲染点的占位物全是 `<Text>`（字母头像）/ `<Ionicons>` / 纯色 `<View>`，**不是 image source** ⇒ `placeholder` prop 的图片形态在本仓**三处都用不上**，现有双层结构保留。

## Considered Options

- **不换，维持裸 RN `Image`** — 否。缺陷 A 在 RN 侧无解：`RCTImageCache` 挂 resign-active 是 RN 实现内写死的行为（`RCTImageCache.mm:48-54`），JS 层没有任何 prop 能关掉它。
- **只补两行 `cache: "force-cache"`，到此为止** — 否。这只修缺陷 B。但它作为决策 3 被**单独采纳并立即执行**，因为缺陷 B 不该等选型。
- **只换 `Coin.tsx`，prediction 两处停在一行修复** — 否。见决策 1：混用稳态 + 第三方 CDN 恰是磁盘缓存收益最大处。
- **引 `react-native-fast-image`** — 否。判据④ 直接出局：上游长期停更，且 Expo 矩阵未收录（判据⑥③态），举证责任转到 ①②④ 而 ① 无官方 New Architecture 声明。本仓零使用，无迁移包袱。
- **等 [SIGLA-632](https://linear.app/forsigner/issue/SIGLA-632) 给出 iOS 运行时基线再裁** — 否。票面第 3 条要的 before-after 是用来证「缓存缺失」那个假设的，而该假设已被证伪（背景§前提二）⇒ 数字不再是本裁决的必要输入。挂起会把本票押在一张未开工的票上，连带堵住 [SIGLA-619](https://linear.app/forsigner/issue/SIGLA-619) 收口。代价已认：见 Consequences 的残留风险。
- **为迁移补 `Coin.tsx` 单测** — 否。本次改的是**原生层行为**，单测里 mock 掉 expo-image 之后测的是 mock 不是收益。改用 `verify-mobile` 实机验证 + 既有两条 Maestro flow 兜底（决策见 Consequences）。
- **结论只落 FINDINGS + Linear comment，不出 ADR** — 否。SIGLA-606 的 19 张子票里**没有配对的「图片层定案」票**（对比：615→617→ADR-0120、613→614→ADR-0121），612 得自己承担定案；且决策 4/5/6/7 是会被后人反复问的边界，写在 FINDINGS 里没有约束力。

## Consequences

- **新增一条依赖** `expo-image@~57.0.4`（判据⑥①态，随 SDK 升级自然对齐），`app.json` 的 `plugins` 加一条**官方**插件 `["expo-image", { "disableLibdav1d": true }]`——不引入自写 plugin、不引入 patch，本仓「纯 CNG / 零 patches」形态不变。
- **包体积**：iOS 原生侧 +2,222,160 B（已含决策 5 的 libavif 裁剪）；Android aar 346,665 B **不含** Glide 5.0.5 等一串 Maven 传递依赖。⚠️ 三条口径纪律照 SIGLA-609：均为**未 dead-strip 的产物字节**，不是用户下载增量，实际增量 ≤ 此数；且与已有 JS 侧基线（SDK 57 Release Hermes bytecode Android 20,176,183 B / iOS 19,995,136 B）**不可相加**，两个量纲。
- **切出三张实现票**：
  - [SIGLA-651](https://linear.app/forsigner/issue/SIGLA-651)｜bugfix——第 2/3 处补 `cache: "force-cache"`，立刻可上，不依赖任何选型结论；
  - [SIGLA-652](https://linear.app/forsigner/issue/SIGLA-652)｜迁移——装依赖 + plugin + 3 处替换 + `cachePolicy="memory-disk"` + 删 6 条孤儿 + 回收 651 那两行，**原子一张不再拆**（装了没人用的依赖是半成品状态，中间态不该进 main）；
  - [SIGLA-653](https://linear.app/forsigner/issue/SIGLA-653)｜护栏——决策 7 的 ESLint 规则，652 之后（之前跑会报 3 处现存违例）。
- **验证靠实机不靠单测**：`verify-mobile` 在 simulator 上验，🔴 **必须覆盖「进后台 → 回前台」往返**——那正是决策 2 缺陷 A 的场景，不验这个等于没验。既有 `markets-nav` / `portfolio-account-shell` 两条 Maestro flow 兜导航回归，不新增。决策 4 的 `transition` 观感差异在同一次验证里一并比对。
- **票面第 3 条（运行时 before-after）转交 SIGLA-652**，在 `verify-mobile` 阶段自带 micro-bench；若届时 SIGLA-632 已给出 iOS 运行时基线就用其协议，没有则照 SIGLA-609 口径自测。
- 🔴 **残留风险，不得在后续讨论中被粉饰**：整套裁决的收益侧压在缺陷 A 上，而**「换了之后 iOS 前后台往返不再闪」至今没有实机数字**。现有证据是两边缓存清空触发条件的源码与头文件（`RCTImageCache.mm` vs `SDMemoryCache.h`），是**机制证据，不是观测**。若 SIGLA-652 实机验下来闪烁依旧，本 ADR 的主要理由塌掉一半——缺陷 B 仍成立，但那条决策 3 的一行就能修。届时应重开本题，而非追加理由。
- 🔴 **以下事实未实测**：
  1. Android 侧真实体积增量——Glide 等传递依赖需一次 Release 构建才有数；
  2. `libavif` 的实际链接增量——6.19 MB 是 xcframework 产物字节，真实增量需 Release 构建对比（可复用 `tooling/mobile-performance/sigla-582-ipa-inspection.mjs`）；
  3. Fresco 默认磁盘缓存大小——RN 未覆写 `DiskCacheConfig`（`FrescoModule.kt:153-172`），属 Fresco 侧实现细节；
  4. `Animated.createAnimatedComponent(ExpoImage)` 与 reanimated 的兼容性——官方 docs 无此内容。仅在决策 4 的 `transition` 观感退化、需回退保留手写淡入时才成为阻塞项。
  5. **未采信任何第三方 benchmark**（社区常见的 "expo-image vs FastImage FPS" 类文章一概未引用）。
- **对 ADR-0122 的影响**：决策 6 删掉 `Coin.tsx:84` 的 `withTiming` 与 `Coin.tsx:86` 的 `ReduceMotion.System` ⇒ 0122 决策 2 的实测基线由「`withTiming` 2 处」降为 1 处、`useAnimatedStyle` 6 处降为 5 处；0122 决策 4 已切的「删 2 处冗余 `ReduceMotion.System`」实现票与本 ADR 的 SIGLA-652 在 `Coin.tsx` 上**有重叠**，两票需协调先后。
- **复核触发条件**（任一转真即重开本题）：
  1. SIGLA-652 实机验证显示前后台往返闪烁**未改善**（见残留风险）；
  2. R2 流水线或 Polymarket 开始下发 AVIF ⇒ 决策 5 的 `disableLibdav1d` 回滚；
  3. logo manifest schema 增加 blurhash/thumbhash 字段，或 Polymarket gamma DTO 增加同类字段 ⇒ 决策 8 重议；
  4. ✅ **已触发（2026-09-12）**：SIGLA-610 裁定换 FlashList（[ADR-0124](./0124-mobile-list-layer-flashlist-v2-as-single-virtualization-primitive.md)）⇒ 决策 4 的 `recyclingKey` **从「暂不加」转为必需**，由 [SIGLA-663](https://linear.app/forsigner/issue/SIGLA-663) 阶段 A 落。🔴 连带一条**分支约束**：若本 ADR 决策 4 的 `transition` 在 SIGLA-652 实机比对中观感退化而回退保留手写淡入，则 `Coin` 的 shared value 不会被删除，ADR-0124 决策 6-1 的顺序前提失效 ⇒ 届时 663 必须改走 `useRecyclingState` 重置（FlashList v2 **始终回收**，无公开关闭开关），**两条不得都不做**；
  5. `expo-image` 脱离 Expo 矩阵（判据⑥ 由①态转②/③态）⇒ 需按 SIGLA-620 登记 `expo.install.exclude` + 理由 + 复核条件。
