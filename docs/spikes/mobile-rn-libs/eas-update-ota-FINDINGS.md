# EAS Update（OTA 热更）接入路径与审核合规边界 — FINDINGS

- **票**：SIGLA-608（父 map：SIGLA-606）
- **域**：`apps/mobile`（RN 0.81.4 / Expo SDK 54 / newArchEnabled / Hermes / expo-router 6 / React 19.1 / pnpm monorepo + EAS）
- **调研日期**：2026-09-11
- **状态**：调研结论，**未改任何代码 / 未装依赖**

---

## 1. 结论摘要

1. **可以接，而且应该接。** OTA 热更**不违反** App Store 与 Google Play 的规则——前提是只下发 **interpreted code（JS）+ 资产**，且**不改变 App 的 primary purpose**。这条豁免不是 Expo 的自我宣称，而是写在 Apple Developer Program License Agreement（ADPLA）§3.3.1(B) 与 Google Play「Device and Network Abuse」全文里的**原文条款**（§2 逐条引）。
2. **但 OTA 不是万能应急阀。** 合规上线只能修 JS/样式/文案/资产；红线是「改 primary purpose / 绕过签名与沙箱 / 开 App 商店」。**产品级新功能、改变 App 用途或宣传定位的变更必须走审核**——把 OTA 当「绕审核发功能」的通道，命中的是 App Store Review Guideline 2.5.2 与 ADPLA 3.3.1(B)(a)，风险是下架而不是驳回。
3. **技术上零阻力**：`expo-updates` 是 Expo 一方模块（SDK 54 对应 `expo-updates@29.0.20`），**无需 config plugin**（走 app config 的 `updates` 字段 + CNG prebuild），New Architecture 官方支持，iOS/Android 对等——准入六判据**全过**。
4. **`runtimeVersion` 选 `appVersion`，不选 `fingerprint`**（与直觉相反，理由是硬证据）。两者都与本仓 `appVersionSource: "remote"` + `autoIncrement` 不冲突——官方明文禁止的只有 `nativeVersion`。但 `fingerprint` 命中两个**仍未修复的上游 open issue**（expo/eas-cli#4137 / #3954），且**两个都正好打在本仓形态上**（那 6 个受影响的 iOS 自动链接库本仓全有 + 本仓是纯 CNG），失败模式是**OTA 静默推不到任何设备**。替代方案：`appVersion` 当 runtime key + `@expo/fingerprint` 当 CI 闸，安全性拿到、可达性不押注。详见 §3.3。
5. **channel 映射三 profile 同名**：`development` / `preview` / `production`，channel 与 branch 同名（EAS 默认 channel↔同名 branch 链接）。
5b. **monorepo 侧本仓处在安全区**：`node-linker=hoisted` 避开了整个 pnpm virtual-store 指纹 bug 支线；「symlink 导致 update 丢资产」在上游 issue tracker **零命中**，不应写成风险。真正的「build ≠ update」是结构性的：**`eas build` 传 committed state 的 shallow clone，`eas update` 导出工作目录**——唯一护栏是 `cli.requireCommit: true`，**本仓已开，不得关闭**。详见 §3.6。
6. **回滚有官方机制但有物理延迟**：`eas update:rollback` / `update:republish` / `update:roll-back-to-embedded` / `channel:pause`。**关键事实**：更新默认「本次启动下载、下次启动生效」，所以推错后**每个已下到坏包的用户仍会再跑一次坏包**才回滚成功。对交易 App 这意味着 OTA 的真实 MTTR 不是 0，必须配 `--rollout-percentage` 灰度。
7. **与 SIGLA-607（崩溃遥测）必须统一 release 标识**：Sentry 侧源码映射对 OTA bundle 是**独立一条上传路径**（`npx @sentry/expo-upload-sourcemaps dist`），且官方明说「上传的 source map 不关联 release」。因此 **必须**在客户端打 `expo-update-id` / `expo-is-embedded-update` tag，否则线上崩溃无法定位到具体 OTA 批次。两票要一起设计，不能各做各的。

---

## 2. 审核合规边界（引原文）

### 2.1 Apple — App Store Review Guidelines 2.5.2（Last Updated: June 8, 2026）

> **2.5.2** Apps should be self-contained in their bundles, and may not read or write data outside the designated container area, nor may they download, install, or execute code which introduces or changes features or functionality of the app, including other apps. Educational apps designed to teach, develop, or allow students to test executable code may, in limited circumstances, download code provided that such code is not used for other purposes. Such apps must make the source code provided by the app completely viewable and editable by the user.

URL：<https://developer.apple.com/app-store/review/guidelines/>

**单看 2.5.2 会得出「OTA 一律禁止」的错误结论。** 2.5.2 管的是 **executable code**；RN 的 JS bundle 是 **interpreted code**，由 ADPLA 单独开口。

### 2.2 Apple — Developer Program License Agreement §3.3.1(B) Executable Code（last updated August 18, 2026）

这条才是 OTA 的**法律依据**，原文：

> **B. Executable Code**
> Except as set forth in the next paragraph, an Application may not download or install executable code. **Interpreted code may be downloaded to an Application but only so long as such code: (a) does not change the primary purpose of the Application by providing features or functionality that are inconsistent with the intended and advertised purpose of the Application (b) does not bypass signing, sandbox, or other security features of the OS; and (c) for Applications distributed on the App Store, does not create a store or storefront for other Applications.**
> An Application that is a programming environment intended for use in learning how to program may download and run executable code so long as the following requirements are met: (i) no more than 80 percent of the Application's viewing area or screen may be taken over with executable code, except as otherwise permitted in the Documentation, (ii) the Application must present a reasonably conspicuous indicator to the user within the Application to indicate that the user is in a programming environment, (iii) the Application must not create a store or storefront for other code or applications, and (iv) the source code provided by the Application must be completely viewable and editable by the user (e.g., no pre-compiled libraries or frameworks may be included with the code downloaded).

URL：<https://developer.apple.com/support/terms/apple-developer-program-license-agreement/>（§3 Program Requirements → 3.3.1 APIs and Functionality → B. Executable Code）

**另一条相邻红线**（同协议 §3.3.1(C) Additional Features or Functionality）：

> Without Apple's prior written approval or as permitted under Section 3.3.9(A) (In-App Purchase API), an Application may not provide, unlock or enable additional features or functionality through distribution mechanisms other than the App Store, Custom App Distribution or TestFlight.

→ **用 OTA「解锁 / 启用附加功能」是明确禁止的**。OTA 下发的必须是「已审核形态的修正」，不是「审核时藏起来、过审后开闸的功能」。

#### Sigla 语境下的可做 / 不可做

