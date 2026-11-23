---
status: accepted
date: 2026-11-14
supersedes: []
amends:
  - 0210-desktop-shell-v1-electron-web-build-target
superseded_by: []
amended_by:
  - 0342-brand-mark-twin-candles-black-and-white
codified_in: []
---

# 0303. mobile 按 HL 网络出两个 App：testnet / mainnet 各有 bundle id、scheme、Universal Links，与桌面同一身份约定

Date: 2026-11-14

## Status

Accepted（大佬授权按最佳实践代拍：「结合产品形态和技术栈，借鉴竞品，不考虑历史负担，不怕改动大」）。

**补充** [ADR-0209](./0209-mobile-release-config-from-commit-and-profile-only.md)：「正式包配置只由 commit + profile 决定」不变，App 身份（bundle id / 显示名 / 图标 / scheme / 关联域名）也纳入这条规则，并且同样由 `EXPO_PUBLIC_HL_NETWORK` 推出。

**修订** [ADR-0210](./0210-desktop-shell-v1-electron-web-build-target.md) §6 中「与 mobile 的 `siglaio://` 分开」一句：mobile 从未用过 `siglaio`（`app.json` 的 scheme 一直是 `sigla`）。本 ADR 起 mobile 与桌面共用同一张「网络 → scheme」表，两端不同机共存，靠 §5 关掉 iOS App 上 Mac 来避免同机抢链接。

## Context

mobile 只有一个 bundle id `pro.sigla.mobile`。testnet 包（`production-testnet` profile）和 mainnet 包（`production`）上传到同一条 ASC 记录、同一条 build 号序列，测试者只能靠 TestFlight「What to Test」里手填的 `HL <network>` 分辨网络。iOS 上一个 bundle id 在一台设备上只能装一份，装 testnet 包就顶掉 mainnet 包，反过来也一样。签名活路径（approveAgent / 下单 / 入金）要求 testnet 与 mainnet 都在真机上验（CLAUDE.md 现状约束），来回覆盖既拖慢 QA，也容易在以为是 testnet 的 mainnet 包里动真钱。

共用身份还牵连了更多东西：

- **Universal Links**：`app.json` 同时关联 `sigla.pro` 和 `testnet.sigla.pro`，而 `apps/web/public/.well-known/apple-app-site-association` 是两个域名共用的一份静态文件。testnet 域名的链接会拉起 mainnet 包，反过来也一样。
- **scheme**：两个网络都是 `sigla://`。`contexts/bot` 的 `MOBILE_CONNECT_RETURN_URL` 写死 `sigla://connections/done`，桌面那边（`apps/bot/src/routes/connect.ts`）却已经按网络分 `sigla` / `sigla-testnet`。
- **iCloud 备份容器**：金库插件按 `iCloud.<bundle id>` 推容器，两个网络共用一个容器。
- **Android**：`package` 同样共用；`intentFilters` 的 `autoVerify` 对两个域名都开着，但两个域名都没有 `/.well-known/assetlinks.json`，验证从未通过。

竞品与先例：

