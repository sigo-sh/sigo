---
name: run-mobile
description: 在 iOS 模拟器把原生 App（apps/mobile）跑起来供人手动测试/交互——一条 `pnpm ios` 自愈 metro + boot 模拟器 + 装 + 深链启动。当用户要「用模拟器打开 mobile / 跑一下 App / 起模拟器手动测 / 打开原生 App」时用；要在 iPhone 真机上跑 Debug dev-client 连 metro 调试走 `pnpm ios:device`（见「真机调试」节）。区别于 `verify-mobile`（agent 用 agent-device 自动驱动验证）、`build-apk`（出 Android 包）、`sideload-ios`（装现成 .ipa 到真机，不连 metro）。
---

把 `apps/mobile` 原生 App 在 iOS 模拟器跑起来，交给人手动戳。**主流程就一条命令**——引擎在 `apps/mobile/scripts/ios-sim.sh`（自愈 metro + 绕 devicectl 误判 + 深链启动），本 skill 只管**选对档位 + 认坑**。

> **和 `verify-mobile` 的分界**：本 skill = 打开让**人**手动/探索性地测；`verify-mobile` = agent 用 agent-device 自动驱动断言/截图诊断已知检查点（并经 `scripts/dev-slot.mjs` 独占模拟器）。要人肉戳用这个，要 agent 验用那个。

## 主命令（从 `apps/mobile/` 跑）

```bash
pnpm ios              # 装现成产物 + 启动（改 JS/TS 无需重编，秒起）← 默认
pnpm ios:build        # 重编 native + 装 + 启动（动了 native 依赖/Podfile/app.json 时）
pnpm ios --clear      # 顺带清 metro 缓存重启（改动「看着没生效」= 陈旧 bundle 时）
```

脚本会自己：探测本 checkout 的 metro 端口（主仓 8081 / worktree 按路径哈希，见下节）有无**属于本 checkout**的 metro（有则复用，无则**后台拉起并等 ready**）→ boot 模拟器 → `simctl install` → 深链 `<bundle id>://expo-development-client/?url=http://localhost:<port>` 启动（bundle id 从产物 `Info.plist` 读，随构建网络变）。**不需要**你另开终端先 `pnpm start`。

## 选档决策（唯一要判断的）

| 你改了什么 | 用 | 为什么 |
|---|---|---|
| 仅 JS/TS/样式（绝大多数） | `pnpm ios` | Hermes bundle 走 metro，热更新，无需重编 native |
| native 依赖 / `Podfile` / `app.json` / 新原生模块 | `pnpm ios:build` | native 二进制变了，`xcodebuild` 重编（分钟级） |
| 改了但模拟器「看着没生效」 | `pnpm ios --clear` | metro watchman recrawl 服务陈旧 bundle（见下坑） |

**判据**：只动 `src/**` 的 `.ts/.tsx` → `pnpm ios`。碰 `ios/`、原生 config、装了新 native 包 → `pnpm ios:build`。拿不准先 `pnpm ios`，红屏再 `:build`。

## 覆盖项

```bash
SIM="iPhone 17 Pro" pnpm ios          # 换机型（默认 iPhone 17）
METRO_PORT=8082 pnpm ios             # 换 metro 端口（主仓默认 8081；worktree 见下）
```

**默认机型 = `iPhone 17`**（`ios-sim.sh` 的 `SIM_NAME="${SIM:-iPhone 17}"`）。要长期换默认改那一行，别每次靠 `SIM=` 记忆传参。

## 真机调试（`pnpm ios:device`）

不用模拟器、直接在已配对的 iPhone 上跑 Debug dev-client 连 metro（引擎 `scripts/ios-device.sh`，metro 自愈逻辑与模拟器共用 `scripts/metro-lib.sh`）：

```bash
pnpm ios:device           # 装现成真机产物 + 启动（只改 JS/TS 时）
pnpm ios:device build     # 重编 native（自动签名）+ 装 + 启动——首次必跑，真机首编十几分钟
pnpm ios:device --clear   # 顺带清 metro 缓存
```

- 产物落 `ios/build/device`，与模拟器的 `ios/build/ios` 分开，互不覆盖；选档判据同上表。
- 签名：自动签名 + `-allowProvisioningUpdates`，team 默认 `724DYNL74A`（`DEVELOPMENT_TEAM=` 覆盖）；Xcode 需登录该 team 的 Apple ID（包里有推送 / iCloud / Associated Domains 权限）。
- 手机连 metro 走 Mac 局域网 IP（自动取 en0/en1，`METRO_HOST=` 覆盖）——手机与 Mac 须同一 Wi-Fi。多台真机用 `DEVICE_UDID=` 指定。
- 前提：手机解锁、开发者模式已开；首装提示「不受信任的开发者」→ 设置 → 通用 → VPN 与设备管理里信任。
- 🔴 装机报 `Operation timed out` / `usage assertion requirements`（error 4016）= 手机锁屏或掉线（`xcrun devicectl list devices` 显示 `unavailable`），解锁后重跑即可，不是脚本问题。

## 在 worktree 里跑（`.worktrees/<branch>/`）

命令一模一样，脚本自己处理两件事——**知道它在做什么，否则误判方向**：

1. **端口不再是 8081**。worktree 按 checkout 路径哈希取 `8100~8199` 的固定端口（主仓恒 8081），因为主仓与各 worktree 常年各占一个端口。启动输出那行 `› 后台拉起 metro（:<port>）` 就是本次的端口，deeplink 里的 `url=http://localhost:<port>` 要跟着它，别照抄 8081。
2. **拒绝复用别人的 metro**。判据是端口上那个进程的 cwd 属不属于本 checkout（`lsof -a -p <pid> -d cwd -Fn`），**不是**「端口有没有响应」。不属于就直接 exit 1 并打印双方路径。

   🔴 这条守的是一个**静默**错误：旧版只 `curl :8081/status` 就复用，在 worktree 里跑会连上**主仓的 metro** → App 加载的是另一个分支的 bundle，不报错、不红屏，只是你的改动一条都不生效。同类坑见 web 侧的 e2e 复用主仓 dev server。