| 动作 | 判定 | 依据 |
|---|---|---|
| 修 JS 崩溃 / 计算 bug（BigNumber 精度、盘口渲染） | ✅ 可 OTA | 3.3.1(B)，不改 primary purpose |
| 改文案 / i18n catalog / 样式 / 布局 / 图标资产 | ✅ 可 OTA | 同上 |
| 调 HL endpoint、改 WS 重连退避、改 builder fee 展示 | ✅ 可 OTA | 同上（仍是「第三方 HL 客户端」这一 advertised purpose 内） |
| 灰度开关关掉某个出问题的下单入口 | ✅ 可 OTA（关闭 ≠ 解锁） | 3.3.1(B)；注意别做成「审核时关、过审后开」 |
| 上线一个审核版本里根本不存在的新产品面（比如新增法币入金、新增社交） | ❌ 必须走审核 | 3.3.1(C) + 2.5.2 |
| 加 / 改权限（相机、相册、通知）、升 Expo SDK、加原生模块 | ❌ 技术上也不行 | EAS Update FAQ：需新 binary |
| 把审核时隐藏的功能用 OTA 打开 | ❌ 明确违规 | 3.3.1(B)(a) + 3.3.1(C) |

> ⚠️ 交易 App 的额外注意：`ITSAppUsesNonExemptEncryption: false` 与出口合规声明属于 binary 元数据，OTA 改不了；任何触及加密使用面的 JS 变更需要重新评估该声明。

### 2.3 Google — Play Developer Program Policy「Device and Network Abuse」

原文（Full Policy 段）：

> An app distributed via Google Play may not modify, replace, or update itself using any method other than Google Play's update mechanism. Likewise, an app may not download executable code (such as dex, JAR, .so files) from a source other than Google Play. **This restriction does not apply to code that runs in a virtual machine or an interpreter where either provides indirect access to Android APIs (such as JavaScript in a webview or browser).**

以及：

> Apps or third-party code, like SDKs, with interpreted languages (JavaScript, Python, Lua, etc.) loaded at run time (for example, not packaged with the app) must not allow potential violations of Google Play policies.

URL：<https://support.google.com/googleplay/android-developer/answer/16559646?hl=en>

**结论**：Play 侧同样开口给 interpreted code；Hermes 执行的 JS bundle 属于「interpreter」范畴，不是 dex/JAR/.so。约束是**下发的 JS 本身不得造成任何 Play 政策违规**——即 OTA 后的 App 仍要满足 Deceptive Behavior、Financial Services 等全部政策。

相关但独立的红线：Play「Deceptive Behavior」要求 store listing（标题 / 截图 / 描述）与 App 实际功能一致（<https://support.google.com/googleplay/android-developer/answer/17190352?hl=en>）。**OTA 把 App 改成与商店描述不符，命中的是这一条**，与「能不能下发代码」是两根轴。

### 2.4 Expo 官方对合规的表述（次级源，可作为佐证不作为判官）

> "you need to follow the rules of the platforms and app stores you are building for" —— EAS Update FAQ，且该页直接把读者指向 Apple ADPLA 与 Google Play 的 downloading-code 政策。

URL：<https://docs.expo.dev/eas-update/faq/>

---

## 3. 接入路径与配置形态

### 3.0 准入六判据核对（`expo-updates`）

| 判据 | 结论 | 证据 |
|---|---|---|
| 1. New Architecture 官方支持 | ✅ | "As of SDK 53, all `expo-*` packages in the Expo SDK support the New Architecture (including bridgeless)." <https://docs.expo.dev/guides/new-architecture/> |
| 2. config plugin 可用或纯 JS | ✅ **无需插件** | 通过 app config `updates` 字段 + `runtimeVersion` 配置，CNG prebuild 期写进 `Expo.plist` / `AndroidManifest.xml`。<https://docs.expo.dev/eas-update/getting-started/> |
| 3. iOS + Android 双端对等 | ✅ | 同一 API，`eas update -p all` 默认双端；配置项双端对称 |
| 4. 近 12 个月维护活动 | ✅ | Expo 一方模块，随 SDK 同步发版；npm dist-tag `sdk-54 → 29.0.20`，`latest → 57.0.21` |
| 5. 可退出 | ✅ | 卸载 `expo-updates` + 移除 app config 的 `updates`/`runtimeVersion` 即回到纯 binary 发布；已发出的 update 用 `roll-back-to-embedded` 收场 |
| 6. Expo SDK 54 兼容矩阵内 | ✅ | 一方模块，`expo-updates@29.0.20` 即 SDK 54 对应版本 |

### 3.1 装什么

```bash
# 不要现在执行——本票只出结论
pnpm --filter mobile exec expo install expo-updates   # → expo-updates@~29.0.20
pnpm --filter mobile exec eas update:configure
```

`eas update:configure` 会写 app config 的 `updates.url` + `runtimeVersion` + `extra.eas.projectId`（本仓 projectId 已有：`a0fb8126-086c-40e6-8a0a-0fc7bb055ada`）。

### 3.2 `app.json` 目标形态

```jsonc
{
  "expo": {
    // ...现有字段不动...
    "runtimeVersion": { "policy": "fingerprint" },
    "updates": {
      "url": "https://u.expo.dev/a0fb8126-086c-40e6-8a0a-0fc7bb055ada",
      "enabled": true,
      "checkAutomatically": "ON_LOAD",   // 默认值，显式写出便于 review
      "fallbackToCacheTimeout": 0        // 默认值 0 = 启动不阻塞，更新下次启动生效
    }
  }
}
```

- `fallbackToCacheTimeout` 默认 **0**：**不要调大**。交易 App 冷启动阻塞去拉 manifest 是体感灾难，且弱网下会放大。官方定义："How long (in ms) to wait for the app to check for and fetch a new update upon launch before falling back to the most recent update already present on the device. Defaults to 0."（<https://docs.expo.dev/versions/latest/config/app/>）
- `checkAutomatically` 可选 `ON_LOAD`（默认）/ `ON_ERROR_RECOVERY` / `WIFI_ONLY` / `NEVER`。
- `useEmbeddedUpdate` 默认 `true`，**保持默认**——`roll-back-to-embedded` 这条回滚路径依赖它。

### 3.3 `runtimeVersion` 策略选型（与 `appVersionSource: "remote"` 的配合）

**先把冲突面说清楚**：`appVersionSource: "remote"` 托管的只有 `ios.buildNumber` / `android.versionCode`；`app.json` 的 `version`（营销版本，当前 `1.0.0`）**仍在本地**。官方明文只禁一种组合：

> "It's not supported if you are using EAS Update and runtime policy set to `"runtimeVersion": { "policy": "nativeVersion" }`. For similar behavior, use the `"appVersion"` policy instead."
> —— <https://docs.expo.dev/build-reference/app-versions/>

即 **`nativeVersion` ✗ 出局**（它把 buildNumber 编进 runtimeVersion，而 buildNumber 被 EAS 自增 → 每个 build 一个新 runtime，OTA 永远推不到任何用户）。`appVersion` 与 `fingerprint` **都不读 buildNumber**，与 `remote` + `autoIncrement` 无冲突。