- [Uniswap Wallet](https://github.com/Uniswap/interface/blob/main/apps/mobile/ios/Uniswap.xcodeproj/project.pbxproj)：`com.uniswap.mobile` / `.beta` / `.dev` 三个 bundle id，图标按后缀分（`AppIcon$(BUNDLE_ID_SUFFIX)`），可以同时安装。但 scheme（`uniswap`）、applinks、iCloud 容器（`iCloud.Uniswap`）三个变体共用。
- [MetaMask](https://github.com/MetaMask/metamask-mobile/blob/main/ios/MetaMask/MetaMask-Flask-Info.plist)：主 App 之外另有 Flask，bundle id 和 ASC 记录都独立，显示名「MetaMask Flask」。scheme（`metamask` / `ethereum` / `dapp`）与主包共用。
- [Expo App Variants](https://docs.expo.dev/tutorial/eas/multiple-app-variants/)：动态 `app.config` 按 profile env 生成 bundle id 和显示名，所有变体共用一个 EAS project。
- 本仓桌面（ADR-0210 §1、`apps/desktop/appIdentity.mjs`）：`pro.sigla.desktop` / `.testnet`，显示名「Sigla」/「Sigla Testnet」，scheme `sigla` / `sigla-testnet`，更新渠道按网络分开。

结论：bundle id 按变体拆开是业界共识。竞品在 scheme、applinks、iCloud 上共用，意味着变体同时安装时，深链和备份会被另一个变体接走。这一层 Sigla 不学，因为两个变体是两个不同的 HL 网络，串了就等于在错误的网络上签名。

## Decision

### 1. 一个 HL 网络对应一个 App，变体就是网络

| | mainnet | testnet |
|---|---|---|
| iOS bundle id / Android package | `pro.sigla.mobile` | `pro.sigla.mobile.testnet` |
| ASC 记录 | 现有 6785927648 | 新建 |
| 显示名 | Sigla | Sigla Testnet |
| 图标 | 主图标 | 主图标 + TESTNET 角标 |
| URL scheme | `sigla` | `sigla-testnet` |
| 关联域名（iOS `applinks:` / Android App Links） | `sigla.pro` | `testnet.sigla.pro` |
| iCloud 备份容器 | `iCloud.pro.sigla.mobile` | `iCloud.pro.sigla.mobile.testnet` |
| EAS build profile | `production` | `production-testnet`、`preview`、`development`、`development-simulator` |

- 只有两个变体，不为 dev-client 单开第三个。dev-client 主要跑在模拟器上，不与真机冲突；用 `pnpm ios:device` 装真机 Debug 包会顶掉 testnet 的 TestFlight 包，这个代价接受。
- mainnet 保留 `pro.sigla.mobile` 和现有 ASC 记录：bundle id 不影响用户，换名只会让测试者、推送凭据、下载链接全部重来。

### 2. 唯一输入是 `EXPO_PUBLIC_HL_NETWORK`，身份由一张表推出

- `apps/mobile/app.json` 改为 `app.config.ts`，由 `mobileAppIdentity(network)` 一次性给出 §1 表中的全部字段，形状对齐 `apps/desktop/appIdentity.mjs`。
- 不另设 `APP_VARIANT`：变体就是网络，第二个变量只会带来「两个值不一致」这种多余的状态。
- 读不到合法网络值时 `app.config.ts` 直接抛错（与 bootstrap 同一口径），不静默回落到某个网络。
- 金库插件已经按 bundle id 推 iCloud 容器、按网络写 `SiglaUserAuthEnvironment`，不用改。

### 3. 深链 scheme 一张表，三端共用

- 「网络 → scheme」只有一份定义：mainnet `sigla`，testnet `sigla-testnet`。桌面与 mobile 都按它注册，bot 生成回跳链接（mobile 的 `connections/done`、桌面的授权交接）也按 bot 部署的网络取，不再写死 `sigla://`。
- 同一张表意味着同一网络的桌面 App 和 mobile App 声明同一个 scheme。两者不在同一台设备上，§5 再把唯一可能的同机情形（iOS App 跑在 Apple Silicon Mac 上）关掉。

### 4. Universal Links / App Links 按部署环境生成，每个域名只认一个 App

- `sigla.pro` 的 AASA 只列 `724DYNL74A.pro.sigla.mobile`；`testnet.sigla.pro` 只列 `724DYNL74A.pro.sigla.mobile.testnet`。
- `/.well-known/assetlinks.json` 一并补上，按环境列对应 package 与签名证书指纹。
- 两份文件都由 web 的 `cf-postbuild` 按部署网络生成，不再放共用的静态文件。
- web 的下载页（`PairDownloadPage`）按部署网络出链接：mainnet 指向 App Store / Google Play，testnet 指向 TestFlight 公开链接 / Play 内部测试。

### 5. 商店与后台

- **ASC**：新建「Sigla Testnet」记录，永不提审，只走 TestFlight：内部组给团队，外部公开组给 testnet 下载页（首次过一次 Beta App Review）。如果商店名被占，ASC 记录名可以改，主屏显示名仍是 Sigla Testnet。
- **两个 App 都关掉「iPhone 和 iPad App 在 Apple Silicon Mac 上可用」**：否则 mobile 装到 Mac 上会和桌面 App 抢同一个 scheme。
- **App ID**：testnet 的 App ID 开 Push、Associated Domains、iCloud（容器见 §1）。EAS 非交互构建不会同步 capability，要用 ASC API 开。
- **Google Play**：新建 `pro.sigla.mobile.testnet`，只发内部测试轨道，永不上 production。
- **mainnet ASC 记录里已有的 testnet 构建**全部设为过期，测试者改装 Sigla Testnet。

### 6. EAS、版本与推送

- 一个 EAS project（现有 `projectId`）承载两个 App。OTA channel 已经按 profile 分开，`runtimeVersion` 继续用 appVersion 策略。
- 营销版本号两个 App 共用，同一 commit 对应同一版本号；build 号由 EAS remote 按 bundle id 各自自增。
- `eas.json` 的 submit 段按 profile 拆开：`production` 用 mainnet 的 `ascAppId`，`production-testnet` 用 testnet 的 `ascAppId`。
- 推送仍走 Expo Push。Expo 按 bundle id 选 APNs 凭据，给新 bundle id 上传同一个 `.p8` key 即可。testnet App 的 token 只会注册到 testnet 后端，server 不用改。Android FCM 接入时，Firebase 注册两个 Android App，按 profile 选用 google-services 文件。

## Rejected Alternatives

- **单个包，在 App 内切换网络**（MetaMask 主包的形态）：推翻了 SIGLA-712 / ADR-0209「网络在出包时钉死，读不到就启动即崩」的安全边界；金库的 `SiglaUserAuthEnvironment` 也要变成运行期可改，破坏「值写进包，JS 改不了」的约束。
- **三个变体（另加 dev）**（Uniswap 的形态）：多一个 App ID、一套签名和 capability、一套图标和 scheme，只换来真机 Debug 包不顶掉 testnet 的 TestFlight 包这一个边角场景。
- **只拆 bundle id，scheme / applinks / iCloud 共用**（Uniswap、MetaMask 的形态）：两个 App 同时装时，iOS 选哪个 App 接 scheme 是不确定的，applinks 也一样。对 Sigla 来说，这等于 testnet 的授权回跳可能落进 mainnet App。
- **mainnet 换成更干净的 bundle id**：bundle id 不面向用户；换名要新建 ASC 记录，测试者、推送凭据、商店链接全部重来，没有收益。
- **两个 EAS project**：channel 本来就已隔离，拆 project 只会让凭据、env、update 后台多出一份要同步的东西；Expo 官方推荐一个 project 承载多变体。
- **单独的 `APP_VARIANT` 环境变量**（Expo 教程的写法）：两个变体与网络一一对应，第二个变量只会制造不一致状态。

## Consequences

- 两个 App 可以同时装在一台手机上，主屏名和图标一眼可辨，TestFlight 测试组、build 号、崩溃统计、推送都各自独立。`ship-testflight` 不再需要手填「What to Test」来区分网络。
- 金库、iCloud 备份、SecureStore、Keychain 按 bundle id 天然隔离：testnet App 读不到 mainnet App 的本地钱包和云备份。
- **迁移面**：
  - mobile：`app.config.ts`、身份表、testnet 图标、`eas.json` submit。
  - web：`cf-postbuild` 生成 AASA 与 assetlinks，下载页按环境出链接。
  - bot：回跳 scheme 改为按网络取。
  - 写死 `pro.sigla.mobile` 或 `sigla://` 的工具和文档统一改为 testnet 值（dev 包即 testnet 变体）：Maestro 用例、`tooling/test-evidence`、`tooling/mobile-performance`，以及 `verify-mobile` / `verify-android` / `build-apk` / `ship-testflight` skill。
  - 本地 `ios/` `android/` 是 CNG 产物，切换后要 `prebuild --clean`。
- 已装的 mainnet 记录里的 testnet 构建不会自动迁移，现有 testnet 测试者的本地钱包要在 Sigla Testnet 里重新导入或恢复。testnet 无真钱，接受。
- 以后接 Apple 内购时，商品要在两条 ASC 记录上各配一份。
- 签名活路径（approveAgent / approveBuilderFee / 下单 / 入金）和推送、Universal Links、iCloud 备份，都要在两个 App 上各自真机 QA 跑通，才能上生产。

## 落地补记（SIGLA-2411）

- **`app.json` 没有整个换掉**：它保留为两网共用的静态底座（版本号 / 插件 / OTA / EAS project），`app.config.ts` 只叠加 `mobileAppIdentity(network)`（`apps/mobile/appIdentity.ts`）推出的身份字段。OTA 指纹闸（`scripts/otaFingerprintGate.mjs`）与 `tooling/` 下几处工具读的是 `app.json` 的 `version` / `experiments`，不用跟着改。
- **`expo.name` 不随网络变**：Expo 用它生成 CNG 原生工程名（`SiglaMobile`），`ios-sim.sh` / `ios-device.sh` / `tooling/mobile-performance` 按这个名字找产物。主屏显示名由 `plugins/withAppDisplayName.js` 覆盖 iOS `CFBundleDisplayName` / `CFBundleName`（系统授权框「"…" Wants to Use … to Sign In」读后者）与 Android `app_name`。
- **「网络 → scheme」表**住 `packages/shared-kernel/src/network/appDeepLinkScheme.ts`，经无运行时依赖的子路径 `@sigla/shared-kernel/app-scheme` 给 node 直接执行的 `apps/desktop/appIdentity.mjs`、`apps/mobile/appIdentity.ts` 用；bot 的回跳地址由 `contexts/bot` domain 的 `appConnectReturnUrl(network, code)` 拼。
- **TESTNET 角标图标**没有设计稿，由 `apps/mobile/scripts/gen-icons.mjs` 在主图标上叠暖橙 TESTNET 角标生成（`icon-testnet.png` / `adaptive-icon-testnet.png`）。
- **发版顺序**：bot 先部署，mobile 新包后发。bot 发版后，`pro.sigla.mobile` 记录下的旧 testnet 构建（scheme `sigla`）发起的授权回跳到 `sigla-testnet://`，截不住；这些构建按 §5 本就要过期，接受。
