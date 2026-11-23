# 图片层 · expo-image FINDINGS（SIGLA-612）

> **票面问题**：19 处裸 RN `Image` 该不该换成 `expo-image`？最直接的受益面是币种 logo（`src/platform/asset-branding/`）——「现在没有缓存层，行情列表滚动时重复拉取」。
> **硬约束**：基线为 Expo SDK 57 / RN 0.86.3 / React 19.2.3（SIGLA-625 裁定，SIGLA-629 落地）。判据⑥ 按 SIGLA-620 改写后的**三态**版本走。
> **性能边界**：SIGLA-609 已裁「SIGLA-611 / SIGLA-612 不再挂本票，各自 micro-bench 自带」。Android 运行时基线本轮留白，iOS 运行时首测归 SIGLA-632（未开工）⇒ **本文一切运行时性能主张一律标「待实测」**。
> **采集日期**：2026-09-11 ｜ **采集 commit**：`ebf55cdfc`（develop，工作区有未提交改动：`apps/mobile/package.json` 加 `expo-atlas` devDep + `pnpm-lock.yaml`，与本票无关）
> **🔴 本文只摆事实，不做裁决。**「该不该换」归后续 wayfinder grilling 会话。
> **裁决已产出（2026-09-11 grilling）**：[ADR-0123](../../adr/0123-mobile-image-layer-expo-image-replaces-bare-rn-image.md)。本文保持事实文档形态不动，仅在 §4.7 补入 grilling 期间新采集的证据（SDWebImage 缓存生命周期）。

---

## 一、事实摘要

| # | 轴 | 实测事实 | 证据 |
|---|---|---|---|
| 1 | **盘点口径** | 🔴 票面「19 处」**与代码不符**。裸 RN `Image` 渲染点实际 **3 处 / 3 文件**，且**全部是远程图**；本地 asset / `require()` 图片 **0 处** | §三 |
| 2 | **币种 logo「无缓存层」** | 🔴 票面描述**不成立**。manifest 走 React Query（staleTime 5 min）+ 开机预取；图片字节走 CDN `immutable` + 平台原生缓存；`cache: "force-cache"` 已显式开启 | §四 |
| 3 | **`loadedAssetLogos` 是什么** | 它**不是缓存**，是「本会话内该 URL 是否已加载过」的 Set，唯一用途是**跳过淡入动画**。命名易被误读为缓存 | `apps/mobile/src/platform/asset-branding/loadedAssetLogos.ts:1-9`、`src/ui/Coin.tsx:61-90` |
| 4 | **准入六判据** | ①②③④⑤ 全部可举证通过；⑥ 落 SIGLA-620 的**第①态**（矩阵内 `~57.0.4`，npm `sdk-57` tag = `57.0.5`，对齐），无需登记 | §二 |
| 5 | **blurhash** | 🔴 **本仓拿不到**。logo manifest schema 只有 `path` + `sha256`（线上实测 312 assets 无第三字段）；Polymarket gamma DTO 只有 `image` / `icon` 两个 URL 字段。全仓 `blurhash` / `thumbhash` **零命中** | §六 |
| 6 | **包体积** | 用的是**第三条路径**——官方发行物（npm tarball）解包逐文件 stat。iOS release `ios-arm64` framework 二进制合计 **6,194,208 B**（去掉 `libavif` 为 **2,222,160 B**）；Android aar **346,665 B** + 一串 Maven 传递依赖（未构建，不可测）；JS 侧 `src/` TS 源码 **133,747 B** | §七 |
| 7 | **孤儿清单** | 换掉后会变孤儿的符号 **6 条**（1 个模块 + 2 个导出函数 + 3 处 Coin.tsx 内部机关）；🔴 **`apps/web` 有各自独立的同名副本，不受影响、不能删** | §五 |

---

## 二、准入六判据逐条（SIGLA-606 + SIGLA-620 改写版⑥）

版本事实（2026-09-11 现查，全部命令输出见 §八「本仓实测」）：

| 项 | 值 |
|---|---|
| SDK 57 矩阵 pin | `expo-image => ~57.0.4` |
| npm `dist-tags.sdk-57` | `57.0.5` |
| npm `dist-tags.latest` | `57.0.5` |
| npm `dist-tags.next` | `58.0.0`（2026-09-10） |
| 本仓当前是否已装 | **否**（`apps/mobile/package.json` 75 条依赖无 `expo-image`，`pnpm-lock.yaml` 零命中，`node_modules/.pnpm` 零命中） |

### ① New Architecture（Fabric / TurboModule）官方支持 ✅

Expo 官方 New Architecture 指南原话：**「As of SDK 53, all `expo-*` packages in the Expo SDK support the New Architecture (including bridgeless).」** 同页另写 **「SDK 55 and later run entirely on the New Architecture. The New Architecture is always enabled and cannot be disabled.」**
`expo-image` 是 `expo/expo` 主仓内的一方包（`repository.url = git+https://github.com/expo/expo.git`），落在该条覆盖面内。
包内 `expo-module.config.json` 声明 `platforms: ["apple","android"]`，`apple.modules: ["ImageModule"]` / `android.modules: ["expo.modules.image.ExpoImageModule"]` ⇒ 走 Expo Modules API，不是裸 Native Module。
📎 <https://docs.expo.dev/guides/new-architecture/>

### ② Expo config plugin 可用或纯 JS ✅（config plugin 存在且**可选**）

包根有 `app.plugin.js`（`module.exports = require('./plugin/build/withExpoImage')`），plugin 实现用 `createRunOncePlugin` + `withPodfileProperties`，只写一个 Podfile property：

```js
// 解包自 expo-image-57.0.5.tgz → package/plugin/build/withExpoImage.js:5-11
const disableLibdav1d = props?.disableLibdav1d ?? false;
config.modResults['expo-image.disable-libdav1d'] = disableLibdav1d ? 'true' : 'false';
```

官方 docs 的「Configuration in app config」只列一个 prop：

| Name | Default | Description |
|---|---|---|
| `disableLibdav1d` | `false` | Only for: iOS. When `true`, skips adding the bundled `libavif/libdav1d` Pod. Use this when another dependency (such as `FFmpegKit`) already links `libdav1d`. Disabling the Pod removes AVIF image support on iOS unless another decoder is available. |