**已在 `metro.config.js` 修掉、不用你操心的**：从 worktree 起 metro 曾经必然 404（`Unable to resolve module ./apps/mobile/index`，而文件明明存在）——`watchman watch-project` 把 worktree 的 watch root 复用成主仓，于是主仓 `.watchmanconfig` 的 `ignore_dirs: [".worktrees"]` 生效，worktree 全部文件被排除出 file map。现在 `metro.config.js` 第 7 条检测到 projectRoot 在 `.worktrees/` 下会关掉 watchman、退回 node crawler。**再见到这个 404 先确认那条还在**，别去动 `.watchmanconfig`（去掉 `ignore_dirs` 会退回 `2a01a2480` 修掉的 metro 挂死）。

## 坑（记忆已固化，别重踩）

- **「改了没生效」多是 metro 陈旧 bundle**：watchman recrawl 后服务旧 bundle → `pnpm ios --clear` 重读。颜色/像素级验证别信眼，肉眼同色能骗过截图（`#0e0e10` vs `#030303`），要量像素 hex。
- **首启白屏/红屏**：确认 metro 在启动输出那个端口上跑（脚本会自愈拉起，看输出 `✓ metro ready`），App 内 **Cmd+R** reload。深链不带 metro URL 冷启会 `RCTFatal / handleBundleLoadingError`——脚本已用深链规避，别改回裸 `simctl launch`。
- 🔴 **App 身份随网络变（ADR-0303）**：`.env.local` 的 `EXPO_PUBLIC_HL_NETWORK=testnet`（默认）⇒ 本地壳是 **Sigla Testnet**（`pro.sigla.mobile.testnet`，深链 scheme `sigla-testnet://`）；`mainnet` ⇒ Sigla（`pro.sigla.mobile` / `sigla://`）。两个 App 可同装一台模拟器，往 testnet 壳发 `sigla://` 深链会落进 mainnet 那个 App（或无人接）。**切网络后 `ios/` 的 CNG 产物仍是旧身份**：先 `pnpm --filter mobile exec expo prebuild --platform ios --clean`，再 `pnpm ios:build`——不 `--clean` 的增量 prebuild 会留下旧身份的残余配置。
- ⚠️ **`simctl openurl` 自定义 scheme 时 iOS 可能弹「Open in "Sigla Testnet"?」确认框**（不必然出现）：出现时不点 Open，看着像 openurl / 启动卡死。出现时手动点一下即可；agent 驱动时用 agent-device 点掉。
- **产物不存在**：脚本报「找不到产物」→ 先 `pnpm ios:build` 编一次（首次 clone / 清过 `ios/build`）。
- **devicectl 误判**：`expo run:ios` 在本环境把模拟器误判成真机要签名证书——脚本已用 `xcodebuild` simulator destination + `simctl` 绕开，**别回退到 `expo run:ios`**。
- **选机型默认按「名字」**：脚本 `grep -F "${SIM_NAME} ("` 在 `simctl list devices available` 里匹配，靠尾部 `" ("` 锚点把 `iPhone 17` 与 `iPhone 17 Pro` / `iPhone 17e` 分开。同名多台（手动克隆过）时 `head -1` 挑哪台不确定——要精确就 `SIM_UDID=<UDID> pnpm ios`，并认准输出那行 `› 目标模拟器：<名字> (<UDID>)`。
- **不复用已 boot 的模拟器**：已经开着 `iPhone 17 Pro` 也照样另 boot 一台 `iPhone 17`。屏幕上会有两台，别对着旧那台戳。
- **产物陈旧分诊**：`pnpm ios` 秒起装的是**已编译产物**，改了 native 却没 `:build` → 跑的是旧 native。分不清就 `:build` 兜底。
- 🔴 **`pnpm ios` 会无条件覆盖模拟器上已装的 App**：`simctl install` 不比对版本、不问来源，**本 checkout 的产物直接盖掉别处（另一个 worktree / 别人手动装的）那份**。所以「模拟器上跑得好好的」不构成不重编的理由——在主仓跑一次 `pnpm ios`，就把 worktree 装上去的新壳换成主仓的旧壳。
  - 跨大版本错配的典型症状：红屏 `[runtime not ready]: ReferenceError: Property 'MessageQueue' doesn't exist`（RN 0.81 → 0.86 之间 legacy bridge 层变动）。**别去查 `metro.config.js`**——这不是 metro 配置问题，是 native 二进制与 JS bundle 的版本错配（SIGLA-624 为此花了两轮四臂 A/B 才归因）。
  - 装之前先核对产物版本（**在仓根跑**）：`grep -E '^  - React-Core \(' apps/mobile/ios/Pods/Manifest.lock | head -1`（不加 `head -1` 会连 `- React-Core (from ...)` 那行一起打）+ `ls -ld apps/mobile/ios/build/ios/Build/Products/Debug-iphonesimulator/SiglaMobile.app` 看构建时间。
  - 装坏了怎么装回来：找到那份好壳的 `.app`（例如某个 worktree 的 `ios/build/ios/Build/Products/Debug-iphonesimulator/`）→ `xcrun simctl install <UDID> <那个 .app>`。或者直接把本 checkout `pnpm ios:build` 编绿，用自己的新壳顶上。

## 收尾

App 亮屏后交给大佬手动测。要机器化验证/截图取证走 `verify-mobile`（agent-device）。