| 策略 | 与本仓配合 | 判定 |
|---|---|---|
| `nativeVersion` | ❌ 与 `autoIncrement` 官方不支持 | 出局 |
| `sdkVersion` | 粒度太粗：同 SDK 内加原生依赖不会换 runtime → 可能把新 JS 推给旧原生包 | 出局 |
| `appVersion` | runtimeVersion = `1.0.0`，与 `autoIncrement` 兼容、取值可预测、**不受 fingerprint 一致性问题影响**。风险：加了原生依赖却忘改 `version` → 新 JS 落到旧原生包上崩溃（可用 CI 闸兜住，见下） | **主推** |
| `fingerprint` | 理论最安全（原生面一变 runtime 自动分叉），但**本仓命中两个上游 open issue**（见下），失败模式是 OTA 静默推不到任何设备 | 目标态，**先别用**，等 §3.6 实测 + 上游修复 |

官方表述：

> "Automatic policies: Use `"appVersion"` for straightforward updates, or `"fingerprint"` for maximum safety—it will increment the runtime version whenever anything that may impact the native runtime changes."
> —— <https://docs.expo.dev/eas-update/runtime-versions/>

**为什么不直接用官方的「最安全档」`fingerprint`——两个 open issue 正好打在本仓形态上**：

1. **expo/eas-cli#4137（OPEN，2026-08-02，无 maintainer 修复）**：EAS Build worker 在 **`pod install` 之后**才算 runtime version，而本地 eas-cli 在之前算 → `rncoreAutolinkingIos` 下的 6 个目录哈希**永远对不上**。issue 点名的 6 个库是 `reanimated` / `screens` / `svg` / `safe-area-context` / `async-storage` / `worklets`——**本仓 `package.json` 里这 6 个全在**。iOS 侧命中，Android 侧通过。<https://github.com/expo/eas-cli/issues/4137>
2. **expo/eas-cli#3954（OPEN，2026-07-04）**：eas-cli 对「managed 状态」算指纹，worker 在 `expo prebuild` **之后**重算（`packageJson:scripts` 被改写 + 生成 `ios/` 目录）→ 哈希翻车。**只影响 CNG/prebuild 项目——本仓正是纯 CNG**（`apps/mobile/ios` 在 `.gitignore:4`，`android/` 不存在）。<https://github.com/expo/eas-cli/issues/3954>

**失败模式为什么比崩溃更糟**：fingerprint 对不上 ⇒ update 的 runtimeVersion ≠ build 的 runtimeVersion ⇒ **推出去没有任何设备匹配**。没有报错、没有崩溃、EAS 面板显示发布成功——但线上一个用户都收不到。应急修复通道在最需要它的时候静默失效，这对交易 App 是不可接受的失败模式。

**好消息**：本仓 `node-linker=hoisted` 让我们**避开了整个 pnpm virtual-store 类指纹 bug**（expo/expo#44808 那一支需要 isolated 安装才会触发）。上面两条与 pnpm 无关，是 `pod install`/`prebuild` 的时序问题。

**折中方案（推荐）**：**`appVersion` 当 runtime key + `@expo/fingerprint` 当 CI 闸**。

```jsonc
"runtimeVersion": { "policy": "appVersion" }
```

配一条 CI 探针：比较当前 commit 与上一个 release tag 的 fingerprint，**若 fingerprint 变了而 `expo.version` 没变则 fail**。

```bash
# CI 探针骨架（实现票落地，本票不写）
npx expo-updates fingerprint:generate --platform ios   # 与基线比对
```

这样既拿到了 fingerprint 的「原生面变更不会被漏掉」的安全性，又不把**线上 OTA 的可达性**押在一个有 open issue 的哈希一致性上。`@expo/fingerprint` 算错只会让 CI 多报一次，不会让线上收不到更新。

**升级条件**：#4137 与 #3954 都修复、且本仓实测本地↔云端 fingerprint 连续 3 次一致 → 再切 `{ "policy": "fingerprint" }`。

### 3.4 channel × build profile 映射

三个 profile 各绑同名 channel，channel 默认链接同名 branch（"By default, a channel is linked to a branch of the same name." —— <https://docs.expo.dev/eas-update/how-it-works/>）。对应官方的 **Persistent staging flow**（<https://docs.expo.dev/eas-update/deployment-patterns/>）。

`eas.json` 目标形态（只加 `channel` 三行，其余不动）：

```jsonc
{
  "build": {
    "development": {
      "developmentClient": true,
      "distribution": "internal",
      "environment": "development",
      "channel": "development"
    },
    "preview": {
      "distribution": "internal",
      "environment": "preview",
      "channel": "preview"
    },
    "production": {
      "autoIncrement": true,
      "environment": "production",
      "channel": "production"
    }
  }
}
```

| profile | channel | branch | 谁在跑 | OTA 策略 |
|---|---|---|---|---|
| `development` | `development` | `development` | dev client（本地 metro 为主） | 基本不用；保留是为了 channel 三档对称、以及 dev client 也能拉 preview 测更新 |
| `preview` | `preview` | `preview` | 团队 ad-hoc / TestFlight internal | **所有 OTA 先进这里**，人工验完再晋升 |
| `production` | `production` | `production` | App Store / TestFlight external | 只接受从 `preview` 晋升过来的 update group |

**晋升（不重新 bundle，推的就是验过的那份产物）**：

```bash
eas update:republish --branch preview --destination-branch production -m "promote: <说明>"
```

**首次发布（一定要带 `--environment`）**：

```bash
eas update --channel preview --environment preview -m "fix: ..." --rollout-percentage 10
```

> 🔴 **本仓专属 footgun**：`apps/mobile/AGENTS.md` 已写死「`EXPO_PUBLIC_*` 必须直接写字面量 `process.env.EXPO_PUBLIC_X`」，因为这些值是**打包期静态内联**的。`eas update` 同样在打包期内联——**不带 `--environment` 时 eas-cli 回落到本地 `.env`**（SDK 54 行为；SDK 55 起该 flag 强制）。若在一台没有 `.env.local` 的机器或 CI 上推 update，Privy `APP_ID` / `CLIENT_ID` 会内联成 `undefined`，OTA 一推就是**全量登录挂掉**，而且 binary 侧看不出任何问题。
> 官方原文："only the environment variables from the specified EAS environment will be used during the update process and won't use the .env files present in your project" / "Expo CLI will substitute prefixed variables in your code (for example, `process.env.EXPO_PUBLIC_VARNAME`) with the corresponding plain text and sensitive environment variable values set on EAS servers for the environment specified with the `--environment` flag."（<https://docs.expo.dev/eas/environment-variables/usage/>）
> **规则**：`eas update` 的 `--environment` 必须与目标 channel 对应 build profile 的 `environment` 一一对齐，且**任何情况下不得省略**。另注意 `secret` 可见性的变量在 update 期**不可读**——Privy 那几个本来就必须是 `plain`/`sensitive`（`AGENTS.md` 已有此约束），正好一致。

