# 崩溃与错误遥测选型（SIGLA-607）

> 父票：SIGLA-606（mobile 第三方依赖准入判据）· 性能实测：SIGLA-609（本文所有性能主张标「待实测」）
> 调研日期：2026-09-11 · 目标壳：`apps/mobile`（Expo SDK 54 / RN 0.81.4 / newArch / Hermes / Reanimated 4.1 + worklets 0.5.1 / React Compiler 开）
> 本文只做选型结论，**不落代码**。

---

## 1. 结论摘要

1. **引 `@sentry/react-native`**。它是唯一同时满足准入六判据、且对 Expo prebuild / EAS Build / Hermes source map 有**一等官方支持**的候选。Bugsnag（现 SmartBear Insight Hub）技术上可用但 Expo 侧落后一个 SDK 世代；Firebase Crashlytics 对「Hermes JS 栈」这个我们最需要的场景支持最弱，且拖 Google 全家桶 + 硬 Xcode 版本下限。
2. **版本要先拍板**：Expo SDK 54 的 `bundledNativeModules.json` 把 `@sentry/react-native` 钉在 `~7.2.0`，而 7.x 线已在 `7.13.0`（2026-02-12）停更，修复现在只进 8.x（当前 `8.26.0`）。两条路二选一，见 §5.1。
3. **source map 两条路都通**，但形态不同：云构建靠 EAS environment variable 注入 `SENTRY_AUTH_TOKEN`；`eas build --local` **不支持 Secret 可见性的 EAS 变量**，token 必须落在本机 shell 环境。见 §4。
4. **共存已知坑两条，都有定论**：React Compiler × `annotateReactComponents`（组件名被改写成 `_temp`，Sentry 侧无修复、issue 已自然关闭）；worklets `bundleMode` × Sentry metro serializer（production 崩溃，8.12.0 已修，本仓当前**未开** bundleMode 故不触发）。见 §6。
5. **隐私边界**：Sentry 的默认值对交易 App **不够安全**——`maxBreadcrumbs` 默认 100、HTTP 请求默认进 breadcrumb、console log 默认采集。必须三层设防：客户端 `beforeSend` / `beforeBreadcrumb` 白名单式 scrub（纯函数规则表，建议放 `packages/shared-kernel`，两壳复用）+ 关闭 Session Replay + Sentry 服务端 Advanced Data Scrubbing 兜底。见 §7。
6. **代价量级（Sentry 自家 CI 基准，非我们的 App，待 SIGLA-609 实测）**：Android APK +5.24 MiB / 启动 +57.34 ms（new arch）；iOS 包 +1.53 MiB。见 §8。

---

## 2. 候选逐条过六判据