⇒ **不装 plugin 也能用**（默认 `false` 即 podspec 的默认分支）。对本仓「纯 CNG、零自写 config plugin、零 patches」的现状：装了也只是往 `app.json` 的 `plugins` 数组加一条**官方**插件，不引入自写 plugin、不引入 patch。本仓 `app.json` 现已有 10 条 plugins（`expo-router` / `expo-secure-store` / `expo-splash-screen` / `expo-media-library` …），是同一形态。
📎 <https://docs.expo.dev/versions/latest/sdk/image/#configuration-in-app-config>

### ③ iOS + Android 双端对等 ✅（有两处不对等，均不落在本仓用例上）

官方 docs 逐 prop 标平台徽章，实测抄录：

| API | 平台徽章 |
|---|---|
| `placeholder` / `placeholderContentFit` / `transition` / `cachePolicy` / `priority` / `contentFit` / `blurRadius` / `tintColor` / `onDisplay` / `allowDownscaling` | Android, iOS, tvOS, Web |
| `recyclingKey` | **Android, iOS**（无 Web） |
| `autoplay` | **Android, iOS** |
| `Image.prefetch` | Android, iOS, tvOS, Web |
| `Image.clearMemoryCache` / `Image.clearDiskCache` | **Android, iOS** |
| `generateBlurhashAsync` / `generateThumbhashAsync` | **Android, iOS** |
| `enableLiveTextInteraction` | 🔴 **iOS 16.0+ only** |

底层实现不同源但双端都有：**「Implements performant `SDWebImage` (iOS) and `Glide` (Android) under the hood.」**（官方 docs 原话）
podspec 实测：`s.platforms = { :ios => '16.4', :tvos => '16.4' }`，`swift_version = '6.0'`，依赖 `SDWebImage ~> 5.21.0` / `SDWebImageAVIFCoder ~> 0.11.0` / `SDWebImageSVGCoder ~> 1.7.0` / `SDWebImageWebPCoder ~> 0.14.6` / `libavif/libdav1d`。
android/build.gradle 实测：`GLIDE_VERSION = "5.0.5"`，另 `com.caverock:androidsvg-aar:1.4`、`com.github.penfeizhou.android.animation:glide-plugin:3.0.5`、`glide:avif-integration`、`glide:okhttp3-integration`、`com.squareup.okhttp3:okhttp`、`kotlinx-coroutines-core:1.10.2`、`jp.wasabeef:glide-transformations:4.3.0`。

**iOS 下限 16.4 —— 已核，本仓正好等于 16.4，零缺口**（2026-09-11 补测）：

| 环节 | 实测值 | 证据 |
|---|---|---|
| expo-image podspec 要求 | `:ios => '16.4'` | 解包 `expo-image-57.0.5.tgz` → `package/ios/*.podspec` |
| 本仓是否 override | **否** | `apps/mobile/app.json` 的 `expo.ios` 只有 `bundleIdentifier` / `supportsTablet` / `infoPlist`，**无 `deploymentTarget`**；`plugins` 10 条**无 `expo-build-properties`** |
| 无 override 时 config-plugin 行为 | 不改 pbxproj | `node_modules/@expo/config-plugins/build/ios/DeploymentTarget.js:55,60` → `config.ios?.deploymentTarget ?? null`，为 null 则不写 `IPHONEOS_DEPLOYMENT_TARGET` |
| ⇒ 实际生效值 = SDK 57 模板默认 | **16.4** | `node_modules/expo/template.tgz`（expo `57.0.21`）解包 → `package/ios/Podfile:23` `platform :ios, podfile_properties['ios.deploymentTarget'] \|\| '16.4'`；`package/ios/HelloWorld.xcodeproj/project.pbxproj` 四处 `IPHONEOS_DEPLOYMENT_TARGET = 16.4` |
| 参照：RN 自身下限 | `15.1` | `node_modules/react-native/scripts/cocoapods/helpers.rb:83` `min_ios_version_supported` ⇒ **Expo 模板把下限从 RN 的 15.1 抬到了 16.4**，恰好覆盖 expo-image 的要求 |

⇒ 判据③ **无悬项**。⚠️ 仅记一笔口径：该结论成立的前提是本仓保持纯 CNG 且不引入 `expo-build-properties` 把 `ios.deploymentTarget` 调低——调低到 < 16.4 会让 expo-image 的 pod 无法安装。
📎 <https://docs.expo.dev/versions/latest/sdk/image/>

### ④ 近 12 个月有维护活动 ✅

npm registry `time` 实测：

| 版本 | 发布时间 |
|---|---|
| `56.0.12` | 2026-08-17 |
| `57.0.0` | 2026-06-25 |
| `57.0.1` | 2026-07-15 |
| `57.0.2` | 2026-08-04 |
| `57.0.3` | 2026-08-14 |
| `57.0.4` | 2026-09-01 |
| `57.0.5` | **2026-09-11**（= 采集当日） |
| `58.0.0` | 2026-09-10 |

`time.modified = 2026-09-11T11:40:37Z`。CHANGELOG 里 57.0.2 / 57.0.4 有 feature 与 Android bug fix 条目（例：`[Android] Fixed a URL staying permanently broken after the server answered an image request with 200 OK and a non-image body, such as an HTML error page.` #48456）。判据④ 过，无悬念。

### ⑤ 可退出 ✅（替换成本可数）

- **入口面**：3 处渲染点（§三），加 `apps/mobile/package.json` 一条依赖，可选加 `app.json` 一条 plugin。
- **回退动作**：改回 `import { Image } from "react-native"`，`contentFit` → `resizeMode`，`cachePolicy` → `source.cache`，`transition` → 重新接回 reanimated 淡入（§五 的孤儿清单即回退时要还原的东西）。
- **API 不是 1:1**：`resizeMode` vs `contentFit` 枚举值不同（RN 有 `stretch` / `repeat`，expo-image 对应 `fill` / 无 repeat）；RN 的 `source.cache` 是 per-source，expo-image 的 `cachePolicy` 是组件 prop。
- ⚠️ **未查到**：`Animated.createAnimatedComponent(ExpoImage)` 与 reanimated 的兼容性——官方 docs 未提，包内 `src/` 无 `Animated` / `createAnimatedComponent` 相关代码（只在 `Image.types.ts` 出现 `isAnimated`，语义是「这张图是不是动图」，不是动画组件）。**若迁移仍需保留自定义淡入则须实测**；若用 expo-image 自带的 `transition` 则不涉及。