### 3.5 发布命令与灰度

```bash
# 灰度推（1~100 整数，默认 100）
eas update --channel preview --environment preview -m "..." --rollout-percentage 10
eas update:edit                      # 交互式调整百分比
eas update:revert-update-rollout     # 撤销正在灰度的那条
# 或走 branch 级灰度
eas channel:rollout                  # 一个 channel 同时只允许一条 branch 在 rollout
```

来源：eas-cli v24.1.2 命令表（<https://github.com/expo/eas-cli/blob/main/packages/eas-cli/README.md>）+ <https://docs.expo.dev/eas-update/rollouts/>

**对交易 App 的硬建议**：production channel 的任何 OTA 一律 `--rollout-percentage 10` 起步，观察 SIGLA-607 的崩溃率再拉到 100。理由见 §5 的「回滚延迟」。

### 3.6 pnpm monorepo + `workspace:*` 的产出一致性

本仓事实基线：

- `pnpm-workspace.yaml` 与 `.npmrc` **双处**写死 `node-linker: hoisted`（`.npmrc` 那份的注释明确说：EAS 云构建/`--local` 的干净 install 不认 `pnpm-workspace.yaml` 的 `node-linker`，必须回填 `.npmrc`）。这正是 Expo 官方对 pnpm monorepo 的推荐兜底路径：
  > "If you encounter issues with isolated installations with pnpm, switch to the hoisted installation strategy by changing the `nodeLinker` setting in a pnpm-workspace.yaml file in the root of your repository."
  > —— <https://docs.expo.dev/guides/monorepos/>
  （同页另注：SDK 54 起 Expo 支持 isolated 安装，但本仓已定 hoisted，本票不建议改动。）
- `apps/mobile/metro.config.js` 有大量**自定义 resolver 逻辑**（css-interop / valtio 单副本收敛、Privy 依赖图 exports 覆盖、Lingui `.po` transformer、`.zip`/`.jsbundle` assetExts、worktree blockList）。
- `apps/mobile/metro.config.js` 顶部注释仍写「本仓库 pnpm 默认 isolated/symlink、无 node-linker 覆盖 …… **不**切全仓 hoisted」，与实际的 `node-linker=hoisted` **相矛盾**（同文件后段注释又说「本仓 node-linker=hoisted」）。这是存量注释漂移，**本票不改**，但记在这里——`fingerprint` 策略会把这类环境差异放大成 runtime 分叉，接 OTA 前值得由大佬定是否顺手校正。
- `eas.json` 顶部注释写「packageManager(pnpm@8.15.4)」，实际根 `package.json` 是 `pnpm@10.34.3`。同上，存量注释漂移，本票只记录。
- `dist/` 已在 `apps/mobile/.gitignore:3` —— `eas update` 默认产物目录不会污染仓库。✅

#### 🔴 真正的「build ≠ update」机制（结构性，不是 bug）

这是本题最实质的答案：

- **`eas build` 上传的是 committed state 的 shallow git clone**（eas-cli `src/vcs/clients/git.ts` → `makeShallowCopyAsync`）。
- **`eas update` 跑的 `expo export` 针对的是你的工作目录**。

⇒ **未提交 / 被 gitignore 的文件会进 update，但永远不会进 build。** 这是「update 与 build 内嵌 bundle 不一致」最常见的根因，与 pnpm 无关。

本仓的具体暴露面：`apps/mobile/dist/`、以及 `scripts/build-chart-assets` 产出的 `.zip` / `.jsbundle` 之类的**构建期生成物**——如果它们被 gitignore 而 metro 又直接引用，那么本地 `eas update` 能打进去、EAS Build 却要靠 `postinstall`/构建步骤重新生成。**接入前必须确认这些资产在两条路径下产物一致。**

**唯一的官方护栏 = `cli.requireCommit: true`**：

- `eas update` 调用 `ensureRepoIsCleanAsync(vcsClient, nonInteractive)`（eas-cli `src/commands/update/index.ts`），**该检查只有 `cli.requireCommit: true` 时才生效**（否则是 no-op）。开启后：交互式 → 提示先提交；`--non-interactive` → 直接 `Error: Commit all changes. Aborting...`。支持自 expo/eas-cli#2196。
- **本仓 `eas.json` 已有 `"requireCommit": true`** ✅ —— 这条已经守住了，接 OTA 时**绝不能为了「快点推个 hotfix」把它关掉**。
- 注意 eas-cli 的显式告警：*"You have \"requireCommit: true\" in \"eas.json\" and also \".easignore\". If \".easignore\" does remove files, note that the repository checked out in EAS will not longer be Git-clean."* 本仓当前**没有 `.easignore`**，保持这样。
- 另注：官方文档**从未**声明「update 必须与 build 同一 commit」。唯一的官方保证是 runtime version 层面的兼容（<https://docs.expo.dev/eas-update/runtime-versions/>）。所以 commit 级一致性完全靠 `requireCommit` + 团队纪律，没有平台兜底。

**其余抓手**：

- `eas update --emit-metadata` 产出 `eas-update-metadata.json`，可用于 CI 归档与比对。
- **update bundle 与 build 内嵌 bundle 走同一条 `expo export` 管线**（`eas update` 内部即 `expo export`，`--input-dir` 默认 `dist`，可用 `--skip-bundler` 复用已有产物）。因此本仓现有收尾校验 `pnpm --filter mobile exec expo export --platform ios` 就是 OTA 产出的预检——**这条命令通过 = OTA bundle 能出**。

#### pnpm 侧：本仓处在安全区（有实据）

- `@expo/fingerprint` 的 pnpm virtual-store 类哈希抖动（expo/expo#44808，**OPEN**，2026-04-15，有干净 repro）**需要 isolated 安装才触发**。相关修复 PR expo/expo#49288 **已关闭未合并**、#48704 **仍未合并**；当前 `main` 靠默认 ignore pattern `**/node_modules/**/node_modules/**` 把整个 `.pnpm` store 排除在哈希外，属于**潜伏**状态。**本仓 `node-linker=hoisted` → 完全避开这一支。**
- 已修复的 pnpm isolated 相关问题（供参考，本仓不受影响）：expo/expo#33818（autolinking 路径解析，2024-12-24 合并）、expo/expo#44693（`react-native-xcode.sh` 的 `PROJECT_ROOT`，2026-04-11 合并）。
- expo/expo#40963（**已关闭**，expo 54.0.23 / RN 0.81.5）：**去掉** `node-linker=hoisted` 会让 `expo run:android` 挂掉 —— 反证本仓的 hoisted 选择在 SDK 54 上是 load-bearing 的，**别动**。

#### 明确「不是已知问题」的项