| 判据 | `@sentry/react-native` | `@bugsnag/react-native` + `@bugsnag/expo` | `@react-native-firebase/crashlytics` | 其他（Datadog / Embrace） |
|---|---|---|---|---|
| **① New Architecture 官方支持** | ✅ README「Features」逐条列出 **`RN New Architecture support`**（[README][sentry-readme]） | ✅ 7.21.0（2023-08-15）「This release adds support for apps using React Native New Architecture」；7.25.0 起补 bridgeless 同步初始化（[CHANGELOG][bugsnag-changelog]） | ✅ 但**「Required from v26」**——New Arch 需 `@react-native-firebase` v26+（[rnfirebase crashlytics][rnfb-crashlytics]） | ⚠️ 未逐条核 |
| **② Expo config plugin / 不破 prebuild** | ✅ 官方 plugin `"@sentry/react-native/expo"`，Expo 官方 docs 单列一篇指南（[Expo docs][expo-sentry]、[Sentry manual setup][sentry-expo-manual]） | ⚠️ 有 config plugin + `npx bugsnag-expo-cli init`，但 CLI **仅 macOS/Linux**；plugin 的定位是「报 release 的 build 元数据」（[Bugsnag Expo][bugsnag-expo]） | ⚠️ 有 config plugin，但必须 `expo prebuild --clean` + 管 `GoogleService-Info.plist`/`google-services.json`；**Expo Go 不可用**（[Expo docs][expo-firebase]） | ⚠️ Embrace 有 Expo plugin；Datadog peer 无 expo |
| **③ iOS + Android 双端对等** | ✅ sentry-cocoa + sentry-android 双原生 SDK | ✅ bugsnag-cocoa + bugsnag-android | ✅ 双端；但 **web 无对应**（不影响本票） | ✅ |
| **④ 近 12 个月维护活动** | ✅ 极活跃：`8.26.0` @ 2026-09-10，近一月 5 个 release（npm registry） | ⚠️ 尚可但慢：`8.10.0` @ 2026-07-10，一年 4 个 release；**`@bugsnag/source-maps` 最后发布 2024-05-02（>2 年）** | ✅ `26.4.0` @ 2026-09-05，高频 | ✅ Datadog `3.7.0` @ 2026-09-03 / Embrace `7.1.0` @ 2026-09-01 |
| **⑤ 可退出（替换成本可估）** | ✅ 面积 = `Sentry.init` 一处 + `Sentry.wrap(RootLayout)` + metro 包一层 + app.json 一个 plugin。退出 = 删这 4 处 | ✅ 同量级 | ⚠️ 退出还要拆 `@react-native-firebase/app` + 两个 Google 配置文件 + iOS 工具链下限 | ⚠️ Datadog/Embrace 面积更大（RUM/session 采集全家桶） |
| **⑥ 在 Expo SDK 54 兼容矩阵内** | ✅ **在矩阵内**：SDK 54 `bundledNativeModules.json` 写 `"@sentry/react-native": "~7.2.0"`；Sentry 官方文档要求 **Expo SDK 50+**（[Sentry Expo guide][sentry-expo-guide]） | ❌ **不在**：`@bugsnag/expo` 版本号跟 Expo SDK 走，最新 `57.0.0` 的 peer 是 `expo: ^56.0.0 \|\| ^57.0.0`；能吃 SDK 54 的是 `54.1.0`（2026-03-24，peer `expo: ^54.0.0`）。Bugsnag 自述支持窗口「~6 个月 / 约 3 个 major」，SDK 54 已在窗口边缘（[Bugsnag Expo][bugsnag-expo]） | ⚠️ peer 只写 `expo: >=47.0.0`，但当前版本要求 **Xcode 26.2 / Swift 6.2.3+ / macOS 15**（[rnfirebase 首页][rnfb-home]），与 SDK 54 的构建镜像不一定对齐 | ⚠️ 未逐条核 |
| **判定** | **✅ 全通过** | ❌ 卡 ⑥（且 ④ 的 source-maps 工具链停更） | ❌ 卡 ⑥/②（工具链侵入 + Hermes JS 栈支持弱，见 §3） | 否决：④⑤ 可过但 ⑥ 未验且 ⑤ 面积过大，无引入理由 |

> 注：Expo SDK 54 本身已落后三个 major（npm `expo` dist-tags：`sdk-54=54.0.37`，`latest=57.0.21`）。这不是本票要解的问题，但它是「Bugsnag 卡 ⑥」的直接成因——**升 Expo SDK 会改变这一格的结论**，属 SIGLA-606 的另一条线。

---

## 3. 为什么 Crashlytics 在「Hermes JS 栈」这条上最弱

Crashlytics 的本职是**原生**崩溃（NDK/signal/Objective-C）。RN 侧由 `@react-native-firebase/crashlytics` 补：

> "installs a global javascript exception handler, and it records a crash with a javascript stack trace any time an unhandled javascript exception is thrown" — [rnfirebase crashlytics usage][rnfb-crashlytics]

但该文档**通篇不提 Hermes source map / symbolication**。Hermes release bundle 是字节码，JS 栈是压缩后的行列号；没有 source map 上传通道，面板上拿到的就是一串 `index.android.bundle:1:284913`。而 Sentry 的 Expo 集成把 **Debug ID 注入 + source map 上传**做进了 metro serializer 和原生构建步骤（§4），这是本票 RFC 的核心诉求。

另两条实打实的成本：`stacktrace-js` 是其唯一 JS 依赖（运行时解析栈）；`@react-native-firebase/app` 会把整个 `firebase` JS SDK 拉进依赖图。

---

## 4. Hermes source map 上传怎么接进 EAS build

### 4.1 机制（三个组件，缺一不可）

| 组件 | 干什么 |
|---|---|
| **Metro plugin** `getSentryExpoConfig(__dirname)` | 「automatically generate Debug IDs for your applications' bundles. This is crucial for making source maps work properly with Sentry.」——[Sentry Metro docs][sentry-metro] |
| **Expo config plugin** `"@sentry/react-native/expo"` | prebuild 时往 iOS 插 Xcode build phase、往 Android 插 Gradle step，负责构建末尾跑 `sentry-cli` 上传 |
| **`SENTRY_AUTH_TOKEN`** | `sentry-cli` 的鉴权。org/project/url 可从 app.json 的 plugin config 读：「Sentry Org, Sentry Project, and Sentry Url will be loaded from the expo plugin config (app.json / app.config.js) if the environment variable isn't set」——[Sentry Expo sourcemaps][sentry-sourcemaps-expo] |

