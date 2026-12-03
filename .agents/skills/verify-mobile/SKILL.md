---
name: verify-mobile
description: 用 agent-device 在 iOS 或 Android 模拟器／真机上定向验证 Sigo 原生 App，核对账号接入、终端查看、隐式接管、输入、旋转和系统导航，并留下截图与真实 core 探针证据。移动端改动自查或需要设备证据时使用；出包分发走 ship-mobile。
---

# 移动端定向验收

共用 iOS / Android 的 `open → 操作 → 回读断言 → 取证 → close` 流程。隔离 core、账号服务、证据和清理以 [验收约定](../../../docs/agents/acceptance.md) 为准。Web 用 [verify-web](../verify-web/SKILL.md)，Electron 用 [verify-desktop](../verify-desktop/SKILL.md)，探索未知问题用 [dogfood](../dogfood/SKILL.md)。

## 前置条件与平台选择

只读取本次要验的平台：

- **iOS 模拟器／真机**：读 [references/ios.md](references/ios.md)，完成工具链、签名与安装准备。
- **Android 模拟器／真机**：读 [references/android.md](references/android.md)，完成 SDK、设备和端口映射准备。
- **账号切换、批准、扫码、多电脑 Inbox 或推送**：额外读 [references/account-scenarios.md](references/account-scenarios.md)。

移动端共享改动在两端分别验；平台专有改动重点验对应端。缺设备、签名、HTTPS、输入法或推送凭据的检查点逐项记未验证。配置现状从 `apps/mobile/app.json`、包脚本和工具输出核实，开发构建不能当作分发包。

仓库没有 `eas.json`、Android `googleServicesFile`、APNs/FCM 凭据和 iOS 分发描述文件，也不执行云构建；推送登记、锁屏通知、实时活动和分发相关检查点按缺条件标未验证。工具链版本以当前 Expo 工程与构建输出为准，按构建错误定位缺件，不沿用旧文档的具体版本号。