**symlink 的 pnpm workspace 包导致 `eas update` / `expo export` 丢资产 —— 上游 issue tracker 零命中。** 在 `expo/expo` 与 `expo/eas-cli` 检索 export+assets+symlink、assets+monorepo+update、asset upload 三组组合均无结果。唯一沾边的 expo/eas-cli#2150（open since 2023-12-12，`@expo/metro-config` 找不到 `expo-asset`）是 SDK 52 自动 monorepo Metro 配置之前的产物，几乎确定已过时。
⇒ **不要把「symlink 丢资产」当既有风险写进 ADR**，除非本仓自测出 repro。

#### 相邻的 monorepo 坑（本仓需 sanity check）

- **expo/eas-cli#3247（已关闭 2026-01-02）**：pnpm workspace lockfile 检测不到 → EAS 静默回退用 yarn。根因是 `.git` 在 `apps/mobile` 而不在仓库根。**本仓 `.git` 在仓库根，正常。**
- **expo/eas-cli#4259（OPEN，2026-08-24）**：`.easignore` 从 **git root** 读，而不是 `eas.json` 旁边；且一旦存在 `.easignore`，`.gitignore` 会被完全忽略。本仓是多 app monorepo（`apps/web` / `apps/server` / `apps/mobile`），**如果将来为瘦身构建包加 `.easignore`，必须知道它是全仓级、且会同时踩到上面 `requireCommit` 的告警**。
- **expo/expo#49659（closed as not planned，2026-09-02，SDK 54）**：`expo export:embed` 在 pnpm monorepo 下把相对 `--entry-file` 解析到 monorepo 根。仅 Windows + Android release 构建命中；macOS/Linux 的 gradle 传绝对路径，不受影响。
- **官方说 SDK 52 起 Metro 已自动配置 monorepo**："Expo's Metro config has built-in monorepo support… You don't have to manually configure Metro when using monorepos"，并建议**移除**手写的 `watchFolders` / `extraNodeModules` / `disableHierarchicalLookup`。本仓 `metro.config.js` 这三样都手写着（且有大量自定义 resolver）。**本票不动**，但记在这：OTA 让「云端 export」成为常态动作后，本地与云端 Metro 行为差异的暴露面会变大。

**接入前必须实测的两件事**（本票未执行，属实现票内容）：

1. **fingerprint 一致性**：本地 `npx expo-updates fingerprint:generate` 与 EAS Build 云端算出的 fingerprint 是否一致（受 §3.3 的 #4137 / #3954 影响，预期**不一致**）。这一步决定 `fingerprint` 策略何时能启用。
2. **资产完整性**：`expo export` 产物里本仓的特殊资产（`@sigla/charting-library` 的 `.zip`、esbuild 产出的 `.jsbundle`、Lingui `.po` 编译产物、`@expo-google-fonts/*` 字体）是否全部进了 `dist/assets`，且 OTA 后能正常加载。这几类都不是 metro 默认资产、且部分是构建期生成物（见上面的「build ≠ update」机制）——**这是本仓独有风险，上游 issue 无佐证，必须自测**。

### 3.7 与 SIGLA-607（崩溃遥测）的衔接

**必须统一，且只有一种统一法**：

1. **Source map 是两条独立上传路径**：
   - binary 构建：`@sentry/react-native/expo` config plugin 在 EAS Build 期自动上传（"bundles and source maps are automatically uploaded during the native application builds"）。
   - **OTA 更新：必须单独上传**：
     ```bash
     SENTRY_AUTH_TOKEN=<token> npx @sentry/expo-upload-sourcemaps dist
     # @sentry/react-native < 8.9.0 的旧命令：
     # npx --package=@sentry/react-native sentry-expo-upload-sourcemaps dist
     ```
     可与发布串起来：`eas update --channel preview --environment preview && npx @sentry/expo-upload-sourcemaps dist`
     来源：<https://docs.sentry.io/platforms/react-native/sourcemaps/uploading/expo/> · <https://docs.expo.dev/guides/using-sentry/>
2. **release 标识不能靠 Sentry 自动推断**。Sentry 官方明说：
   > "Uploaded source maps have no associated releases. This is expected as updates can apply to multiple releases."

   这正是因为一条 update 会落到多个 binary release 上。**唯一可靠的关联维度是 `updateId`**，必须在客户端手动打 tag：
   ```ts
   import * as Sentry from "@sentry/react-native";
   import * as Updates from "expo-updates";

   const scope = Sentry.getGlobalScope();
   scope.setTag("expo-update-id", Updates.updateId);
   scope.setTag("expo-is-embedded-update", Updates.isEmbeddedLaunch);
   ```
   来源：<https://docs.expo.dev/guides/using-sentry/>
3. **落点建议**（本仓架构）：这两个 tag 是壳级横切、零业务，放 `apps/mobile/src/platform/`（与 `platform/auth`、`platform/i18n` 同级新开 `platform/telemetry/`），由 root `_layout` 初始化。**不进 `contexts/*`**——遥测不是领域不变量（根 CLAUDE.md 落点判据）。
4. **两票的联合验收标准**：Sentry 里任何一条崩溃都能同时读出 ①binary 版本（release/dist）②`expo-update-id` ③`expo-is-embedded-update`。只有这三者齐全，才能回答「这个崩溃是 OTA 引入的还是包里就有的」——这是 OTA 敢不敢用的前提。
5. **顺序建议**：**SIGLA-607 先落地，SIGLA-608 后落地**。没有遥测的 OTA 是盲推：推完不知道崩没崩、灰度百分比没有任何判据、回滚时机全靠用户投诉。

---

## 4. 回滚路径

`expo-updates` 的更新生效模型是**异步**的（<https://docs.expo.dev/eas-update/how-it-works/>）：

> "the library will check for an update when it is opened. If an update newer than the currently running update is found, it will download and run the newer update."
> "if the library is not able to fetch the manifest and assets within `fallbackToCacheTimeout`, it will continue to download the new update in the background and will run it upon the next launch."

`fallbackToCacheTimeout: 0`（默认，也是本文推荐值）⇒ **本次启动下载、下次启动生效**。

### 4.1 官方机制（eas-cli v24.1.2 实测命令表）

| 场景 | 命令 | 说明 |
|---|---|---|
| 交互式回滚（推荐首选） | `eas update:rollback [GROUPID]` | "roll back to an embedded update or an existing update"。GROUPID "Must be the latest update for its branch and runtime version. The update group published before it is republished; if there is none, a roll back to the embedded update is published." |
| 回到上一条 update | `eas update:republish --branch production --group <id> -m "revert"` | 重新发布一条历史 update group，不重新 bundle |
| 回到 binary 内嵌 bundle（终极兜底） | `eas update:roll-back-to-embedded --channel production --message "..."` | 下发一条「回到包内 bundle」的指令；依赖 `useEmbeddedUpdate: true` |
| 撤销灰度中的 update | `eas update:revert-update-rollout --branch production` | 只对处于 rollout 的那条有效 |
| **止血开关**（先停血再决定怎么修） | `eas channel:pause production` / `eas channel:resume production` | "pause a channel to stop it from sending updates"。**尚未拉到坏包的用户立刻不再受影响** |
| 防误推 | `eas channel:protect production` | "protect a channel so only account admins can publish to it" |

