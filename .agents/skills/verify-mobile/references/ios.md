# iOS 构建与设备差异

从 [verify-mobile](../SKILL.md) 进入；共用操作、账号服务、探针和清理按主 skill 与验收约定执行。

## 前置条件与构建

需要 macOS、Xcode、CocoaPods 和可用的 iOS runtime。先运行 `xcodebuild -version`、`xcrun simctl list runtimes`、`pod --version`。真机还需可用签名、设备信任和开发者模式；以当前工程与工具输出核实，不把旧文档里的缺口当作现状。

选模拟器并启动。`--device` 接受名称或 UDID；多台设备时用 UDID 避免歧义：

```sh
xcrun simctl list devices available
xcrun simctl boot <UDID>
open -a Simulator
pnpm --filter @sigo/mobile ios --device <UDID>
```

真机：

```sh
xcrun devicectl list devices
pnpm --filter @sigo/mobile ios --device "<设备名或 UDID>"
```

真机需解锁、已信任本机、开发者模式已开。首次安装若提示不受信任的开发者，在手机「设置 → 通用 → VPN 与设备管理」信任。签名团队由当前 Xcode 登录或构建参数提供；先核对具体错误，再区分凭据缺失与工程缺陷。

使用本检出的 `pnpm --filter @sigo/mobile ios --device <UDID> --port <Metro 端口>`。包脚本会准备固定校验和的 Ghostty 库、检查生成工程包名与 Pods、设置 UTF-8 locale，再交给 Expo 构建。原生代码、依赖、entitlements 或生成工程变化后重新构建安装；JS-only 改动优先复用本检出的壳和 Metro。

同一模拟器上的 `sh.sigo.app` 只有一份。安装前按主 skill 检查会话占用；覆盖安装本检出的壳，不卸载 App 或抹掉模拟器。若包脚本提示工程包名不一致，再按提示重新生成工程；保留构建失败日志。

## Metro 与启动

构建时和主 skill 使用同一服务地址与 Metro 端口。先确认 Metro 属于本检出，再用主 skill 的 `open --metro-port` 打开。JS-only 改动用 `pnpm exec agent-device metro reload --session "$DEVICE_SESSION"`。

如果 App 仍回落到 8081，核对当前壳的 `RCTMetroPort` 和启动参数；可用下面的原生启动参数连接本轮 Metro，再回到原会话读屏：

```sh
xcrun simctl launch <UDID> sh.sigo.app -RCT_jsLocation localhost:<Metro 端口>
```

不要复用别的检出的壳来证明原生改动；`defaults write` 不能替代 App 沙盒中的端口配置。深链用 `xcrun simctl openurl <UDID> "<本轮 sigo 链接>"`；系统确认框基于当前快照操作。

## 旋转、日志与清理

模拟器用 Simulator 菜单 Device → Rotate Left/Right（⌘← / ⌘→），真机转动设备。旋转后等布局和探针结果，不用固定 sleep 宣称完成；草稿、发送按钮和键盘仍可用。

普通截图与日志使用主 skill 的 agent-device 命令。系统层取证可补 `xcrun simctl io <UDID> screenshot <证据绝对路径>`。

验完先关闭本轮 agent-device 会话。只在 App 由本轮启动时终止 `sh.sigo.app`；只在模拟器由本轮启动时执行 `xcrun simctl shutdown <UDID>`。保留既有设备和登录数据。

## 常见故障

- `prepare-ghostty` 下载失败：检查网络并保留错误，使用包脚本重试，库的校验不能省略。
- Metro 无法解析 workspace 包：先在仓库根 `pnpm build`，再重载当前 Metro。
- Pods 或签名失败：读本轮完整日志，区分构建错误与设备／签名条件缺失。
- 系统中文输入法未安装或候选无法操作：可验证 UTF-8 传输，真实输入法组合仍标未验证。