`agent-device` 已在根 `devDependencies` 固定版本，一律用 `pnpm exec agent-device`。升级时逐项核对本文使用的 `help <命令>` 和官方变更说明；本轮命令语法已按 0.21.37 的本地 help 核实，工具参考见 [官方命令文档](https://github.com/callstack/agent-device/blob/main/website/docs/docs/commands.md)。

## 1. 核对归属，准备环境

在原始 HOME 的独立 shell 中做设备操作、构建和 Metro 管理；另一个 shell 按验收约定起隔离 core 与账号站点。隔离脚本会替换 HOME/XDG，不能让 agent-device 在不同 HOME 下各起一套 daemon、漏掉对方的设备占用。

先用 `pnpm exec agent-device session list` 核对设备占用，再安装壳；设备清单按平台参考文件获取。会话名包含任务和检出，例如：

```sh
export DEVICE_SESSION=sigo-<任务>-<检出>-<平台>
export EVIDENCE=<主检出下本轮证据目录的绝对路径>
mkdir -p "$EVIDENCE"
```

同一设备上的 `sh.sigo.app` 只有一份。已被别的任务使用就换设备或等待，不关闭别人的会话、不覆盖其 App。跨会话占用按 [验收约定](../../../docs/agents/acceptance.md#代码与设备归属) 的 `device.lock` 约定加锁，用完释放；agent-device 的会话占用和原生安装都不读那把锁，`DEVICE_IN_USE` 不能覆盖所有原生安装操作。

隔离环境 shell 在仓库根按验收约定启动 core、探针、Worker、Web 与 Companion。移动端选择确认空闲的服务端口，记录 READY 地址；下例端口仅为本轮示例，冲突时整组替换：

```sh
ROOT=$(bash tooling/accept/isolated-core.sh up) && . "$ROOT/env.sh"
MOBILE_SERVICE_PORT=8788 WEB_PORT=0 node tooling/tests/mobile-account-site.ts > "$ROOT/site.log" 2>&1 &
SITE_PID=$!
```

启动前先在仓库根 `pnpm build`；等待 READY 的方式见验收约定。将 ROOT、服务地址、socket、终端地址写进证据记录，不把隔离 HOME 导入设备操作 shell。

设备操作 shell 使用当前检出的包脚本构建安装，服务 origin 和 Metro 端口保持一致：

```sh
EXPO_PUBLIC_SIGO_SERVICE_ORIGIN=http://127.0.0.1:8788 \
  pnpm --filter @sigo/mobile ios --device <UDID> --port 8083
# Android 改用 android --device <Expo 设备名>，按 android.md 配 reverse
```

包脚本准备 Ghostty 库后交给 Expo，通常同时起 Metro；只复用属于本任务的 Metro。JS-only 改动用该会话的 `metro reload`；原生代码、依赖或生成工程变化后重新构建。端口归属用监听 PID 与进程 cwd 核对，不连其他检出的 bundle。

完成判据：READY 服务可达、探针 socket 就绪、设备空闲、本检出的 App 与 Metro 对齐；报告已记录版本和归属。

## 2. 打开会话并操作

在设备操作 shell 选择本次平台，显式指定设备与会话：

```sh
pnpm exec agent-device open sh.sigo.app --platform ios --udid <UDID> \
  --metro-port 8083 --foreground --session "$DEVICE_SESSION"
# 或 Android；--no-test-ime 保留真实键盘，以便验输入法与软键盘布局
pnpm exec agent-device open sh.sigo.app --platform android --serial <serial> \
  --metro-port 8083 --no-test-ime --foreground --session "$DEVICE_SESSION"
```

App ID 与 scheme 从当前 `app.json` 确认；目前为 `sh.sigo.app` 和 `sigo`。`open` 返回初始快照，已有本轮会话就继续操作。`DEVICE_IN_USE` 时按返回的归属换设备或等待，不抢占。

基于当前快照复制 ref，操作后从 settle diff 继续；下面的 ref 仅示意，不能原样猜用：

```sh
pnpm exec agent-device press '@e3' --settle --session "$DEVICE_SESSION"
pnpm exec agent-device fill label="回复草稿" "A" --settle --session "$DEVICE_SESSION"
pnpm exec agent-device press id=terminal-send --settle --session "$DEVICE_SESSION"
pnpm exec agent-device wait text "发送回复" 10000 --session "$DEVICE_SESSION"
```

- diff 缺少下一目标、未稳定或 ref 失效时，重新 `snapshot -i --session "$DEVICE_SESSION"`；保留 ref 的 `@` 与版本后缀。
- 优先当前 ref、id、label；语义目标缺失时才截图定位坐标，操作后重新读屏。平移隐藏子树可能仍在树里，节点存在不等于可见。
- 迟到的网络结果用命名期望等待；失败时记录实际状态与日志，不靠固定 sleep 或连续截图推断通过。
- Android 模拟器默认测试 IME 能注入 Unicode，但不能证明系统候选行为；验真实输入法与软键盘时保留 `--no-test-ime`。
- LogBox 遮挡时先保存错误；与本次无关才用 `react-native dismiss-overlay` 关闭，并在报告中区分存量噪声。

在 App 点「GitHub」，经本地替身回到 App，看到「我的电脑」的在线电脑，点开后选择本轮探针。业务界面、日志、系统弹层按验收约定的信任边界处理。

## 3. 定向验收场景

输入和尺寸以验收约定的真实 PTY 探针为准，每次关键操作前后保存 `{pid, grid, keys}`。当前原生行为以 `apps/mobile/src/terminal-observer.tsx` 为准：手机编辑草稿不接管，发送时隐式接管；支持直接输入的 iPad 视图在收到按键后隐式接管。Web 的注意力接管规则不能直接套到原生端。

### 查看与文本面板

打开探针终端，等画面和「读取屏幕文字」就绪。确认草稿与发送入口存在，没有独立的「接管终端」按钮或「只读」状态标签。未发送时 `keys` 无新增，`pid` 不变；未持有输入权时打开／平移不应改变 core 的 grid。

按当前原生能力检查画面平移、历史滚动和文字选择；「读取屏幕文字」打开可选择文本面板，返回后终端仍在。VoiceOver／TalkBack 的实际朗读需单独实测，不能从 a11y 树推断已通过。

### 草稿、隐式接管与中文

1. 在草稿编辑 `中文`、换行、`第二行`。发送前探针没有新增字节；键盘回车只换行。
2. 点「发送回复」，自动接管、调整 PTY 后提交。`pid` 不变，grid 对应当前可见区域；输入追加 `e4b8ade696870de7acace4ba8ce8a18c0d`，即 `中文\r第二行\r`。以发送前的 keys 为前缀比较。
3. 真实输入法候选确认不发送；`fill` 中文只证明 Unicode 内容和传输，不能替代候选交互。
4. 发送失败或回执不确定时，草稿保留且提示与实际状态一致；先看探针，再决定重发，避免重复输入。

### 旋转、键盘与双设备

取得输入权后，按平台参考文件旋转并开合软键盘，等布局和 150ms 尺寸防抖完成；比较 grid 与可见区域变化，按钮、草稿仍可操作。未持有输入权时不得仅因尺寸变化抢回控制。

第二台设备或浏览器操作同一终端后，旧端显示对方操作提示、保留草稿；原生旧端可编辑草稿，再发送时重新接管。核对每端输入只追加一次，控制转移前后 PID 不变。后台／锁屏恢复检查连接与最新画面，不预设恢复后已获得控制。

Android 文本面板的系统返回、根页面返回与冷启动恢复按 android.md 验；iOS 的旋转与深链按 ios.md 验。缺第二设备、输入法或真机时只给已执行范围结论。

## 4. 常见故障

| 症状                             | 先查                                          | 处置                                                             |
| -------------------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| 停在「正在打开终端…」            | Metro、`site.log`、设备能否访问服务地址       | 模拟器确认 `127.0.0.1` 与 `adb reverse`；真机确认 HTTPS 服务地址 |
| 「这台手机已在电脑上被撤销」     | 电脑上 `sigo devices` 末尾的撤销列表          | 误撤销时 `sigo devices restore <设备>`，再回「我的电脑」重开     |
| 「终端链接已失效」               | 终端是否仍在 core                             | 回「我的电脑」刷新终端目录再打开                                 |
| 接管或发送报 409                 | 另一设备是否持有控制                          | 先读状态再重试，不并发假定成功                                   |
| 中文候选没进草稿                 | 输入法是否启用、候选是否确认                  | 先确认候选；回车只换行，发送要点「发送回复」                     |
| 旋转或开合键盘后探针 `grid` 没变 | 是否已接管、是否等过 150ms 防抖、键盘是否遮挡 | 重新测量；未持有输入权时 PTY 尺寸由 core 持有，不应变化          |
| 锁屏通知或实时活动没有出现       | 推送凭据、`eas.json`、项目 ID                 | 配置缺失属于未验证范围，不用本地替身冒充真机推送                 |

## 5. 取证与清理

至少保留界面检查点、输入前后探针 JSON、Metro／站点日志与设备相关日志，报告字段按验收约定。主检出 EVIDENCE 路径必须在 ROOT 清理后仍存在。

```sh
pnpm exec agent-device screenshot "$EVIDENCE/01-terminal.png" --session "$DEVICE_SESSION"
pnpm exec agent-device logs start --session "$DEVICE_SESSION"
pnpm exec agent-device logs path --session "$DEVICE_SESSION"
# 需要过程证据时启动录屏，执行场景后停止
pnpm exec agent-device record start "$EVIDENCE/journey.mp4" --session "$DEVICE_SESSION"
pnpm exec agent-device record stop --session "$DEVICE_SESSION"
pnpm exec agent-device logs stop --session "$DEVICE_SESSION"
pnpm exec agent-device close --session "$DEVICE_SESSION"
```

先把 logs path 返回的日志、隔离目录中的 site.log、probe-run.json 和探针快照复制到 EVIDENCE，再清理。只对本轮启动的录屏和日志执行 stop；失败启动也要检查是否遗留自己的会话。

设备操作 shell 按平台参考文件恢复原设置、移除自己新增的 reverse、停止本轮 Metro；仅关闭本轮启动的模拟器。隔离环境 shell 按验收约定停止 SITE_PID 并执行 `isolated-core.sh down "$ROOT"`。不卸载 App，不清设备数据，不按进程名批量杀服务。

完成判据：本轮会话与资源释放，证据落在主检出，未执行的平台和检查点逐项列出。质量门不证明原生界面通过，命令与记录方式见验收约定。