来源：<https://github.com/expo/eas-cli/blob/main/packages/eas-cli/README.md> · <https://docs.expo.dev/eas-update/rollbacks/> · <https://docs.expo.dev/eas-update/rollouts/>

### 4.2 回滚的真实 MTTR（必须让大佬知道）

推错 → 回滚**不是瞬时的**，物理下限是：

```
用户已下载坏包 → 本次启动跑坏包 → 后台拉到回滚指令 → 【下一次冷启动】才恢复
```

也就是说：**已经下到坏包的用户，最少还要经历一次坏包会话**。对交易 App，「一次坏包会话」可能就是一次看错仓位、下错单。

**所以**：
- production 的 OTA **必须灰度**（`--rollout-percentage 10` 起），把「必然发生的一次坏包会话」的人数压到最小。
- 事故处置顺序固定为：`channel:pause` 止血 → 评估 → `update:rollback` / `roll-back-to-embedded` → `channel:resume`。
- OTA **不是** kill switch。真正的紧急停机（比如 HL 侧出事要拦所有下单）必须由 **`apps/server` 的远程配置**承担，不能指望 OTA。这是两种机制，别混用。

### 4.3 一条不可回滚的红线

官方注意事项："Once you publish a new update after completing a rollback, all clients will receive the new update."（<https://docs.expo.dev/eas-update/rollbacks/>）—— 回滚状态会被之后的任何一次 `eas update` 覆盖。CI 若有自动推 update 的任务，**必须**在回滚期间可被人工叫停（`channel:pause` 正好覆盖这一点）。

---

## 5. 风险与未知

| # | 风险 | 等级 | 说明 / 缓解 |
|---|---|---|---|
| R1 | **`--environment` 漏带导致 `EXPO_PUBLIC_*` 内联成 `undefined`** | 🔴 高 | 本仓 Privy 认证完全依赖这些变量，一推就是全量登录挂掉且 binary 侧无征兆。缓解：封装发布脚本，禁止裸跑 `eas update`；升 SDK 55 后该 flag 强制。 |
| R2 | **`fingerprint` 策略下本地 ≠ EAS 云端 → OTA 静默零送达** | 🔴 高（若选 fingerprint） | expo/eas-cli#4137（OPEN，`pod install` 之后才算指纹，点名的 6 个库本仓全有）+ expo/eas-cli#3954（OPEN，CNG/prebuild 场景，本仓正是）。**缓解 = 不选 fingerprint**，改用 `appVersion` + fingerprint 当 CI 闸（§3.3）。 |
| R3 | **`eas update` 导出工作目录、`eas build` 传 committed shallow clone → 未提交/gitignore 的文件只进 update 不进 build** | 🟠 中 | 结构性差异，非 bug。缓解：`cli.requireCommit: true` **已开，不得关闭**；不要加 `.easignore`（会连带禁用 `.gitignore`，且与 requireCommit 互相干扰，expo/eas-cli#4259 OPEN）。 |
| R4 | **回滚有一次坏包会话的物理延迟** | 🟠 中 | 见 §4.2。缓解：强制灰度 + `channel:pause` 作为一线止血。 |
| R5 | **OTA 被当成绕审核发功能的通道** | 🟠 中（合规） | 命中 ADPLA 3.3.1(B)(a)/(C) 与 ASRG 2.5.2，后果是下架而非驳回。缓解：写进 ADR 的硬规则——OTA 只准修复，不准上新产品面；每次 OTA 的 `-m` message 要能自证属于「修复」。 |
| R6 | **本仓特殊资产（`.zip` 图表库 / `.jsbundle` datafeed / Lingui `.po` / 自定义字体）在 OTA bundle 里缺失或与 binary 内嵌版本不一致** | 🟠 中 | metro 默认不认这几类，靠 `metro.config.js` 手工加 `assetExts`；且 `.zip`/`.jsbundle` 是**构建期生成物**，正好踩 R3 那条结构性差异。**上游 issue 无此类 repro**（symlink 丢资产在 expo/expo + expo/eas-cli 检索零命中），属本仓独有风险。缓解：接入后真机 OTA 回归，专项验 K 线页与 i18n 切换。 |
| R7 | **`metro.config.js` 的 resolver 魔改（css-interop / valtio 单副本收敛）在云端 export 与本地 export 行为不一致** | 🟠 中 | 这些收敛逻辑依赖 `require.resolve` 的物理路径，对 `node_modules` 布局敏感。`node-linker=hoisted` 已在 `.npmrc` 兜住（且 expo/expo#40963 反证 SDK 54 上 hoisted 是 load-bearing 的，别动），但 OTA 把「云端 export」变成常态动作，暴露面比现在大。另注：官方称 SDK 52 起 Metro 自动配置 monorepo、建议移除手写 `watchFolders`/`extraNodeModules`，本仓仍手写着。缓解：CI 加一条「云端 export 产物 vs 本地 export 产物」diff 探针。 |
| R8 | **EAS Update 的 MAU / 带宽配额** | 🟡 低 | Free 1,000 MAU / 100 GiB；Starter 3,000 MAU / 100 GiB；Production 50,000 MAU / 1 TiB，超出按量计费。**code signing 与 rollouts 只在 Production / Enterprise 档**。<https://expo.dev/pricing> |
| R9 | **未做 code signing** | 🟡 低 | 端到端代码签名可防「EAS 自身/CDN/ISP 篡改更新」，但需 Production 档。对托管私钥签名的交易 App 值得后续单独评估。<https://docs.expo.dev/eas-update/code-signing/> |
| R10 | **`eas-cli` 版本** | 🟡 低 | 本仓 devDep 锁 `eas-cli@^20.5.0`，`eas.json` 写 `"version": ">= 12.0.0"`。已验证 20.5.0 的 `eas update` **已含** `--environment` 与 `--rollout-percentage`。但 `channel:protect` / `update:embedded:*` 等较新命令需 24.x，建议接 OTA 时同步升 eas-cli 并把 `cli.version` 提到实际下限。 |
| R11 | **Android 上架状态未知** | 🟡 低 | 父票 SIGLA-606 已记「Android 上架状态、线上真实用户规模未知」。Play 侧合规结论不受影响（政策文本已引），但 channel 是双端共享的——若 Android 尚未上架，首批 OTA 应先 `-p ios` 单端推。 |

**未知（本票没能确定，留给实现票实测）**：