### ⑥ 不得成为升 Expo SDK 的单点阻塞（SIGLA-620 改写版三态）✅ **第①态**

| 字段 | 值 |
|---|---|
| 包 | `expo-image` |
| 态 | **① 在矩阵内且版本对齐** |
| 矩阵 pin（SDK 57） | `~57.0.4`（`node_modules/expo/bundledNativeModules.json`，仓根——pnpm `node-linker=hoisted`，`apps/mobile/node_modules/expo/` **不存在**） |
| `npx expo install` 会装到 | `57.0.5`（npm `dist-tags.sdk-57`），满足 `~57.0.4` |
| 是否需要 `expo.install.exclude` 登记 | **否**（第①态直接过，无需举证） |
| 复核触发条件 | 无（第①态不要求；升 SDK 时 `expo install --check` 自然带过） |

⚠️ 记一笔（与本票无关，供 SIGLA-620 / SIGLA-619 收口时复核）：`apps/mobile/package.json` 的 `expo` 字段**当前已存在**，值 `{"install":{"exclude":["typescript"]}}`。SIGLA-620 结论 comment 写的「本仓当前**无** `expo` 字段，本票的实现票首次创建」**已不成立**——该字段由 `1835e4abc`（SIGLA-629 升 SDK 57 基线）为 `typescript` 引入，早于任何 ②态登记。⇒ 将来做 ②态登记是**往已有数组里加一项**，不是新建字段。
另：SIGLA-620 裁的「Sentry 走 `8.26.x` + `expo.install.exclude` 登记」**尚未落地**——`apps/mobile/package.json` 全量依赖里**零 sentry 条目**（矩阵内有 `@sentry/react-native` 与 `sentry-expo` 两个键可登记）。SIGLA-607（遥测选型）已 Done，SIGLA-619（收口总 ADR）仍 Backlog，实现票未见。

---

## 三、盘点：裸 RN `Image` 的实际分布（🔴 票面「19 处」订正）

穷举口径（`apps/mobile`，含 `app/` / `src/` / `webview-src/` / 脚本，排除 `node_modules` / `.expo` / `ios`）：

```sh
grep -rn 'from "react-native"' apps/mobile/src --include="*.tsx" --include="*.ts" | grep -w Image
grep -rn '<Image'          apps/mobile/src --include="*.tsx"
grep -rn '\bImage\b'       apps/mobile/src --include="*.tsx" --include="*.ts"
```

| 口径 | 数量 |
|---|---|
| `import { Image } from "react-native"` | **2 文件** |
| `<Image` JSX 渲染点 | **2 处** |
| `<Animated.Image`（reanimated 包装的同一个 RN `Image`） | **1 处** |
| **渲染点合计** | **3 处 / 3 文件** |
| `ImageBackground` | 0 |
| `expo-image` 既有用法 | 0 |
| `react-native-fast-image` 等第三方图片库 | 0 |
| `src/` 外（`app/` / 脚本 / `webview-src/`）的 `Image` | 0 |

**逐处清单与两类划分**：

| # | `file:line` | source | 类别 | 远端 origin | 消费面 |
|---|---|---|---|---|---|
| 1 | `apps/mobile/src/ui/Coin.tsx:66` | `{ uri: url, cache: "force-cache" }` | **远程图** | `assets.sigla.pro`（自有 R2 CDN） | 币种 logo，`<Coin>` 全仓 **22 个调用点**，含行情列表 3 个 tab（`PerpMarketsTab.tsx:65` / `SpotMarketsTab.tsx:76` / MarketPicker `MarketPickerSheet.tsx:323`） |
| 2 | `apps/mobile/src/screens/prediction/PredictionThumb.tsx:24` | `{ uri: imageUrl }`（**无 `cache`**） | **远程图** | Polymarket（`polymarket-upload.s3.us-east-2.amazonaws.com` 等，第三方） | 事件缩略图，3 个调用点：`browse/PredictionCard.tsx:67`（卡列表）、`browse/FeaturedBanner.tsx:38`、`detail/PredictionDetailScreen.tsx:61` |
| 3 | `apps/mobile/src/screens/prediction/browse/GameCardBody.tsx:19` | `{ uri: outcome.logoUrl }`（**无 `cache`**） | **远程图** | 同上 | 球队队标，每张 game 卡 **2–3 个**（`card.outcomes.map` + 可选 draw 行），挂在 `browse/PredictionCardList.tsx` 的 `FlatList` 里 |

**本地 asset / `require()` 类：0 处。** 佐证：

- `grep -rn 'require("\./' apps/mobile/src` → 零命中；
- `grep -rn '\.png\|\.jpg\|\.jpeg\|\.webp\|\.gif' apps/mobile/src`（排除测试）→ 唯一命中是 `src/platform/auth/appKit.ts:46` 的 **WalletConnect metadata 字符串** `"https://sigla.pro/icon.png"`，不是 `<Image source>`；
- `apps/mobile/assets/` 只有 `icon.png` / `adaptive-icon.png` / `splash-icon.png` / `logo-mark.svg` / `chart/`，前三者经 `app.json` 进原生图标与 splash，不经 `<Image>`；
- `src/types/assets.d.ts` 只为 `*.ttf` 声明模块（字体），未为图片扩展名声明。

⇒ **票面「哪些是本地 asset（换了无收益）」这一半在当前代码里是空集**；3/3 全是远程图。

⚠️ 口径差异说明：票面「19 处」出自 SIGLA-606 的现状基线表（原文 `19 处裸 RN Image，无 expo-image`），该表在 SDK 54 时代（RN 0.81.4）写就。本轮无法复现 19 这个数字——即使把「`Image` 这个 token 在 `apps/mobile/src` 的全部出现」都算上也只有 8 行（含 2 行 i18n 文案 `"Image saved to your photos"` 与 1 行注释）。**以本表为准。**（与 SIGLA-609 订正「12 处 FlatList」为「10 文件 / 24 处」是同一类口径漂移。）

---

## 四、币种 logo 受益面核实（🔴 票面「没有缓存层 / 滚动时重复拉取」订正）

票面原话：**「最直接的受益面是币种 logo（`src/platform/asset-branding/`）——现在没有缓存层，行情列表滚动时重复拉取。」** 逐层核实结果：**四层缓存都在，没有一层是缺的。**

### 4.1 资产目录（`src/platform/asset-branding/` 只有 3 个文件）

