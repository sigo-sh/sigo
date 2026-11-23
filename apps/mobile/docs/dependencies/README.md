# mobile 依赖：准入、钉版、patch 与工具链坑

升级或新增 mobile 依赖前读。各单门自己的依赖事实（判据⑥ 态位）记在各门的 `AGENTS.md`。


## 准入（ADR-0126）

- **引第三方依赖**（ADR-0126（总））：**准入六判据，全过才准入**：① New Arch 官方支持 ② config plugin 可用或纯 JS ③ 双端对等 ④ **近 12 个月有维护活动（判的是本仓实装的那条版本线，不是包名）** ⑤ 可退出且成本能估 ⑥ 不得成为升 Expo SDK 的单点阻塞（三态：矩阵内对齐 / 脱钉需双处登记 / 矩阵无收录需 ①②④ 独立举证 + 登记）。**任一不过即否决，不设例外**；判据④ 不过 ⇒ 直接否决，不走「写成复核触发条件」那条通道。🔒 **性能主张必须附本仓实测数字，不接受第三方 benchmark**。已裁过的候选（引 10 / 否决 18）见 ADR-0126 §4，**提之前先查，别重开辩论**

## 带 `pnpm patch` 的包

- **`react-native-qrcode-styled@0.4.0` 带 `pnpm patch`，别在升版本时无声丢掉**（SIGLA-675）：上游 `exports["."].source` 指向不存在的 `src/index.tsx` ⇒ metro 开 package exports 时解析失败 ⇒ **整个 bundle 起不来**（红屏 `none of these files exist`）。patch 只删那一个 `source` 条件，落回 `default: ./lib/module/index.js`，不碰运行时代码。升版本时 patch key 带死版本号会被 pnpm 拦住：**先去 npm 看新版 `exports` 有没有修掉这个条件**，修了就连 patch 带 `pnpm.patchedDependencies` 一起删，没修就重生成。
  - 根因细节见 [SIGLA-675](https://linear.app/forsigner/issue/SIGLA-675)。
- **`@lodev09/react-native-true-sheet@4.0.1` 带 `pnpm patch`（关闭转场期间背后点击被吞的原生修复，ADR-0233），别在升版本时无声丢掉**：升版本先核上游是否已修，修了连 patch 带 `pnpm.patchedDependencies` 一起删，没修就重生成；证据与回归矩阵见 `docs/spikes/mobile-true-sheet/2026-11-02-FINDINGS.md`。⚠️ 单测里 TrueSheet 是 `nativeSheetFake` 替身，**这条没有单测接缝**，只能上设备验。（gorhom 与其 patch 已随 SIGLA-1918 删除；历史见 ADR-0176 与 git 历史。）

## 精确钉版（预编译 XCFramework ABI）

- 🔴 **`expo-file-system` 精确钉 `58.0.11`、`expo-camera` 精确钉 `58.0.12`，别让 `expo install --fix` 写回 `~`**（SIGLA-1694；expo-camera 同一坑见 SIGLA-1703：`58.0.13` 的 ExpoCamera 预编译件缺 `AnyModule._classTypes`，装机启动即崩）：SDK 58 起 iOS 默认链 Expo 预编译 XCFramework（Podfile `EXPO_USE_PRECOMPILED_MODULES`），而 npm 上 `58.0.12` 自带的预编译件引用了 `expo-modules-core@58.0.26` 预编译件**不导出**的 `AnyModule._classTypes` ⇒ dyld `Symbol not found`，
  - **App 启动即崩**（JS 测试与 typecheck 全绿、`BUILD SUCCEEDED`，只有装机启动才暴露）。`58.0.11` 仍在矩阵范围内（①态）。
  - 解钉条件：新补丁的预编译件对 core 无缺失符号——确诊一行（在 `apps/mobile/ios/Pods` 跑）：`nm -u ExpoFileSystem/ExpoFileSystem.xcframework/ios-arm64_x86_64-simulator/ExpoFileSystem.framework/ExpoFileSystem | grep 15ExpoModulesCore | sort -u | comm -23 - <(nm -gU ExpoModulesCore/ExpoModulesCore.xcframework/ios-arm64_x86_64-simulator/ExpoModulesCore.framework/ExpoModulesCore | awk '{print $NF}' | sort -u)` 输出为空。
  - **升任何 expo-* 补丁后都值得对全部预编译模块跑一遍同样的比对。** `expo-image-manipulator` 精确钉 `58.0.15`（SIGLA-1963：`58.0.10–12` 缺 5 个符号、`58.0.13` 缺 4、`58.0.14` 缺 1、`58.0.16` 缺 2，唯独 `58.0.15` 为 0；预编译件在 npm 包 `prebuilds/output/<flavor>/xcframeworks/<Product>.tar.gz` 里，不用 `pod install` 就能 `tar xzf` 后 `nm` 比对）。

## codegen 坑

- 🔴 **codegen 报「must be of type React.ElementRef<>」= `node_modules` 里有陈旧的嵌套 `@react-native/codegen`，不是依赖不兼容**（SIGLA-674）：符号出自 `react-native-screens` 自带 spec，本仓无一行相关代码。**别去动 `react-native-screens` 版本、别写 patch**——`~4.30.0` 就在 Expo SDK 58 矩阵内（SIGLA-1694 升 SDK 58 时同样清过一批旧 RN 留下的嵌套孤儿：`metro-source-map` / `metro-symbolicate` / `ob1` 0.84.6）。
  - 真因：`.npmrc` 的 `node-linker=hoisted` 下 pnpm 跨大版本升级不剪嵌套孤儿，`node_modules/react-native/node_modules/@react-native/codegen` 仍是旧 RN 版本那份，其 TS parser 只认已废弃的 `React.ElementRef<>`，而当前 `react-native-screens` 的 spec 用的是 `ComponentRef`。归因链见 [SIGLA-674](https://linear.app/forsigner/issue/SIGLA-674)。
  - 确诊一行（**在仓根跑**）：`node -e "const p=require.resolve('@react-native/codegen/package.json',{paths:['node_modules/react-native/scripts']});console.log(p,require(p).version)"` —— 打出的版本不等于 `react-native` 的版本就是它。
  - 修法：删孤儿目录 + `pnpm install --frozen-lockfile`，再 `pnpm --filter mobile exec expo prebuild --platform ios --clean`。**`ios/` 整个 gitignored（CNG，本地生成）**，升过 SDK 之后别在旧 `ios/` 上做增量 `pod install`（Podfile 模板也会陈旧）。

## 工具链备忘

- 🔴 **`lint` script 是 SIGLA-685 才补上的**——在那之前 `apps/mobile` 压根没有这个 script，`turbo run lint` 直接跳过本包，所以 SIGLA-653 / 665 / 684 三票 AC 里那句「`pnpm lint` 干净」对 mobile 是**空跑**（闸本身一直有效，靠的是全仓 ESLint 闸（现 `pnpm lint:repo`）扫 `apps/**` + pre-commit 的 lint-staged，不是 `pnpm lint`）。现在 `eslint .` 的罩面与 block `12m` 的 `files` 同形（整包），`pnpm lint` 这条路才真的量得到 mobile。
- **typed routes 过期**：合入别人新增的 expo-router 路由后，`.expo/types/router.d.ts`（gitignore 生成物）不含新路由，tsc 报 `'"/xxx"' is not assignable to parameter of type ...`。本包的 `check-types` / `lint` task 开跑前会自动重生成（SIGLA-2502）；单独重生成跑根 `pnpm mobile:typed-routes`（同步写盘、不起 Metro、输出与 `expo start` 逐字节一致）。