- 本仓 `fingerprint` 的实际稳定性（本地 vs EAS 云端）——未实测；按 #4137 / #3954 的描述**预期不一致**，但需本仓数据确认。
- OTA bundle 的实际体积与首次下载耗时（弱网下对交易页可用性的影响）——未实测。
- `expo-updates` 装上之后对现有 `expo-dev-client` 开发流（`pnpm ios` / `scripts/ios-sim.sh`）有无干扰——未实测。
- App Store 审核方对「交易类 App 使用 OTA」是否有额外的个案态度——无公开条款，只能按通用条款执行。

---

## 6. 关键事实与引证（逐条带 URL）

**合规**

1. ASRG 2.5.2 全文（Last Updated: June 8, 2026）：见 §2.1 — <https://developer.apple.com/app-store/review/guidelines/>
2. ADPLA §3.3.1(B) Executable Code 全文（last updated August 18, 2026）：见 §2.2 — <https://developer.apple.com/support/terms/apple-developer-program-license-agreement/>
3. ADPLA §3.3.1(C) Additional Features or Functionality：禁止通过 App Store/Custom App Distribution/TestFlight 之外的渠道 "provide, unlock or enable additional features or functionality" — 同上 URL
4. Google Play「Device and Network Abuse」Full Policy：interpreted code 豁免原文 — <https://support.google.com/googleplay/android-developer/answer/16559646?hl=en>
5. Google Play「Deceptive Behavior」：store listing 必须与实际功能一致 — <https://support.google.com/googleplay/android-developer/answer/17190352?hl=en>
6. Expo 对合规的表述与转引 — <https://docs.expo.dev/eas-update/faq/>

**能力边界**

7. EAS Update 能改 JS/样式/图片，不能改原生码/权限/SDK 版本 — <https://docs.expo.dev/eas-update/introduction/> · <https://docs.expo.dev/eas-update/faq/>
8. runtime version 定义与匹配规则："Runtime versions are a property that guarantees compatibility between a build's native code and an update." — <https://docs.expo.dev/eas-update/runtime-versions/>
9. 四种 policy（`sdkVersion` / `nativeVersion` / `appVersion` / `fingerprint`）与 `appVersion` 的手工 bump 要求 — <https://docs.expo.dev/versions/latest/sdk/updates/>
10. `autoIncrement` 与 `nativeVersion` policy 官方不兼容，建议改用 `appVersion` — <https://docs.expo.dev/build-reference/app-versions/>
11. `appVersionSource: remote` 只托管 `buildNumber` / `versionCode` — 同上
12. `updates` app config 字段与默认值（`enabled` 默认 true、`checkAutomatically` 默认 `ON_LOAD`、`fallbackToCacheTimeout` 默认 0、`useEmbeddedUpdate` 默认 true） — <https://docs.expo.dev/versions/latest/config/app/>
13. channel↔branch 默认同名链接；platform 与 runtimeVersion 必须精确匹配 — <https://docs.expo.dev/eas-update/how-it-works/>
14. Persistent staging flow 等四种 deployment pattern — <https://docs.expo.dev/eas-update/deployment-patterns/>
15. `eas update:configure` 写入 app.json 的 `runtimeVersion`/`updates.url`/`extra.eas.projectId`，eas.json 按 profile 加 `channel` — <https://docs.expo.dev/eas-update/getting-started/>
16. New Architecture：所有 `expo-*` 包自 SDK 53 起支持（含 bridgeless）；SDK 53/54 默认开启 — <https://docs.expo.dev/guides/new-architecture/>
17. `expo-updates` SDK 54 对应版本 `29.0.20`（npm dist-tag `sdk-54`） — `npm view expo-updates dist-tags`

**发布 / 灰度 / 回滚**

18. `eas update` 全部 flag（`--channel` / `--branch` / `--environment` / `--rollout-percentage` / `--emit-metadata` / `--skip-bundler` / `--input-dir` 默认 `dist`） — <https://github.com/expo/eas-cli/blob/main/packages/eas-cli/README.md>（v24.1.2）
19. `eas update:rollback` / `update:republish` / `update:roll-back-to-embedded` / `update:revert-update-rollout` / `channel:pause` / `channel:protect` 的精确语义 — 同上
20. 回滚后再发新 update 会覆盖回滚状态 — <https://docs.expo.dev/eas-update/rollbacks/>
21. 灰度：`--rollout-percentage` / `eas update:edit` / `eas channel:rollout`（一个 channel 同时只允许一条 branch 在 rollout） — <https://docs.expo.dev/eas-update/rollouts/>
22. eas-cli 20.5.0 已含 `eas update --environment` / `--rollout-percentage` — 实测 `https://unpkg.com/eas-cli@20.5.0/README.md`

**环境变量 / monorepo**

23. `eas update --environment` 的语义、`EXPO_PUBLIC_*` 打包期内联、SDK 55 起强制、secret 变量不可用 — <https://docs.expo.dev/eas/environment-variables/usage/>
24. pnpm monorepo：`nodeLinker: hoisted` 兜底建议；Expo Metro config 内置 monorepo 支持；SDK 54 起支持 isolated 安装 — <https://docs.expo.dev/guides/monorepos/>
25. EAS Build monorepo：所有 EAS 命令从 app 目录跑，`eas.json` 放 app 根 — <https://docs.expo.dev/build-reference/build-with-monorepos/>
26. `cli.requireCommit` 对 `eas update` 生效（`ensureRepoIsCleanAsync`，非 `requireCommit` 时为 no-op） — <https://github.com/expo/eas-cli/pull/2196> · <https://docs.expo.dev/eas/json/>
27. **fingerprint 本地 vs EAS 云端不一致（决定性证据）**：
    - expo/eas-cli#4137 — **OPEN**，2026-08-02，EAS worker 在 `pod install` 后才算指纹 → `rncoreAutolinkingIos` 的 reanimated/screens/svg/safe-area-context/async-storage/worklets 永远对不上（iOS only） — <https://github.com/expo/eas-cli/issues/4137>
    - expo/eas-cli#3954 — **OPEN**，2026-07-04，CNG/prebuild 场景 worker 在 `expo prebuild` 后重算 → 哈希翻车 — <https://github.com/expo/eas-cli/issues/3954>
    - expo/expo#34005 — closed 2025-02-13，`pod install` 的 `prepare_command` 改 `expo-sqlite/ios` 目录哈希，workaround = `.fingerprintignore` — <https://github.com/expo/expo/issues/34005>
    - expo/eas-cli#2448 — OPEN since 2024-07-04，"always generating different fingerprints"（yarn） — <https://github.com/expo/eas-cli/issues/2448>
    - expo/eas-cli#2615 — closed 2024-11-25，EAS 声称用本地指纹实际嵌 EAS 指纹 — <https://github.com/expo/eas-cli/issues/2615>