| 文件 | 内容 | 行数 |
|---|---|---|
| `identity.ts` | 把 `coin` / `tokenId` + 当前 network 包成 `AssetLogoIdentity` | 10 |
| `useAssetLogo.ts` | React Query hook + `assetLogoManifestQueryOptions` | 24 |
| `loadedAssetLogos.ts` | 一个 `Set<string>` + 两个函数 | 9 |

共享层在 `packages/asset-branding/`（`identity.ts` / `manifest.ts` / `index.ts` / `manifest.test.ts`），web 与 mobile 同源。

### 4.2 第一层：manifest 请求 —— React Query，**不是每行拉一次**

```ts
// apps/mobile/src/platform/asset-branding/useAssetLogo.ts:10-16
export const assetLogoManifestQueryOptions = queryOptions({
  queryKey: ["asset-logo-manifest", 1],
  queryFn: () => fetchAssetLogoManifest(),
  staleTime: 5 * 60_000,
  gcTime: 24 * 60 * 60_000,
  retry: 1,
});
```

`useAssetLogo` 内部 `useQuery({...assetLogoManifestQueryOptions})`（`useAssetLogo.ts:18-24`）——**同一个 queryKey**，N 个 `<Coin>` 挂载只会 dedupe 成一次请求。
且开机就预取：`apps/mobile/src/boot/RootLayout.tsx:68` `void queryClient.prefetchQuery(assetLogoManifestQueryOptions);`（注释原文：「品牌图 manifest 与首屏业务数据并行，避免可见币对挂载后才开始第一段网络请求」）。
线上 manifest 实测（2026-09-11）：`content-length: 85155`、`cache-control: public, max-age=300`、312 assets / 529 identities。

⇒ **滚动时不会重复拉 manifest。**

### 4.3 第二层：图片 URL —— 内容寻址 + `immutable`

`resolveAssetLogoUrl`（`packages/asset-branding/src/manifest.ts:94-103`）拼出 `https://assets.sigla.pro/market-icons/v1/assets/<id>-<sha256前12>.png`。线上 HEAD 实测：

```
cache-control: public, max-age=31536000, immutable
content-type: image/png
content-length: 10127        # aave-d911e535a35f.png 样本
cf-cache-status: HIT
```

运维文档写死了这套语义：图片 `Cache-Control: public, max-age=31536000, immutable`、manifest `max-age=300`、图片标准化为 192×192 透明 PNG、URL 内容寻址长期不变（`docs/runbooks/market-icons-r2.md`）。

### 4.4 第三层：平台原生图片缓存 —— **两端都有，且本仓已显式开 `force-cache`**

`src/ui/Coin.tsx:67` 写的是 `source={{ uri: url, cache: "force-cache" }}`。RN 0.86.3 实测（`node_modules/react-native`）：

- **iOS**：`Libraries/Image/RCTImageCache.mm` 是**解码后**图片的内存缓存，`RCTImageCacheTotalCostLimit = 20 MB`、单图上限 `RCTMaxCacheableDecodedImageSizeInBytes = 2 MB`（`RCTImageCache.mm:21-22`），并按响应头 `Cache-Control: max-age=` 算 staleTime（`RCTImageCache.mm:103-140`）。其下还有 `RCTImageLoader` → NSURLSession/NSURLCache 的 HTTP 层。
  🔴 **但这层内存缓存会在 `UIApplicationWillResignActiveNotification`（App 进后台 / 被中断）与内存警告时整体清空**（`RCTImageCache.mm:48-54` 注册、`:62-68` `clearCache`）⇒ **每次从后台回来，所有 logo 都要重新解码**（HTTP 层仍可能命中 NSURLCache 磁盘）。这是「回到行情页 logo 闪一下」的一个具体机制来源。
- **Android**：RN 文档把 `ImageCacheEnum` 标为 iOS-only，**但 RN 0.86.3 源码里 Android 也实现了**：`ReactImageView.kt:319-328` `computeCacheControl()` 把 `"force-cache"` 映射到 `ImageCacheControl.FORCE_CACHE`，再由 `ReactOkHttpNetworkFetcher.kt:43-56` 翻成 OkHttp `CacheControl`：

  | JS 值 | OkHttp 请求头 |
  |---|---|
  | `reload` | `noStore().noCache()` |
  | **`force-cache`** | **`maxStale(Integer.MAX_VALUE, SECONDS)`** |
  | `only-if-cached` | `onlyIfCached().maxStale(MAX)` |
  | **`default`（不传 `cache`）** | 🔴 **`noStore()`** |

  即 **Android 上不传 `cache` = 主动关掉 OkHttp 层的 HTTP 存储**（`ImageCacheControl.DEFAULT` 的 KDoc 原话：`Uses OkHttp's default cache control policy with no store.`）。渲染层是 Fresco（`ReactImageView.kt:27-46` 大量 `com.facebook.drawee` / `com.facebook.imagepipeline` import），Fresco 自己的 bitmap 内存缓存 / encoded 内存缓存 / 主磁盘缓存另算；RN 的 `FrescoModule.kt:153-172` **没有**自定义 `DiskCacheConfig`，走 Fresco 默认值——**Fresco 默认磁盘缓存大小属第三方实现细节，本轮未实测**。

### 4.5 第四层：`loadedAssetLogos` —— 🔴 **它不是缓存**

```ts
// apps/mobile/src/platform/asset-branding/loadedAssetLogos.ts（全文 9 行）
const loadedAssetLogoUrls = new Set<string>();
export function isAssetLogoLoaded(url: string): boolean { return loadedAssetLogoUrls.has(url); }
export function markAssetLogoLoaded(url: string): void { loadedAssetLogoUrls.add(url); }
```

唯一消费者是 `Coin.tsx` 的 `RemoteAssetLogo`：`const [wasLoaded] = useState(() => isAssetLogoLoaded(url));`（`Coin.tsx:61`）→ 初始 opacity 直接给 1（`:62`），`onLoad` 里 `markAssetLogoLoaded(url)` 并在首次时跑 100 ms `withTiming` 淡入（`:80-90`）。
**它缓存的是「要不要播淡入动画」这一个 boolean，不缓存任何图片字节，也不阻止任何网络请求。** 名字里的 "loaded" 容易被读成「已缓存」——票面「没有缓存层」大概率来自这个误读。

### 4.6 「滚动时重复拉取」的实际机制（结构性事实，非实测）