官方口径：「source maps for the native builds are uploaded automatically during EAS Builds and when building the native application release locally using `npx expo prebuild`」；「Source maps for the `Release` version of your application are uploaded automatically during the native application build」（[同上][sentry-sourcemaps-expo]、[Sentry Expo guide][sentry-expo-guide]）。Debug 构建不上传（metro dev server 自己 symbolicate）。

### 4.2 配置形态（建议，实现票再落）

`apps/mobile/app.json` —— plugin 里**只放非密**的 org/project/url：

```json
[
  "@sentry/react-native/expo",
  {
    "url": "https://sentry.io/",
    "organization": "<org-slug>",
    "project": "sigla-mobile"
  }
]
```

`apps/mobile/metro.config.js` —— **必须放在链尾**。官方说明：「The Sentry Metro Plugin doesn't overwrite the existing configuration, it extends or wraps existing properties」，并建议在有自定义 transformer 时「apply it as the last step」（[Sentry Metro docs][sentry-metro]）。本仓这条链已经很长（`withNativeWind` → lingui `babelTransformerPath` → `resolveRequest` 四段垫片 → css-interop/valtio canonicalize → blockList/useWatchman），Sentry 必须包在**最外层**，即现在 `module.exports = nwConfig` 那一行换成 `module.exports = getSentryExpoConfig(__dirname)` 之后再套一遍现有变换——**这是本次接入风险最高的一处，实现票要单独验 `expo export --platform ios` 产物**（详见 §6.2 的 identity bug 前科）。

### 4.3 两条构建路径

**(A) EAS 云构建**——`SENTRY_AUTH_TOKEN` 走 EAS environment variable，绑到 profile 的 `environment` 字段（本仓 `eas.json` 已有 `development`/`preview`/`production` 三个环境）。Sentry 文档：「For EAS builds, add [the token] as an EAS secret instead of using a `.env.local` file」（[Sentry manual setup][sentry-expo-manual]）。可见性按 Expo 定义选：`Secret` = 「Not readable outside of the EAS servers」，`Sensitive` = 「Obfuscated in EAS Build and Workflows job logs」（[Expo env vars][expo-env]）。

```bash
eas env:create --name SENTRY_AUTH_TOKEN --value <token> --environment production --visibility sensitive
```

⚠️ 这个 token 只在构建机上用，**不进 bundle**，所以千万别起名 `EXPO_PUBLIC_*`（会被内联进客户端包，见 `apps/mobile/AGENTS.md` 的 env 铁律）。

**(B) `eas build --local`**——**Secret 可见性的 EAS 变量在本地构建里拿不到**：「EAS environment variables with "Secret" visibility are not supported in local builds. Instead, set them in your local environment instead.」（[Expo local builds][expo-local-build]）所以本地路径是：

```bash
export SENTRY_AUTH_TOKEN=<token>      # 或 eas env:pull（Secret 拉不到，Sensitive/Plain 可以）
pnpm --filter mobile build:ios:local  # = eas build --platform ios --profile production --local
```