27b. **pnpm virtual-store 指纹抖动（本仓 hoisted，不受影响）**：expo/expo#44808 **OPEN**（2026-04-15，有 repro）；修复 PR #49288 **已关闭未合并**、#48704 **未合并** — <https://github.com/expo/expo/issues/44808> · <https://github.com/expo/expo/pull/49288> · <https://github.com/expo/expo/pull/48704>
27c. **`node-linker=hoisted` 在 SDK 54 上是 load-bearing 的**：expo/expo#40963（closed，去掉 hoisted 会让 `expo run:android` 挂） — <https://github.com/expo/expo/issues/40963>
27d. **`eas build` 传 committed state 的 shallow git clone，`eas update` 导出工作目录** — eas-cli `src/vcs/clients/git.ts` `makeShallowCopyAsync` / `src/commands/update/index.ts` — <https://github.com/expo/eas-cli>
27e. **`.easignore` 从 git root 读且会完全禁用 `.gitignore`**：expo/eas-cli#4259 — **OPEN**，2026-08-24 — <https://github.com/expo/eas-cli/issues/4259>
27f. **pnpm lockfile 检测依赖 `.git` 在仓库根**（否则 EAS 静默回退 yarn）：expo/eas-cli#3247 — closed 2026-01-02 — <https://github.com/expo/eas-cli/issues/3247>
27g. **「symlink 导致 update 丢资产」= 非已知问题**：`expo/expo` 与 `expo/eas-cli` 三组检索零命中；唯一沾边的 expo/eas-cli#2150（open since 2023-12-12）属 SDK 52 前产物、已过时 — <https://github.com/expo/eas-cli/issues/2150>

**遥测衔接**

28. Sentry 上传 OTA source map 的命令与「source map 不关联 release」 — <https://docs.sentry.io/platforms/react-native/sourcemaps/uploading/expo/>
29. `expo-update-id` / `expo-is-embedded-update` tag 写法与 `SENTRY_AUTH_TOKEN` 的 EAS 可见性要求 — <https://docs.expo.dev/guides/using-sentry/>

**背景**

30. Microsoft App Center（含 CodePush）已于 2025-03-31 退役，`react-native-code-push` 仓库 2025-05-20 归档 → RN 生态的托管 OTA 实际只剩 EAS Update 与自建 code-push-server — <https://learn.microsoft.com/en-us/appcenter/distribution/codepush/> · <https://github.com/microsoft/react-native-code-push>
31. EAS Update 配额与 code signing 的档位限制 — <https://expo.dev/pricing>

---

## 7. 建议

### 7.1 裁决建议

**接入 EAS Update，但定位为「JS 缺陷的快速修复通道」，不是「发版通道」。** 写进 ADR 的硬规则应该是三条：

1. **合规红线**：OTA 只准下发「修复」——崩溃、计算错误、文案、样式、资产。**禁止**用 OTA 上线审核版本里不存在的产品面，**禁止**用 OTA 解锁审核时隐藏的功能（ADPLA 3.3.1(B)(a) / (C)、ASRG 2.5.2）。
2. **发布纪律**：`eas update` 必须带 `--environment`；`cli.requireCommit` 保持 `true`（永不为赶 hotfix 关闭）；production 一律灰度起步；先 `preview` 验证再 `update:republish` 晋升，**不在 production 上重新 bundle**。
3. **OTA ≠ kill switch**：紧急停机能力由 `apps/server` 的远程配置承担，不寄望 OTA（回滚有一次坏包会话的物理延迟）。

### 7.2 配置定案

| 项 | 取值 |
|---|---|
| 依赖 | `expo-updates@~29.0.20`（SDK 54 对应版本），无 config plugin |
| `runtimeVersion` | **`{ "policy": "appVersion" }`** + `@expo/fingerprint` 当 CI 闸（fingerprint 变了而 `expo.version` 没变则 fail）。**不要**直接上 `{ "policy": "fingerprint" }`——expo/eas-cli#4137 与 #3954 仍 open 且正好命中本仓形态，失败模式是 OTA 静默零送达 |
| `updates.fallbackToCacheTimeout` | `0`（默认，不调大） |
| `updates.checkAutomatically` | `ON_LOAD`（默认） |
| `useEmbeddedUpdate` | `true`（默认，保 `roll-back-to-embedded` 这条路） |
| channel | `development` / `preview` / `production`，与三个 build profile 同名，branch 同名 |
| `appVersionSource` / `autoIncrement` | **不动**，与 `fingerprint`/`appVersion` 无冲突 |
| `cli.requireCommit` | **保持 true**，它是 `eas update`（导出工作目录）与 `eas build`（committed shallow clone）之间唯一的一致性护栏。**任何情况下不得为赶 hotfix 关掉** |
| `.easignore` | **不要加**（expo/eas-cli#4259：从 git root 读且会完全禁用 `.gitignore`；并与 `requireCommit` 互相干扰） |
| `node-linker` | **保持 `hoisted`**（`.npmrc` + `pnpm-workspace.yaml` 双处），expo/expo#40963 反证它在 SDK 54 上 load-bearing |

### 7.3 实现票切分建议（本票不切，供大佬定）

1. **前置**：SIGLA-607（崩溃遥测）先落地 —— 没有遥测就没有灰度判据。
2. **票 1（spike，半天）**：① `expo export` 产物是否含全部特殊资产（`.zip` / `.jsbundle` / `.po` / 字体），且 update 侧与 build 内嵌侧一致（R3/R6）；② fingerprint 一致性基线实测（本地 vs EAS 云端），**只为记录数字、不阻塞接入**——接入按 `appVersion` 走，fingerprint 何时能启用由 #4137/#3954 的修复进度决定。
3. **票 2（接入）**：装 `expo-updates` + 配 app.json / eas.json 三 channel + 出三档 build + 真机验一次「推 → 收 → 回滚」完整闭环。
4. **票 3（工程化）**：封装发布脚本（强制 `--environment`、强制灰度、串 Sentry source map 上传），并把 `channel:protect production` 打开。
5. **票 4（ADR）**：把 §7.1 三条硬规则与 §7.2 配置定案写成 ADR，挂进 `apps/mobile/AGENTS.md` 的任务路由表。

### 7.4 顺带发现（不在本票范围，报告给大佬定）

- `apps/mobile/metro.config.js` 顶部注释与实际 `node-linker=hoisted` 配置**相矛盾**（注释说「不切全仓 hoisted」，同文件后段又说「本仓 node-linker=hoisted」）。
- `apps/mobile/eas.json` 注释写 `packageManager(pnpm@8.15.4)`，实际根 `package.json` 是 `pnpm@10.34.3`。
- `apps/mobile/metro.config.js` 手写着 `watchFolders` / `nodeModulesPaths` / `extraNodeModules`，而 Expo 官方称 SDK 52 起 Metro 已内置 monorepo 支持、建议移除这几项（<https://docs.expo.dev/guides/monorepos/>）。**不建议现在动**——本仓的 React/RN 单例 pin 有实战来由（双实例 hook 崩溃），移除要配回归验证，属独立一票。

三处都是存量漂移，本票**未改**。接 OTA 后「云端 export」成为常态动作，这类环境描述的准确性会变重要，建议择机校正。