`FlatList` 不复用 view（不同于 FlashList），离屏行会 **unmount**，回滚时重新 mount ⇒ `RemoteAssetLogo` 重新挂载 ⇒ 原生 `Image` 从空态起步，重新走一次「查缓存 → 命中则解码/贴图，未命中则请求」。
- **不是**「重复发网络请求」：有 `force-cache` + `immutable` + 原生缓存三层挡着；
- **是**「重复经历一次异步加载周期」：命中缓存时是解码/贴图延迟，未命中（如 iOS 刚从后台回来、内存缓存被清空）时才是真请求。

🔴 **具体到底掉多少帧、发多少请求、多少次是缓存命中——本轮零实测**（SIGLA-609 已裁 Android 留白、iOS 运行时首测归 SIGLA-632）。**「换了更快」在本文无数字支撑，待实测。** 可测口径 SIGLA-609 已给死（原生触摸时间戳 → 首次可见像素；hitch 绑当时刷新率；artifact 逐个 SHA256）。

### 4.7 对照：expo-image 侧的缓存生命周期（2026-09-11 grilling 期间补采）

初版 FINDINGS 只查了 RN 侧，没查 expo-image 侧——即「换了之后会不会好」这一半是空的。补采如下，**全部来自发行物解包的源码与头文件，非实测**。

**expo-image 用 `SDImageCache.shared`**（`package/ios/ImageLoader.swift:10` `cache: SDImageCache.shared`），并把三个容量字段开成 JS 可配（`package/ios/ImageCacheConfig.swift` 全文只有 `maxDiskSize` / `maxMemoryCost` / `maxMemoryCount`）。

**关键差异在内存层的清空触发条件，不在「有没有缓存」**：

| | RN 0.86.3 `RCTImageCache` | SDWebImage `SDMemoryCache` |
|---|---|---|
| 清空触发 | 🔴 `UIApplicationWillResignActiveNotification` **+** 内存警告 | **仅内存警告** |
| 证据 | `Libraries/Image/RCTImageCache.mm:48-54` 注册、`:62-68` `clearCache` | 头文件原话 `SDMemoryCache.h:72`：**「A memory cache which auto purge the cache on memory warning and support weak cache.」** |
| 其下的持久层 | HTTP 层 `NSURLCache` | `SDImageCache` 的解码图/编码图**磁盘缓存** |

⇒ 「每次进后台回来所有 logo 重新解码」这件事，在 RN 侧是**无条件发生**，在 SDWebImage 侧只在内存告警时发生。

两条限制一并记：

1. SDWebImage 的 `shouldUseWeakMemoryCache` 文档**点名了本仓这个症状**——`SDImageCacheConfig.h:58-61` 原话：「…when app enter background and memory is purged, cause **cell flashing after re-enter foreground**」。但它**默认 `NO`**（`:61` 「Defaults to NO (YES before 5.12.0 version)」），且 expo-image 的 `ImageCacheConfig` **不暴露这个字段** ⇒ 从 JS 打不开。
2. `shouldRemoveExpiredDataWhenEnterBackground` 默认 `YES`（`SDImageCacheConfig.h:66-69`），但它清的是**过期**磁盘数据，不是活缓存。

🔴 **仍然没有实机观测**：以上是机制证据（源码 + 头文件），不是「换了之后闪烁消失」的观测。该观测归实现票的 `verify-mobile` 阶段，见 ADR-0123「Consequences」的残留风险条。

---

## 五、🔴 迁移成本本体：孤儿清单

假设把 3 处渲染点换成 `expo-image`，并用其 `placeholder` / `transition` / `cachePolicy` 取代自建淡入机关。逐符号核（`grep -rn` 穷举 `apps` / `contexts` / `packages`，排除 `node_modules`）：

| # | 符号 | 定义处 | 全部调用点 | 换后是否孤儿 | 备注 |
|---|---|---|---|---|---|
| 1 | `loadedAssetLogos.ts` 模块（mobile 副本） | `apps/mobile/src/platform/asset-branding/loadedAssetLogos.ts:1-9` | 仅 `apps/mobile/src/ui/Coin.tsx:13-16` | **是（整个文件）** | 🔴 mobile 与 web 是**两份独立同名文件**，不共享；删 mobile 这份不影响 web |
| 2 | `isAssetLogoLoaded` | `…/mobile/…/loadedAssetLogos.ts:3` | `Coin.tsx:61` | **是** | 随 #1 一起走 |
| 3 | `markAssetLogoLoaded` | `…/mobile/…/loadedAssetLogos.ts:7` | `Coin.tsx:81` | **是** | 随 #1 一起走 |
| 4 | `RemoteAssetLogo` 内的 `wasLoaded` / `opacity` / `animatedStyle` | `Coin.tsx:61-63` | 同文件 `:62`、`:77`、`:82-88` | **是** | `useState` / `useSharedValue` / `useAnimatedStyle` 三个 hook 调用一并消失 |
| 5 | `Coin.tsx` 的 reanimated import（`Animated` / `ReduceMotion` / `useAnimatedStyle` / `useSharedValue` / `withTiming`） | `Coin.tsx:4-9` | 同文件 `:62-90` | **是（整条 import）** | ⚠️ 只在本文件孤儿化；`react-native-reanimated` 是全 App 依赖（`src/ui/` 多处 + gorhom sheet 底座），**不可从 package.json 移除** |
| 6 | `onLoad` 回调本体 | `Coin.tsx:80-90` | 同文件 | **是** | 若不再需要 load 事件 |

**非孤儿（明确不能删）**：

| 符号 | 为什么留 |
|---|---|
| `useAssetLogo` / `assetLogoManifestQueryOptions`（`apps/mobile/src/platform/asset-branding/useAssetLogo.ts`） | 解析 identity → URL 的唯一通道，`Coin.tsx:103` + `RootLayout.tsx:68` 仍要用 |
| `apps/mobile/src/platform/asset-branding/identity.ts` | 13 个测试文件 `vi.mock` 它，22 个 `<Coin>` 调用点喂它 |
| `packages/asset-branding/**` | 两壳共享，web 全量依赖 |
| 🔴 `apps/web/src/platform/asset-branding/loadedAssetLogos.ts` + `AssetLogo.tsx` + `AssetLogo.test.tsx` | **web 壳不用 expo-image**（`<img>` 渲染，`AssetLogo.tsx:20-33`），这套自建淡入是 web 唯一的实现，**动不得** |