配套两个逃生阀，实现票要一并定：
- `SENTRY_DISABLE_AUTO_UPLOAD=true` —— 本地跑 release 包做性能/真机排查时关掉上传，避免本地包的 source map 覆盖掉生产 release 的（[Sentry 讨论 #3319][sentry-disable-upload]，注意它**只读系统环境变量**）。
- `SENTRY_ALLOW_FAILURE=true` —— 「If your build fails due to Sentry CLI error…you can allow failure of the `sentry-cli` step」（[Sentry troubleshooting][sentry-troubleshooting]）。**生产 profile 不该开**，否则会静默丢 source map。

**(C) 将来若接 EAS Update（OTA）**：本仓 `eas.json` 注释里已留了坑位。OTA bundle 的 source map 不走原生构建，要手动：

```bash
eas update
SENTRY_AUTH_TOKEN=<token> npx @sentry/expo-upload-sourcemaps dist
```

并注意官方警告：「Uploaded source maps have no associated releases. This is expected as updates can apply to multiple releases.」（[Sentry Expo sourcemaps][sentry-sourcemaps-expo]）

### 4.4 `requireCommit: true` 的影响

本仓 `eas.json` 开了 `cli.requireCommit`。Sentry 接入涉及 `app.json` / `metro.config.js` / 新增 `Sentry.init` 文件，全部是**必须提交后才能构建**的改动——不能靠 dirty working tree 试错。实现票的 QA 循环要按这个节奏排。

---

## 5. 版本选择：SDK 54 的 `~7.2.0` 钉子

### 5.1 事实

| 事实 | 出处 |
|---|---|
| Expo SDK 54 把 `@sentry/react-native` 钉在 `~7.2.0` | [`expo/sdk-54` bundledNativeModules.json][expo-bundled]（`"@sentry/react-native": "~7.2.0"`） |
| 7.x 线终结于 `7.13.0` @ 2026-02-12，此后无发布 | npm registry `@sentry/react-native` |
| 当前 latest = `8.26.0` @ 2026-09-10；`dist-tags` 另有 `v8.14 = 8.14.3`（backport 线） | npm registry |
| 8.x peer 与 7.x 完全一致：`expo >=49.0.0` / `react >=17.0.0` / `react-native >=0.65.0` | npm registry |
| v7→v8 的硬下限：**iOS 15.0+ / Xcode 16.4+ / AGP 7.4.0+ / Kotlin 1.8+ / Sentry Android Gradle Plugin 6.0.0** | [v7→v8 迁移指南][sentry-v7-v8] |

### 5.2 两条路

- **路 A（保守）**：`npx expo install @sentry/react-native` → 装到 7.2.x。`expo-doctor` 绿，但**拿不到 §6.2 的 worklets 修复**（8.12.0 才有），也拿不到后续任何修复。
- **路 B（推荐）**：装 8.x latest，在 `apps/mobile/package.json` 加 `expo.install.exclude` 把它排除出 doctor 校验（[Expo CLI docs][expo-install-exclude]）。代价 = 脱离 Expo 官方矩阵，兼容性由我们自己背；收益 = 拿到活跃修复线。RN 0.81 在 8.x 的支持窗口内（8.23.0 的 breaking note 是「if you target React Native < 0.75, add `use_modular_headers!`」，我们 0.81.4 不受影响）。

**建议路 B**，但**必须**在实现票里跑通 iOS + Android 双端 release 构建 + 一次真实 crash 的 symbolication 才算通过——8.x 的 CI 基线跑在 RN 0.86/0.87 上，0.81 属于「peer 允许但非主力测试面」。

---

## 6. 与 worklets / Reanimated 4 / React Compiler 共存

### 6.1 React Compiler × `annotateReactComponents` —— 🟡 有坑，无修复

[getsentry/sentry-react-native#5681][issue-5681]「React Compiler rewrites Sentry component annotations to `_temp` names when annotateReactComponents is enabled」，报告环境 = Expo / RN 0.81.5 / React 19.1.0 / newArch / hermes / `@sentry/react-native` 7.2.0 —— **和本仓几乎一模一样**。现象：开 `getSentryExpoConfig(__dirname, { annotateReactComponents: true })` 后，bundle 里的 `data-sentry-component` 注解拿到的是 React Compiler 改写后的 `_temp` 名而非真实组件名。issue 2026-03-21 关闭，**是 stale-bot 走流程关的，不是修复**。

👉 **结论：`annotateReactComponents` 保持默认关闭。** 本仓 `app.json` 的 `experiments.reactCompiler: true` 是既定事实，这条不能两全。丢的只是「事件上标组件名」这个增强，不影响崩溃捕获与 source map。

### 6.2 `react-native-worklets` bundleMode × Sentry metro serializer —— 🟢 已修，本仓当前不触发

[#6151][issue-6151]：`getSentryExpoConfig` + `getBundleModeMetroConfig` 组合下，production 构建（`expo export` / EAS Build）运行即崩 `Cannot read property 'code' of undefined`。根因（[PR #6188][pr-6188]）：`withSentryOptionsFromFile` 用对象展开重建 config，**破坏了 config 对象 identity**，Expo serializer 闭包持有的是原对象，worklets 写进新对象的 `getModulesRunBeforeMainModule` 对它不可见 → worklet runtime 入口模块被从 bundle 里丢掉。

- 修复进 **8.12.0**（2026-05-21）。临时解法是 `getSentryExpoConfig(__dirname, { optionsFile: false })`。
- **本仓现状**：`react-native-worklets@0.5.1` 确实带 `bundleMode/` 目录，但 `apps/mobile/metro.config.js` **没有调用 `getBundleModeMetroConfig`** → bundleMode 未开 → 该坑不触发。
- 🔴 但这条前科正好印证 §4.2 的判断：**Sentry 的 metro wrapper 与本仓这条已经很长的 config 链是真实风险面**。它对 `serializer` 的包裹方式历史上就出过 identity bug；本仓还额外重写了 `transformerPath`（NativeWind）、`babelTransformerPath`（lingui）、`resolveRequest`（4 段垫片 + 2 个 canonicalize）。实现票的验收里必须有 `expo export --platform ios` 和 `--platform android` 产物比对。

### 6.3 Reanimated 4.1 —— 🟢 未见 Sentry 特异冲突

`getsentry/sentry-react-native` 上搜 `reanimated` 59 条、`worklets` 14 条，全是版本升级噪声或 §6.2 那条，**没有 Reanimated 运行时冲突类 issue**。Reanimated 自己仓库里的原生崩溃（`EXC_BAD_ACCESS` in Worklets serialization 等）是 Reanimated 自身问题——恰恰是我们引 Sentry 后能第一次**看见**的那类崩溃，属正收益。

### 6.4 pnpm monorepo —— 🟡 未验，列为未知

本仓是 pnpm isolated/symlink + 已经为 metro 手写了大量 resolution 垫片。`sentry-cli` 在原生构建阶段是靠 node 解析 `@sentry/cli` 找二进制的，pnpm 的 symlink 布局下**可能**需要额外 hoist。未查到定论（GitHub search API 限流），实现票首跑就能暴露。

---

## 7. 隐私边界（交易 App 的硬要求）

### 7.1 默认值为什么不安全

| 选项 | 默认 | 对我们的风险 |
|---|---|---|
| `sendDefaultPii` | `false` ✅ | 保持 false。文档：「If this flag is enabled, certain personally identifiable information (PII) is added by active integrations」——注意 Sentry 官方 Expo 示例里写的是 `sendDefaultPii: true`，**照抄即事故** |
| `maxBreadcrumbs` | `100` ⚠️ | 100 条面包屑 = 一整段交易会话轨迹 |
| HTTP breadcrumb | 默认开 ⚠️ | 「HTTP requests … included in breadcrumbs by default」。HL info/exchange endpoint 的 URL 本身不带地址，但 **`ui.click`、console、以及任何我们自己 `addBreadcrumb` 的东西会带** |
| `enableLogs` / `enableAutoConsoleLogs` | `true` ⚠️ | console 日志直接上传。本仓调试期打的余额/订单日志会原样出境 |
| `attachStacktrace` | `true` | 栈帧局部变量可能带值（Sentry 的 `$frame.vars.*` 选择器就是为这个存在的） |
| Session Replay | 需显式开 | **一律不开**。即使官方默认「masks all text content, images, webviews, and user input by default」，交易界面录屏的风险收益比不成立 |

出处：[Sentry RN 配置选项][sentry-options]、[Breadcrumbs][sentry-breadcrumbs]、[Session Replay privacy][sentry-replay-privacy]。

### 7.2 三层设防（建议）

**第 1 层 · 客户端出站闸（必须，代码）**

`beforeBreadcrumb` + `beforeSend` 双钩子，做**白名单 + 正则 redact**，而不是黑名单删字段：

- redact 目标：`0x[a-fA-F0-9]{40}`（EVM 地址）、`0x[a-fA-F0-9]{64}`（私钥 / agent key / txHash 同形，一律打掉）、Privy 的 embedded wallet id、任何订单字段（`oid`/`cloid`/`sz`/`px`/`limitPx`）、任何余额/保证金数值。
- `beforeBreadcrumb` 里直接 `return null` 干掉 `category === "console"` 与签名相关的 `ui.click`。
- `maxBreadcrumbs` 收到 20~30。
- `enableAutoConsoleLogs: false`。

**第 2 层 · 服务端兜底（必须，配置）**

Sentry 的 Advanced Data Scrubbing，「an alternative way to redact sensitive information **just before it is saved in Sentry**」，在 org **和** project 两级都能配，规则 = Method（Remove/Mask/Hash/Replace）+ Data Type（含自定义 regex）+ Source 选择器（`$string` / `extra.**` / `$error.value` / `breadcrumbs.values.*` / `$frame.vars.foo`）（[Advanced Data Scrubbing][sentry-adv-scrub]）。**在 org 级配 `$string` + 地址/私钥 regex → Remove**，这样即便某天客户端钩子被改漏，数据也不会落库。

**第 3 层 · 数据驻留（一次性决策，不可逆）**

Sentry 的 US (Iowa) / EU (Frankfurt) 只能在**建 org 时**选，「once selected, your data storage location can't be changed. The only way to switch it is by creating a new organization」（[Data storage location][sentry-region]）。**建 org 前必须先拍板**，不然要重建组织。

### 7.3 scrub 规则该落在哪一层

按根 `CLAUDE.md` 的落点判据：

- **规则表 + `scrubEvent()` / `scrubBreadcrumb()` 纯函数 → `packages/shared-kernel/`**。判据对齐：跨 context 复用、**无领域不变量**（它只是字符串正则，不持有业务规则）、React-free、web 壳将来接 Sentry 时同一份规则直接复用。同时天然可 vitest 单测（喂一条含地址的假 event，断言出来是 `[Filtered]`）。
- **`Sentry.init(...)` 装配 + plugin/metro 配置 → `apps/mobile/src/platform/telemetry/`**。判据对齐：跨屏横切、壳级、挂 root。对称 `platform/auth/`、`platform/i18n/`。
- **❌ 不要落进 `contexts/*`**。遥测不是任何 bounded context 的领域关切，往 `contexts/perps` 里塞 `captureException` 会同时破坏「三层 React-free」的意图与 context 边界。context 内部只管抛结构化 Error，捕获与脱敏由壳负责。
- **❌ 不要靠「小心别打日志」的人肉约定兜底**。规则表是唯一真相源，写成纯函数 + 测试。

---

## 8. 包体积与启动耗时

数据来自 **Sentry 自己的 CI 性能基准**（每个 PR 自动跑 plain vs with-Sentry 对照，贴在 PR 评论里）。以 [PR #6188][pr-6188] 的那次运行为例：

| 平台 | 指标 | Plain | With Sentry | Diff |
|---|---|---|---|---|
| iOS (new arch) | 包体积 | 5.15 MiB | 6.68 MiB | **+1.53 MiB** |
| iOS (new arch) | 启动 | 3839.71 ms | 1214.31 ms | *-2625.40 ms*（见下） |
| Android (new arch) | 包体积 | 48.30 MiB | 53.54 MiB | **+5.24 MiB** |
| Android (new arch) | 启动 | 503.52 ms | 560.86 ms | **+57.34 ms** |
| Android (legacy) | 启动 | 411.73 ms | 450.06 ms | +38.33 ms |

🔴 **iOS 启动那一列明显失真**（「加了 Sentry 反而快 2.6 秒」不可能），Plain 基线 3800 ms 本身就不是一个健康数字，该 harness 的 iOS 冷启动测量不可信。**iOS 启动开销视为未知。**

另外两个可控旋钮（[Sentry Metro docs][sentry-metro]）：`includeWebReplay: false` 与 `includeWebFeedback: false` 能把 `@sentry/replay` / `@sentry-internal/feedback` 从 bundle 里剔掉——我们是纯原生壳，**两个都该关**。

> ⚠️ **以上全是 Sentry demo app 的数字，不是 Sigla 的数字。本仓真实包体/启动/JS bundle 增量归 SIGLA-609 实测。** 特别是 Android 的 +5.24 MiB 是在一个 48 MiB 基线上测的，我们的基线不同，绝对值不可迁移。

---

## 9. 风险与未知

| # | 风险 | 严重度 | 处置 |
|---|---|---|---|
| R1 | **metro.config.js 链尾包裹**：本仓已重写 `transformerPath`/`babelTransformerPath`/`resolveRequest`/`blockList`，Sentry serializer 再包一层，历史上就出过 config identity bug（§6.2） | 🔴 高 | 实现票必做：`expo export` 双平台产物比对 + release 包真机冒烟 |
| R2 | **版本路线未定**（SDK 54 钉 `~7.2.0` vs latest 8.26.0，§5） | 🔴 高 | 大佬拍板；推荐路 B + `expo.install.exclude` |
| R3 | **`requireCommit: true`** 让每次接入试错都要先 commit | 🟡 中 | 用 worktree 分支迭代，别污染 develop |
| R4 | **pnpm isolated 下 `sentry-cli` 解析**未验（§6.4） | 🟡 中 | 首次 `--local` 构建即暴露 |
| R5 | **Sentry org 的数据驻留不可改**（§7.3） | 🟡 中 | 建 org 前决策，一次性 |
| R6 | **隐私钩子的回归防护**：客户端 scrub 规则被改漏没有闸 | 🔴 高 | 规则表放 shared-kernel + vitest 断言；服务端 Advanced Data Scrubbing 兜底 |
| R7 | **8.x 的 CI 主力测试面是 RN 0.86/0.87**，0.81 属 peer 允许但非主测 | 🟡 中 | 实现票双端 release 构建 + 真实 crash symbolication 验收 |
| R8 | RN 0.81 / Expo SDK 54 本身已落后 3 个 major | 🟢 低（本票外） | 归 SIGLA-606 另一条线 |
| U1 | iOS 冷启动开销 | 未知 | SIGLA-609 |
| U2 | 本仓真实包体增量 | 未知 | SIGLA-609 |
| U3 | Sentry 定价 / 事件配额在我们的崩溃量级下是否够 | 未查 | 商务侧，非本票 |

---

## 10. 建议

**✅ 引 `@sentry/react-native`。** 理由，按权重排：

1. **唯一过六判据的候选**。Bugsnag 卡在 Expo SDK 54 兼容矩阵外（`@bugsnag/expo` 最新只吃 SDK 56/57），Crashlytics 在我们最需要的 Hermes JS symbolication 上没有文档化支持、还拖 Google 全家桶和 Xcode 26.2 下限。
2. **Hermes source map 是官方一等路径**，云构建与 `--local` 两条路都有明确配置形态（§4），没有自研胶水。
3. **退出成本是 4 个点**：`Sentry.init` 一处、`Sentry.wrap` 一处、metro 一层、app.json 一个 plugin。这是本文最重要的一条——它让「引错了」的代价可控。
4. **已知共存坑都有定论**：React Compiler 那条靠关 `annotateReactComponents` 规避（代价是丢一个非核心增强）；worklets 那条本仓当前不触发且上游已修。

**接入前必须先定的三件事**（不定就别开实现票）：

1. **版本路线**：7.2.x（Expo 矩阵内、停更）还是 8.26.x（活跃、脱矩阵）。推荐后者。
2. **Sentry org 的数据驻留区域**（US/EU，不可逆）。
3. **scrub 规则表的落点**（建议 `packages/shared-kernel` 纯函数 + `apps/mobile/src/platform/telemetry/` 装配）与初版规则清单。

**实现票的验收线**（建议写进子票 AC）：

- [ ] `Sentry.init` 配置显式写死：`sendDefaultPii: false`、`maxBreadcrumbs: 20`、`enableAutoConsoleLogs: false`、不引 `mobileReplayIntegration`、`includeWebReplay: false` + `includeWebFeedback: false`
- [ ] `beforeSend` / `beforeBreadcrumb` 走 shared-kernel 的纯函数 scrub，**带 vitest**（喂含 `0x` 地址 / 私钥 / 订单字段的假 event，断言全被 `[Filtered]`）
- [ ] Sentry org + project 两级 Advanced Data Scrubbing 规则已配（截图为证）
- [ ] `pnpm --filter mobile exec expo export --platform ios` 与 `--platform android` 产物正常（对照接入前）
- [ ] `eas build --local` 出 production 包 + 人为触发一次 crash，Sentry 面板上拿到**带真实文件名/行号的 JS 栈**
- [ ] 云构建（EAS `production` profile）同样跑通一次，`SENTRY_AUTH_TOKEN` 走 EAS environment variable（**非** `EXPO_PUBLIC_*`）
- [ ] 面板上抽查一条真实事件，确认无钱包地址 / agent key / 订单明细

---

## 引证索引

[sentry-readme]: https://github.com/getsentry/sentry-react-native/blob/main/README.md
[sentry-changelog]: https://github.com/getsentry/sentry-react-native/blob/main/CHANGELOG.md
[expo-sentry]: https://docs.expo.dev/guides/using-sentry/
[sentry-expo-guide]: https://docs.sentry.io/platforms/react-native/guides/expo/
[sentry-expo-manual]: https://docs.sentry.io/platforms/react-native/manual-setup/expo/
[sentry-sourcemaps-expo]: https://docs.sentry.io/platforms/react-native/sourcemaps/uploading/expo/
[sentry-metro]: https://docs.sentry.io/platforms/react-native/manual-setup/metro/
[sentry-troubleshooting]: https://docs.sentry.io/platforms/react-native/troubleshooting/
[sentry-options]: https://docs.sentry.io/platforms/react-native/configuration/options/
[sentry-breadcrumbs]: https://docs.sentry.io/platforms/react-native/enriching-events/breadcrumbs/
[sentry-replay-privacy]: https://docs.sentry.io/platforms/react-native/session-replay/privacy/
[sentry-sensitive-data]: https://docs.sentry.io/platforms/react-native/data-management/sensitive-data/
[sentry-adv-scrub]: https://docs.sentry.io/product/data-management-settings/scrubbing/advanced-datascrubbing/
[sentry-region]: https://docs.sentry.io/organization/data-storage-location/
[sentry-v7-v8]: https://docs.sentry.io/platforms/react-native/migration/v7-to-v8/
[sentry-disable-upload]: https://github.com/getsentry/sentry-react-native/discussions/3319
[issue-5681]: https://github.com/getsentry/sentry-react-native/issues/5681
[issue-6151]: https://github.com/getsentry/sentry-react-native/issues/6151
[pr-6188]: https://github.com/getsentry/sentry-react-native/pull/6188
[expo-env]: https://docs.expo.dev/eas/environment-variables/
[expo-local-build]: https://docs.expo.dev/build-reference/local-builds/
[expo-install-exclude]: https://docs.expo.dev/more/expo-cli/
[expo-bundled]: https://github.com/expo/expo/blob/sdk-54/packages/expo/bundledNativeModules.json
[expo-firebase]: https://docs.expo.dev/guides/using-firebase/
[bugsnag-changelog]: https://github.com/bugsnag/bugsnag-js/blob/master/CHANGELOG.md
[bugsnag-expo]: https://docs.bugsnag.com/platforms/react-native/expo/
[bugsnag-rn]: https://docs.bugsnag.com/platforms/react-native/react-native/
[bugsnag-newarch-issue]: https://github.com/bugsnag/bugsnag-js/issues/1767
[rnfb-home]: https://rnfirebase.io/
[rnfb-crashlytics]: https://rnfirebase.io/crashlytics/usage

| 编号 | URL |
|---|---|
| Sentry RN README（New Arch 支持 / RN >= 0.65 要求） | <https://github.com/getsentry/sentry-react-native/blob/main/README.md> |
| Sentry RN CHANGELOG | <https://github.com/getsentry/sentry-react-native/blob/main/CHANGELOG.md> |
| Expo 官方 Sentry 指南 | <https://docs.expo.dev/guides/using-sentry/> |
| Sentry Expo guide（SDK 50+ 要求 / 自动上传 source map） | <https://docs.sentry.io/platforms/react-native/guides/expo/> |
| Sentry Expo manual setup（plugin 形态 / metro / EAS secret） | <https://docs.sentry.io/platforms/react-native/manual-setup/expo/> |
| Sentry Expo source maps 上传 | <https://docs.sentry.io/platforms/react-native/sourcemaps/uploading/expo/> |
| Sentry Metro plugin（Debug ID / 链尾 / includeWebReplay） | <https://docs.sentry.io/platforms/react-native/manual-setup/metro/> |
| Sentry RN troubleshooting（SENTRY_ALLOW_FAILURE / New Arch Java 栈） | <https://docs.sentry.io/platforms/react-native/troubleshooting/> |
| Sentry RN 配置选项（默认值） | <https://docs.sentry.io/platforms/react-native/configuration/options/> |
| Sentry RN breadcrumbs | <https://docs.sentry.io/platforms/react-native/enriching-events/breadcrumbs/> |
| Sentry Session Replay 隐私默认 | <https://docs.sentry.io/platforms/react-native/session-replay/privacy/> |
| Sentry 敏感数据 / beforeSend | <https://docs.sentry.io/platforms/react-native/data-management/sensitive-data/> |
| Sentry Advanced Data Scrubbing（服务端） | <https://docs.sentry.io/product/data-management-settings/scrubbing/advanced-datascrubbing/> |
| Sentry 数据驻留区域（不可改） | <https://docs.sentry.io/organization/data-storage-location/> |
| Sentry v7→v8 迁移（iOS 15 / Xcode 16.4 / AGP 7.4） | <https://docs.sentry.io/platforms/react-native/migration/v7-to-v8/> |
| issue #5681 React Compiler × annotateReactComponents | <https://github.com/getsentry/sentry-react-native/issues/5681> |
| issue #6151 worklets bundleMode 生产崩溃 | <https://github.com/getsentry/sentry-react-native/issues/6151> |
| PR #6188 修复 + 官方 CI 性能基准表 | <https://github.com/getsentry/sentry-react-native/pull/6188> |
| Expo EAS 环境变量（plain/sensitive/secret） | <https://docs.expo.dev/eas/environment-variables/> |
| Expo 本地构建（Secret 不支持） | <https://docs.expo.dev/build-reference/local-builds/> |
| Expo CLI（install.exclude） | <https://docs.expo.dev/more/expo-cli/> |
| Expo SDK 54 bundledNativeModules（`@sentry/react-native: ~7.2.0`） | <https://github.com/expo/expo/blob/sdk-54/packages/expo/bundledNativeModules.json> |
| Expo 官方 Firebase 指南 | <https://docs.expo.dev/guides/using-firebase/> |
| Bugsnag CHANGELOG（7.21.0 New Arch） | <https://github.com/bugsnag/bugsnag-js/blob/master/CHANGELOG.md> |
| Bugsnag Expo 指南（支持窗口 ~6 个月 / 3 major） | <https://docs.bugsnag.com/platforms/react-native/expo/> |
| Bugsnag RN 指南（RN 0.60+） | <https://docs.bugsnag.com/platforms/react-native/react-native/> |
| Bugsnag New Arch feature request（released） | <https://github.com/bugsnag/bugsnag-js/issues/1767> |
| react-native-firebase 首页（Xcode 26.2 / Swift 6.2.3 / 需 dev build） | <https://rnfirebase.io/> |
| react-native-firebase Crashlytics 用法（New Arch「Required from v26」） | <https://rnfirebase.io/crashlytics/usage> |
| npm registry（各包 latest / 发布日期 / peerDependencies） | `https://registry.npmjs.org/<pkg>`（2026-09-11 查） |