**两壳的对称性会被打破**：`apps/web/src/platform/asset-branding/AssetLogo.tsx` 与 `apps/mobile/src/ui/Coin.tsx` 现在是**逐行同构**的两份实现（同样的 `isAssetLogoLoaded` 初始化、同样的 `key={url}` 重挂、同样的 `failedUrl` 回落、同样 100 ms 淡入）。mobile 换 expo-image 后，这对镜像只剩 web 一侧保留自建机关。**这是事实，不是评价。**

---

## 六、placeholder / transition / blurhash

### 6.1 官方 prop 语义（照抄）

| prop | 官方原话 / 值域 | 平台 |
|---|---|---|
| `placeholder` | Image displayed while loading. 接受 **blurhash / thumbhash 字符串** 或 `ImageSource` 对象 | Android, iOS, tvOS, Web |
| `placeholderContentFit` | 默认 `'scale-down'`；官方明写要与 `contentFit` 匹配 **to prevent flickering** | 同上 |
| `transition` | **「Describes how the image view should transition the contents when switching the image source.」** 接受毫秒数或 `ImageTransition` 对象（`duration` / `timing` / `effect`） | 同上 |
| `cachePolicy` | `'none'` – Image is not cached at all ／ `'disk'` – queried from the disk cache if exists, otherwise downloaded and then stored on the disk ／ `'memory'` – cached in memory ／ `'memory-disk'` – cached in memory, but with a fallback to the disk cache。**默认 `'disk'`** | 同上 |
| `recyclingKey` | Reset view before loading new source；官方点名 **useful for recycling views like FlashList** | Android, iOS |
| `priority` | `'low'` / `'normal'`（默认）/ `'high'` | 同上 |
| `Image.prefetch` / `clearMemoryCache` / `clearDiskCache` | 静态方法 | prefetch 四端；clear* 仅 Android/iOS |

⚠️ 注意 `cachePolicy` 默认是 `'disk'` 而非 `'memory-disk'`——若迁移目标是「滚动回来不再走解码/IO」，**需要显式写 `cachePolicy="memory-disk"`**，默认值不给内存层。

### 6.2 对本仓「加载完才显示」闪烁问题的**可用性**

三处渲染点当前的占位行为：

| 位置 | 当前占位 | expo-image 能接什么 |
|---|---|---|
| `Coin.tsx:109-131` | 底下先铺 `colors.surface2` 圆底（`:116`），失败才换品牌色 + 字母（`:119-127`），图片绝对定位盖上去 | `placeholder` 可接 `ImageSource`；现有「字母头像」是 `<Text>`，**不是图片，塞不进 `placeholder`**——只能保留现有双层结构，把 `<Animated.Image>` 换成 `<Image transition={100}>` |
| `PredictionThumb.tsx:17-29` | `bg-surface-2` 方托 + 缺图时画 `Ionicons` 图标（`:22`），注释原文「不塞占位图片（缺图是事实，不是错误）」 | 同上：占位是矢量图标组件，不是 image source |
| `GameCardBody.tsx:16-24` | 缺 `logoUrl` 时画空心圆（`:17`） | 同上 |

⇒ **`placeholder` 的图片形态在本仓三处都用不上**（占位物全是 `<Text>` / `<Ionicons>` / 纯色 `<View>`）。能直接用的是 `transition`（替掉 `Coin.tsx` 那段手写 reanimated 淡入）与 `cachePolicy`。

### 6.3 🔴 blurhash：本仓拿不到，**这条是空头支票**

逐源核实：

1. **全仓零命中**：`grep -rni "blurhash\|thumbhash"` over `apps` / `contexts` / `packages` / `docs`（排除 `node_modules`）→ **0 行**。
2. **币种 logo manifest 没有这个字段**。schema 定义死在 `packages/asset-branding/src/manifest.ts:10-20`：
   ```ts
   export interface AssetLogoAsset { readonly path: string; readonly sha256: string; }
   ```
   线上实测（`https://assets.sigla.pro/market-icons/v1/manifest.json`，2026-09-11）：312 个 asset 条目，**键的并集就是 `{path, sha256}` 两个**，无第三个字段。`schemaVersion: 1`，且 `parseAssetLogoManifest`（`manifest.ts:36-84`）对未知形状直接 `throw`——加字段要连 schemaVersion 一起动。
3. **生成侧不在本仓**。`docs/runbooks/market-icons-r2.md` 写明资产与工具在 `/Users/jojo/Documents/SiglaOps/market-icons/`（原话：「不属于 Sigla 仓库」），流水线 `pnpm review` / `pnpm build` / `pnpm publish` 全在那边。⇒ 要给 logo 配 blurhash = 改一个**仓外**工具 + 重发全部 312 张 + manifest schema 升版 + 两壳同步。
4. **Polymarket 侧也没有**。gamma DTO 的图片字段只有两个：`readonly image?: string | null` / `readonly icon?: string | null`（`contexts/prediction/src/infrastructure/gamma/map/gammaDto.ts:146-147`、`:229-230`、`:241-242`，另 `fetch/fetchFacetSurface.ts:62-63`）。仓内 wire 录制 fixture（`__fixtures__/localizedEvents.ts`、`soccerSiblingJoinRecording.ts`）里也只见裸 URL。**上游是第三方，本仓无权加字段。**
5. **客户端生成不解决问题**：官方提供 `generateBlurhashAsync(source, numberOfComponents)` / `generateThumbhashAsync(source)`，但**要先拿到原图**才能算——对「首次加载的闪烁」无效。官方给的正路是 **server-side 生成后随数据下发**（docs 原话：generate hashes server-side using the official blurhash encoder…then pass the resulting string to the `placeholder` prop）。

⇒ **结论（事实陈述）：在不改仓外资产流水线、不等 Polymarket 加字段的前提下，blurhash 这条路径在本仓当前不可用。** 票面把它与 `placeholder` / `transition` 并列，但只有后两者是今天就能接的。

---

## 七、包体积

### 7.1 🔴 用的是哪种数字：**第三条路径**

票面给的二选一，本轮**两条都没走通**，走了第三条，理由摆清：

| 候选 | 为什么没用 |
|---|---|
| **expo-image 官方数字** | 通读 `docs.expo.dev/versions/latest/sdk/image/` 与 `docs.expo.dev/guides/analyzing-bundles/`，**未查到** Expo 官方发布任何 `expo-image` 的体积数字。**未查到 ≠ 不存在**，但本轮拿不到。 |
| **本仓 `expo export` 实测** | ① 要先 `npx expo install expo-image`，会改 `apps/mobile/package.json` + `pnpm-lock.yaml`，越过本票「不改 `apps/mobile` 源码」的边界；② 更关键：`expo export` 只量 **JS bundle**，而 expo-image 的体积几乎全在原生侧（SDWebImage / Glide / libavif），**这个口径回答不了本题**。SIGLA-609 §5.1 已把这条限制写死：「这是 JS 侧体积，不含原生二进制、frameworks 与 App Store 瘦身后的下载体积」。 |
| ✅ **实际采用：官方发行物解包实测** | `npm pack expo-image@57.0.5` → 解包 → 逐文件 `stat`。量的是**上游真正发给我们的字节**，且零工作区污染（产物全在 scratchpad）。 |

### 7.2 实测数字（`expo-image@57.0.5`，2026-09-11）

**npm tarball**：`49,098,550 B`（46.8 MiB）压缩；解包后 **133 MB**。

解包后按目录（KiB）：

| 目录 | KiB | 内容 |
|---|---|---|
| `prebuilds/` | **134,728** | 预编译 XCFramework（见下） |
| `local-maven-repo/` | 500 | Android aar + pom + sources |
| `android/` | 336 | 63 个 `.kt` 源文件 |
| `build/` | 304 | **只有 `.d.ts` + `.d.ts.map`（33+33 个，共 91,575 B），零 `.js`** |
| `src/` | 216 | TS 源码；`package.json` 的 `main = "src/index.ts"` ⇒ **Metro 直接吃 TS 源** |
| `ios/` | 180 | 25 个 `.swift` |

**JS 侧上界**：`src/` 内非测试 TS 源码合计 **133,747 B**。这是 Metro 转换前的源码字节，不是 Hermes 字节码增量——按 SIGLA-609 的口径警告，「transformed 源码字节数」与 Hermes 字节码**不保持逐模块线性关系**，只作相对量级用。运行时依赖仅 `sf-symbols-typescript@^2.2.0`（纯类型包），peer 为 `expo` / `react` / `react-native` / `react-native-web`。

**iOS 原生侧（`release` / `ios-arm64` 设备切片，只数 `.framework/<binary>` mach-o，不含 dSYM）**：

| framework | 字节 |
|---|---|
| `libavif` | **3,972,048** |
| `SDWebImage` | 848,024 |
| `ExpoImage` | 700,952 |
| `SDWebImageWebPCoder` | 504,840 |
| `SDWebImageAVIFCoder` | 92,488 |
| `SDWebImageSVGCoder` | 75,856 |
| **合计** | **6,194,208 B（5.91 MiB）** |
| **去掉 `libavif`** | **2,222,160 B（2.12 MiB）** |

🔴 **单看 `libavif` 一个就占 64%**，而它正是 config plugin 的 `disableLibdav1d: true` 要跳过的那一个（代价按官方原话：`removes AVIF image support on iOS unless another decoder is available`）。本仓两个图片源——自有 R2 是**标准化 192×192 PNG**（`docs/runbooks/market-icons-r2.md`）、Polymarket 是 `.png` / `.jpg`——**当前未见 AVIF**。

**Android 原生侧**：`local-maven-repo/…/expo.modules.image-57.0.5.aar` = **346,665 B**。
⚠️ 这**不含**传递依赖——`glide 5.0.5` + `glide:ksp` + `glide:avif-integration` + `glide:okhttp3-integration` + `androidsvg-aar 1.4` + `glide-plugin 3.0.5` + `glide-transformations 4.3.0` + `okhttp` + `kotlinx-coroutines-core 1.10.2` 都是构建期从 Maven 拉的（`android/build.gradle:39-59`）。**Android 侧真实增量必须等一次 Release 构建才有数，本轮待实测。**

⚠️ 三条口径纪律，照 SIGLA-609：
1. 以上都是**未经 App Store 瘦身 / 未经 dead-strip** 的产物字节，不是用户下载增量；
2. 静态库链接后 linker 会丢弃未引用的 symbol，实际增量 **≤** 上表；
3. 与已有基线（SDK 57 Release：Hermes bytecode Android **20,176,183 B** / iOS **19,995,136 B**，SIGLA-609 §5.1）**不可直接相加**——那是 JS 侧，这是原生侧，两个量纲。

---

## 八、限制与未实测

- 🔴 **运行时性能零实测**：滚动 FPS / 内存 / 网络请求数的 before-after 本轮**全部没跑**。Android 运行时基线按 SIGLA-609 §4.4 留白（大佬裁定），iOS 运行时首测归 SIGLA-632（未开工）。本文任何「更快 / 更省」的说法都不存在——只有机制描述。
- **未采信的第三方数据**：本轮**未引用**任何第三方 benchmark 文章（社区常见的 "expo-image vs FastImage FPS" 类文章一概未采信，也未列入引证）。
- ~~**iOS 部署目标未核**~~ → **已核并闭合**（2026-09-11 补测）：本仓无 `ios.deploymentTarget` override、无 `expo-build-properties`，走 SDK 57 模板默认 **16.4**，与 expo-image podspec 要求的 `16.4` 相等。详见 §二③。
- **reanimated × expo-image 未验**：若迁移后仍要自定义动画（而非用内置 `transition`），`createAnimatedComponent` 兼容性**待实测**（官方 docs 无此内容）。
- **Fresco 默认磁盘缓存大小未测**：RN 未覆写 `DiskCacheConfig`（`FrescoModule.kt:153-172`），默认值属 Fresco 侧实现细节，本轮未查。
- **`libavif` 的实际链接增量未测**：6.19 MB 是 xcframework 产物字节，真实链接增量需一次 Release 构建对比（可复用 `tooling/mobile-performance/sigla-582-ipa-inspection.mjs`）。
- **采集环境**：工作区有未提交改动（`apps/mobile/package.json` 加 `expo-atlas` devDep + lockfile，SIGLA-609 遗留），与本票测项无关；`expo-image` **未装入工作区**，全部解包物在 scratchpad，`git status` 未新增任何条目。

---

## 九、引证

**Expo 官方**
- `expo-image` SDK 参考（平台徽章 / `placeholder` / `placeholderContentFit` / `transition` / `cachePolicy` 四值语义与默认 `'disk'` / `recyclingKey` / `priority` / `prefetch` / `clearMemoryCache` / `clearDiskCache` / `generateBlurhashAsync` / `generateThumbhashAsync` / 「Implements performant SDWebImage (iOS) and Glide (Android) under the hood」/ blurhash 应 server-side 生成）：<https://docs.expo.dev/versions/latest/sdk/image/>
- `expo-image` config plugin 的 `disableLibdav1d` prop 表：<https://docs.expo.dev/versions/latest/sdk/image/#configuration-in-app-config>
- New Architecture 指南（「As of SDK 53, all `expo-*` packages in the Expo SDK support the New Architecture (including bridgeless)」/「SDK 55 and later run entirely on the New Architecture」）：<https://docs.expo.dev/guides/new-architecture/>
- 包体积分析与 Expo Atlas（口径与「JS 侧 ≠ 原生侧」的来源）：<https://docs.expo.dev/guides/analyzing-bundles/>
- `expo.install.exclude`（判据⑥ ②态登记位置）：<https://docs.expo.dev/more/expo-cli/>

**React Native 官方**
- `Image`（`ImageCacheEnum` 四值语义、标注为 iOS；`defaultSource` 在 Android debug build 被忽略；`fadeDuration` Android-only 默认 300 ms；Android 需在 `android/app/build.gradle` 加 `com.facebook.fresco` 模块才支持 GIF / WebP）：<https://reactnative.dev/docs/image>
- Performance（「JS 线程性能在 dev 模式严重劣化，务必在 release build 测」）：<https://reactnative.dev/docs/performance>

**npm registry（2026-09-11 现查）**
- `npm view expo-image dist-tags time repository peerDependencies` → `sdk-57 = 57.0.5`、`latest = 57.0.5`、`next = 58.0.0`、`time.modified = 2026-09-11T11:40:37Z`、`repository.url = git+https://github.com/expo/expo.git`

**本仓 / 发行物实测（2026-09-11，commit `ebf55cdfc`）**
- SDK 57 矩阵：`node_modules/expo/bundledNativeModules.json`（仓根，hoisted）→ `expo-image => ~57.0.4`
- iOS 部署目标闭合链（2026-09-11 补测）：`apps/mobile/app.json`（`expo.ios` 无 `deploymentTarget`、`plugins` 无 `expo-build-properties`）、`node_modules/@expo/config-plugins/build/ios/DeploymentTarget.js:55,60`、`node_modules/expo/template.tgz`（expo `57.0.21`）解包 → `package/ios/Podfile:23` + `package/ios/HelloWorld.xcodeproj/project.pbxproj`（4 处 `IPHONEOS_DEPLOYMENT_TARGET = 16.4`）、`node_modules/react-native/scripts/cocoapods/helpers.rb:83`（RN 下限 `15.1`）
- 渲染点盘点：`apps/mobile/src/ui/Coin.tsx:66`、`src/screens/prediction/PredictionThumb.tsx:24`、`src/screens/prediction/browse/GameCardBody.tsx:19`
- 自建缓存机关：`apps/mobile/src/platform/asset-branding/loadedAssetLogos.ts:1-9`、`useAssetLogo.ts:10-24`、`src/boot/RootLayout.tsx:68`
- web 侧同构实现（不可删）：`apps/web/src/platform/asset-branding/AssetLogo.tsx:17-33`、`loadedAssetLogos.ts`、`AssetLogo.test.tsx`
- 共享层 schema：`packages/asset-branding/src/manifest.ts:10-20`（`AssetLogoAsset` 只有 `path` / `sha256`）、`:36-84`、`:94-103`
- Polymarket 图片字段：`contexts/prediction/src/infrastructure/gamma/map/gammaDto.ts:146-147, 229-230, 241-242`、`fetch/fetchFacetSurface.ts:62-63`
- RN 0.86.3 缓存实现（`node_modules/react-native`）：`Libraries/Image/RCTImageCache.mm:21-22, 48-54, 62-68, 103-140`、`Libraries/Image/ImageSource.js:50-69`、`ReactAndroid/src/main/java/com/facebook/react/views/image/ReactImageView.kt:27-46, 282-299, 319-335`、`.../modules/fresco/ImageCacheControl.kt:10-31`、`.../modules/fresco/ReactOkHttpNetworkFetcher.kt:35-70`、`.../modules/fresco/FrescoModule.kt:152-172`
- CDN 实测：`curl -I https://assets.sigla.pro/market-icons/v1/manifest.json` → `cache-control: public, max-age=300`、`content-length: 85155`；`curl -I .../assets/aave-d911e535a35f.png` → `cache-control: public, max-age=31536000, immutable`、`content-length: 10127`、`cf-cache-status: HIT`；manifest 内容 → 312 assets / 529 identities / `schemaVersion: 1`
- 资产流水线在仓外：`docs/runbooks/market-icons-r2.md`
- 发行物体积：`npm pack expo-image@57.0.5` → tarball `49,098,550 B`；解包逐文件 `stat`（详见 §7.2）；`package/ios/*.podspec`、`package/android/build.gradle:39-59`、`package/expo-module.config.json`、`package/plugin/build/withExpoImage.js:5-11`、`package/CHANGELOG.md`

**expo-image 发行物解包（2026-09-11 grilling 补采，`npm pack expo-image@57.0.5`）**
- `package/ios/ImageLoader.swift:10`（`cache: SDImageCache.shared`）、`package/ios/ImageCacheConfig.swift`（仅三字段）、`package/ios/ImageModule.swift:230-236, 369-375`
- SDWebImage 头文件（`package/prebuilds/spm-deps/SDWebImage/release/SDWebImage.xcframework/ios-arm64/SDWebImage.framework/Headers/`）：`SDMemoryCache.h:72`、`SDImageCacheConfig.h:58-63`（`shouldUseWeakMemoryCache`，默认 NO）、`SDImageCacheConfig.h:66-69`（`shouldRemoveExpiredDataWhenEnterBackground`，默认 YES）

**上游票**
- 裁决：ADR-0123（本文 §4.7 是其决策 2 缺陷 A 的证据来源）
- 准入六判据原文：SIGLA-606
- 判据⑥ 三态改写：SIGLA-620（结论 comment，2026-09-11）
- 性能协议与包体积基线：SIGLA-609 + `docs/spikes/mobile-rn-libs/perf-baseline-FINDINGS.md`
