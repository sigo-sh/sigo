---
name: mobile
description: 在 iOS 模拟器、Android 模拟器或真机上构建并启动 Herdbeat 移动端，配对 Companion，定向验收只读、接管、中文输入、旋转和 Android 系统返回。用户要求「跑 mobile」「起 iOS/Android 模拟器」「真机验收移动端」「验证手机配对/接管/输入法」时使用；Web 用 web skill，桌面用 desktop skill，探索式巡检用 dogfood skill。
---

# 移动端启动与定向验收

用本 skill 在 iOS 或 Android 上复现 Herdbeat 的配对、查看、接管和输入行为。事实源是 `README.md` 的「手机查看与接管」「手机待处理事项与加密推送」、`apps/mobile/app.json`、`apps/mobile/package.json` 和 [验收约定](../../../docs/agents/acceptance.md)。隔离 core、Companion、证据格式和清理范围以验收约定为准，这里只写移动端差异。

**边界**：本 skill 做已知检查点的定向验收，不做自由探索找 bug。移动端没有自动化 UI 测试，`pnpm check` 不覆盖原生界面；不要声称 CI 已覆盖。release APK、真机侧载和 TestFlight 准备见 `ship-mobile` skill，不在本 skill 重复。

## 前置条件与已知缺口

| 项           | 要求                                                                                                    | 缺失时的处理                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 主机         | macOS；Node.js 24+（根 `engines`）和仓库指定的 pnpm                                                     | 无法构建 iOS，记录为阻塞                                          |
| iOS          | Xcode、CocoaPods、可用的 iOS runtime；本机实测 Xcode 26.5 / iOS 26.5                                    | 没有 runtime 就只做静态检查，标未验证                             |
| iOS 真机     | Apple 开发者签名、已信任的设备和可被手机信任的 HTTPS 入口                                               | 仓库不含签名与分发配置，不能替用户创建证书                        |
| Android      | JDK 17、Android SDK 36、NDK、CMake；`adb` 可用                                                          | 设置 `ANDROID_HOME` 后重试；缺组件先装 SDK                        |
| Android 设备 | 已创建的 AVD 或开启 USB 调试并授权的真机                                                                | 没有设备就只验 Metro 构建，明确写未上机                           |
| 网络入口     | 模拟器可用 `127.0.0.1`；真机必须用 HTTPS 反向代理并设置 `HERDBEAT_ORIGIN`                               | 没有 HTTPS 入口时真机只能验证到配对前                             |
| 推送         | 需要 APNs/FCM、`expo.android.googleServicesFile`、`extra.eas.projectId` 或 `EXPO_PUBLIC_EAS_PROJECT_ID` | 仓库没有 `eas.json`，也未配置这些字段；推送登记相关验收标为未验证 |

**明确缺口**：仓库没有 `eas.json`、没有 Android `googleServicesFile`、没有 iOS 分发描述文件、没有 TestFlight 或内测分发配置。不要执行云构建或发布命令，也不要把开发构建当成可分发包。

开始前核对工具链：

```sh
xcodebuild -version
xcrun simctl list runtimes
pod --version
java -version
echo "${ANDROID_HOME:-未设置}"
adb version
pnpm --filter @herdbeat/mobile exec expo --version
```

Android SDK 不在默认位置时，本机可用 Homebrew 的安装路径（其他机器换成自己的 SDK 根目录）：

```sh
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
```

本机可用 `emulator -list-avds` 列出已装 AVD，选本次要用的 arm64 AVD 占位为 `<AVD>`。`apps/mobile/app.json` 的 `buildArchs` 只有 `arm64-v8a` 和 `x86_64`。

## 1. 启动隔离 core、探针和 Companion

在仓库根目录执行验收约定的[共享隔离块](../../../docs/agents/acceptance.md#共享隔离块)。不要连接日常 core，也不要用 `pkill hc`。

```sh
hc server start
hc run --bg --no-parent --no-notify --name mobile-probe \
  python3 docs/prototypes/dual-viewer/probe.py "$ROOT/probe.sock"
```

`hc run` 输出里的 `address`（通常 `t7`）就是 App 里要打开的终端地址。探针读取真实 PTY，`grid` 是 `[cols, rows]`，`keys` 是累计收到的字节十六进制。

构建完成后，按验收约定「启动 Companion 与 Web」后台启动 Companion，等到 `$ORIGIN` 并记下 `COMPANION_PID`。再从 origin 取端口：

```sh
PORT=${ORIGIN##*:}
```

邀请在第二个 shell 按验收约定生成；`COMPANION_PID` 来自本次后台任务，只杀记录下来的 PID，不要按端口批量清理。

Android 模拟器要访问宿主回环，必须做端口反向；每次重装或重启 App 后检查一次：

```sh
adb reverse tcp:"$PORT" tcp:"$PORT"
```

Android 模拟器也能用 `10.0.2.2` 访问宿主，但 App 的终端链接在开发态只放行 `http://127.0.0.1`，所以 Companion 链接必须配 `adb reverse`，不能改成 `10.0.2.2`。Metro 的 debug host 不受这个限制。

iOS 模拟器与宿主共享回环，不需要反向。真机不能直连 `127.0.0.1`，按 README「浏览器跨网连接」之外的本地 HTTPS 反向代理方案准备：代理必须保留 `Host` 和 `Origin`，证书被手机信任，Companion 启动时把 `HERDBEAT_ORIGIN` 设为该 HTTPS origin。

## 2. 构建并启动 App

`ios` 和 `android` 脚本会先运行 `apps/mobile/scripts/prepare-ghostty.mjs` 下载固定校验和的 Ghostty 库，再由 Expo 生成原生工程并构建。首次构建会生成被 gitignore 的 `apps/mobile/ios/` 或 `apps/mobile/android/`，耗时明显更长。脚本默认同时启动 Metro（8081）；已有本任务的 Metro 时不要另起第二个。

需要自己控制 Metro 或 8081 被其他任务占用时，必须让构建和 App 使用同一个端口。`ios` 的 `--port` 会同时写入启动 URL；Android 的 `--port` 只改变 Metro，debug APK 仍默认请求 `10.0.2.2:8081`：

```sh
pnpm --filter @herdbeat/mobile ios --device <UDID> --port 8082
pnpm --filter @herdbeat/mobile android --device <AVD 名> --port 8082
```

Android 换端口后，在 App 内摇一摇或执行 `adb shell input keyevent 82` 打开 **Dev Settings**，把 **Debug server host & port for device** 设为 `10.0.2.2:8082`（或 `127.0.0.1:8082` 并 `adb reverse tcp:8082 tcp:8082`），再重载。更省事的是让 8081 空闲后按默认端口构建。

若只想单独启动 Metro，使用相同端口并记下 PID（默认监听 LAN，Android 可用 `10.0.2.2`，iOS 模拟器也可用宿主地址）：

```sh
pnpm --filter @herdbeat/mobile start --port 8082 > "$ROOT/metro.log" 2>&1 &
METRO_PID=$!
```

端口被占用时先用 `lsof -iTCP:8081 -sTCP:LISTEN` 查清归属；不要杀其他任务的 Metro，也不要复用其他 checkout 的 bundle。

### iOS

选模拟器并启动。`--device` 接受名称或 UDID；多台设备时用 UDID 避免歧义：

```sh
xcrun simctl list devices available
xcrun simctl boot <UDID>
open -a Simulator
pnpm --filter @herdbeat/mobile ios --device <UDID>
```

真机：

```sh
xcrun devicectl list devices
pnpm --filter @herdbeat/mobile ios --device "<设备名或 UDID>"
```

真机需解锁、已信任本机、开发者模式已开。首次安装若提示不受信任的开发者，在手机「设置 → 通用 → VPN 与设备管理」信任。仓库没有 `DEVELOPMENT_TEAM` 或签名配置，签名失败属于前置条件缺失，不是 App 缺陷。

### Android

```sh
adb devices -l
emulator -list-avds
AVD=$(emulator -list-avds | head -1)   # 或显式换成要用的 arm64 AVD
emulator -avd "$AVD" &                 # 只启动本次需要的 AVD
adb wait-for-device
pnpm --filter @herdbeat/mobile android --device "$AVD"
```

`--device` 取 Expo 认识的设备名，不是 `adb devices` 的 serial：模拟器用 `adb -s <serial> emu avd name` 输出的 AVD 名，真机用设备型号。`adb` 命令仍用 serial（例如 `emulator-5554`）。连接多台设备时必须显式传 `--device`；传 serial 会报 `Could not find device with name`。真机先开启开发者选项和 USB 调试，并在手机上确认授权。

App 标识：iOS 为 `pro.sigla.herdbeat`，Android 包名同为 `pro.sigla.herdbeat`，深链 scheme 为 `herdbeat`。这是仓库现有配置，不代表账户或业务域。

## 3a. 账号登录并经中继打开电脑（推荐路径）

App 构建时注入账号服务地址 `EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN` 后，首页是「欢迎与登录」，登录后是「我的电脑」。本地验收不走真实 OAuth，用 `tooling/tests/mobile-account-site.ts` 起一套替身环境：本地 Worker（账号服务 + 中继）、GitHub 替身（前置代理把去 github.com 授权页的跳转直接改写成带授权码的回调）、以及用 `herdbeat login` 挂到同一账号的真实 Companion。

```sh
pnpm build
# 共享隔离块 + hc server start + 探针之后：
node tooling/tests/mobile-account-site.ts > "$ROOT/site.log" 2>&1 &   # 打印 READY service=http://127.0.0.1:8788
SITE_PID=$!
cd apps/mobile
EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN=http://127.0.0.1:8788 pnpm exec expo start --port 8083 --clear
```

- Android 另需 `adb reverse tcp:8788 tcp:8788`（系统浏览器登录页和 App 的中继隧道都走它）以及 Metro 端口的反向。Metro 不在 8081 时，`RCT_METRO_PORT` 不会写进 debug APK，用 Dev Settings 或 `run-as pro.sigla.herdbeat` 写 `shared_prefs/pro.sigla.herdbeat_preferences.xml` 的 `debug_http_host`（如 `127.0.0.1:8083`）。
- Android 模拟器的 Chrome 首次运行要接受服务条款，Custom Tabs 登录页才会出现；条款由大佬本人确认，agent 不代点。
- 在 App 点「GitHub」→ 系统浏览器自动回到 App（替身用户 Ada Lovelace）→「我的电脑」出现在线的电脑 → 点开列出终端 → 点探针终端进入只读，后续按第 4 节验收。
- 自建服务切换（HERD-48）：`EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN` 是「官方」服务；欢迎页底部「使用自建服务器」/「更换服务器」填 `http://127.0.0.1:8788` 即切到替身服务（选择存 SecureStore `herdbeat.service`）。验切换时可把官方设成连不上的地址（如 `https://official.herdbeat.invalid`），首页显示「连不上这个地址」并保留切换入口。复用别的 worktree 的 iOS 构建时，App 按 Info.plist 的 `RCTMetroPort` 找 Metro，连不上会回落到 8081（可能是别的项目）：复制 `.app` 后 `plutil -replace RCTMetroPort -string <端口>` 再 `codesign -f -s - --deep` 安装。
- 首次打开某台电脑走代签 grant，之后凭设备钥直连；电脑上 `herdbeat devices` 能看到这台手机（名称为机型）。
- 真实 GitHub/Google 登录、真机都需要可信 HTTPS 服务地址和 OAuth 凭据，没有时标「未验证」。
- 空状态与手机确认短码：`MOBILE_SITE_COMPUTER=none` 只起服务不挂电脑，App 登录后是「还没有电脑」。再用同一组隔离变量跑
  `HERDBEAT_SERVICE_ORIGIN=<服务> node apps/companion/dist/main.js login`，在 App「输入电脑上的短码」里输入终端显示的码并确认，
  CLI 打印「这台电脑已挂到账号 …」；之后后台启动 Companion，电脑自动出现在列表里。
- 新设备需批准：手机首次打开前在电脑上 `node apps/companion/dist/main.js devices approval on`。App 停在「等待 … 批准」，
  核对码必须等于 `devices` 列出的码（手机自算，不取环境回的码）；`devices approve <id>` 后 App 自动列出终端。受信手机上，
  另一台新设备的请求以「X 请求访问」卡片出现在电脑的终端列表上方，可直接批准或拒绝。
- 换 Metro 端口而不重新构建 iOS 时，用启动参数 `xcrun simctl launch <UDID> pro.sigla.herdbeat -RCT_jsLocation localhost:<端口>`；
  `simctl spawn … defaults write` 写不进 App 沙盒，会回落到 8081 并可能加载别的项目的 bundle。

## 3. 打开终端并配对（旧直连路径，HERD-47 删除）

推荐用手机浏览器走完整路径：

1. iOS 模拟器：`xcrun simctl openurl <UDID> "$ORIGIN"`；Android：在 Chrome 打开 `http://127.0.0.1:$PORT`（先确认 `adb reverse`）。
2. 在页面中用 `pnpm --silent invite` 的邀请码配对浏览器，进入只读终端。
3. 点 **Open in Herdbeat mobile**。App 首次会显示「配对此环境」，再次运行 `pnpm --silent invite` 生成只给 App 用的邀请码并输入；成功后进入终端。

也可直接把链接粘进 App。终端链接形如 `http://127.0.0.1:$PORT/?environment=…&core=…&terminal=t7`，深链必须编码：

```sh
LINK="http://127.0.0.1:$PORT/?environment=<env>&core=<core>&terminal=t7"
DEEP="herdbeat://observe?link=$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$LINK")"
xcrun simctl openurl <UDID> "$DEEP"                    # iOS
adb shell am start -a android.intent.action.VIEW -d "$DEEP"   # Android
```

App 只接受 `https://` 或开发构建的 `http://127.0.0.1`，且路径必须为 `/`。不要用 `localhost` 或不带端口的主机名。配对后密钥存在设备安全存储中；401 表示邀请过期或设备被撤销，需要重新配；404 表示终端已不存在，回 Companion 刷新终端目录。每台设备需要各自的邀请码；输入前先清空旧内容，失败后重新运行 `pnpm --silent invite`，不要把两次输入拼在一起。

## 4. 定向验收场景

先定义一个读取探针的辅助函数，每次动作前后都读：

```sh
probe() {
  python3 -c 'import json,socket,sys
s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1])
st=json.loads(s.recv(65536))
print(json.dumps(st, ensure_ascii=False))
print(bytes.fromhex(st["keys"]))' "$ROOT/probe.sock"
}
```

### 4.1 只读与平移

1. 打开终端，等状态从「正在打开只读终端…」变为「只读」。
2. 横向和纵向拖动画布，确认只是平移当前画面；点「滚动终端历史」后纵向手势改为滚动历史，按钮变为「平移当前画面」。
3. 长按选择文字，或点「读取屏幕文字」打开文本面板，确认内容可选择、可被 VoiceOver/TalkBack 朗读。
4. `probe` 的 `keys` 必须保持不变，页面不应出现「回复草稿」。

通过判据：状态显示「只读」，探针没有新增字节，画面和探针 PID 属于本次隔离 core。

### 4.2 接管与中文输入

1. 点「接管终端」，等待状态变为「此设备正在操作」并出现「回复草稿」和「发送回复」。失败的 409 会显示「接管未成功，请查看当前操作者后重试。」
2. 在草稿中打开系统中文输入法（iOS 可在「设置 → 通用 → 键盘」添加简体拼音；Android 用设备已装输入法），输入 `中文`，确认候选后再换行输入 `第二行`。
3. 在点「发送回复」之前执行 `probe`，`keys` 必须没有新增。按键盘回车只应在草稿中换行（`submitBehavior="newline"`），不能直接写入终端。
4. 点「发送回复」。探针应追加 UTF-8 字节和末尾回车；上面两行的预期追加为：

   ```text
   e4b8ade696870de7acace4ba8ce8a18c0d
   ```

   即 `中文\r第二行\r`。若之前已有输入，按「发送前快照为前缀、追加该后缀」比对，不要要求 `keys` 为空。

5. 发送中按钮显示「正在发送…」；断线或 401/409 时保留未发送草稿并提示核对，不得把提示当作已送达。

通过判据：候选确认和草稿编辑不产生终端字节；只有「发送回复」产生上述字节；App 内提示与实际探针一致。

### 4.3 旋转与软键盘

**iOS 模拟器**没有 `simctl` 旋转命令，用 Simulator 菜单 **Device → Rotate Left/Right**（⌘← / ⌘→）；真机直接转动手机。App 的 `orientation` 是 `default`。

**Android** 关闭自动旋转后指定方向，结束后恢复：

```sh
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1     # 横屏；0 为竖屏
```

验收步骤：

1. 保持接管并打开软键盘，记录 `probe` 的 `grid`（例如 `[cols, rows]`）。
2. 旋转到横屏，等布局稳定后再次 `probe`；`grid` 必须随可见区域变化。App 在接管状态下把 PTY 尺寸发给 core，有 150ms 防抖。
3. 截图核对「回复草稿」「发送回复」仍可见可用；键盘开合后再次测量，尺寸应继续更新。
4. Android 结束后恢复 `adb shell settings put system accelerometer_rotation 1` 和 `adb shell settings put system user_rotation 0`。

通过判据：旋转或键盘变化后探针 `grid` 实际改变，不只是截图看起来旋转。

### 4.4 Android 系统返回

只读文本面板会拦截系统返回；App 根页面按系统返回会退出，这是预期。

```sh
adb shell input keyevent KEYCODE_BACK
adb shell dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity'
```

1. 点「读取屏幕文字」，确认出现「返回终端」。
2. 发送 `KEYCODE_BACK`，面板应关闭并回到终端；再次截图，`dumpsys` 中当前前台 Activity 仍是 Herdbeat。
3. 再按一次返回退出 App；用 `adb shell monkey -p pro.sigla.herdbeat -c android.intent.category.LAUNCHER 1` 重新打开，确认恢复上次终端链接、画面只读且未发送草稿仍在。

通过判据：第一次返回只关闭文本面板；第二次才退出；重开后配对状态和终端链接恢复。

### 4.5 双设备控制与恢复

1. 同一 Companion 下再用第二台设备或另一个浏览器打开同一终端并接管。
2. 第一台应显示「另一台设备正在操作」且草稿不可写；第二台显示「此设备正在操作」。
3. 每次接管/发送都以 `probe` 的字节和 `grid` 为准，不以两端 UI 文案单独推断。
4. 锁屏后让另一端接管并更新画面，再解锁；App 应恢复只读和最新画面。若提交时掉线，先查终端画面确认是否送达，再决定是否重发。

## 5. 证据

证据放仓库根 `.scratch/<任务名>/<时间或场景>/`，报告写绝对路径。至少记录：

1. 结论：通过 / 不通过 / 部分通过。
2. 环境：`git rev-parse HEAD`、`hc --version`、Companion URL、core socket、设备型号/UDID/serial、OS 版本、`pnpm --filter @herdbeat/mobile exec expo --version`。
3. 操作与可观察结果：屏幕状态、`probe` 的 `grid` 与解码后的 `keys`、截图、日志。
4. 未验证项：缺真机、缺 HTTPS、缺签名、缺输入法、缺推送配置时逐条写明。

取证命令：

```sh
xcrun simctl io <UDID> screenshot "$ROOT/ios-before.png"
xcrun simctl io <UDID> screenshot "$ROOT/ios-after-rotate.png"
adb exec-out screencap -p > "$ROOT/android-before.png"
adb shell screenrecord --time-limit 20 /sdcard/herdbeat.mp4 &
# …操作…
adb pull /sdcard/herdbeat.mp4 "$ROOT/herdbeat.mp4"
adb logcat -d > "$ROOT/logcat.txt"
```

截图是辅助证据；输入字节、PTY 尺寸和进程 PID 以探针输出为准。保存 Metro 和 Companion 的日志文件，不要只截一屏状态。

## 6. 清理

只清理本次创建的资源；不要 `pkill hc`、不要按端口杀进程、不要 `simctl erase`。

```sh
adb reverse --remove tcp:"$PORT" 2>/dev/null || true
# 若本次额外映射过 Metro 端口（如 8081/8082），逐条 adb reverse --remove tcp:<port>
adb shell settings put system accelerometer_rotation 1 2>/dev/null || true
adb shell settings put system user_rotation 0 2>/dev/null || true
adb emu kill 2>/dev/null || true          # 仅当 Android 模拟器由本次任务启动
xcrun simctl terminate <UDID> pro.sigla.herdbeat 2>/dev/null || true
kill "$COMPANION_PID" 2>/dev/null || true
kill "$METRO_PID" 2>/dev/null || true     # 只杀本任务启动的 Metro
hc server stop                            # 只停本次 $HC_SOCKET 指向的 core
xcrun simctl shutdown <UDID> 2>/dev/null || true   # 仅当模拟器由本次任务启动
rm -rf "$ROOT"
unset HOME HC_SESSION HC_SOCKET XDG_RUNTIME_DIR XDG_CONFIG_HOME \
  XDG_STATE_HOME XDG_DATA_HOME XDG_CACHE_HOME HERDBEAT_STATE_DIR
```

如果 `kill` 后端口仍在监听，用 `lsof -a -p <PID> -d cwd` 核对归属，再只结束那个本次启动的进程；不要扩大清理范围。

模拟器上安装 App 会覆盖同包名的旧开发壳；不要卸载或抹掉模拟器，避免清掉其他任务的 Keychain 数据。真机验收结束只需关闭 App，是否保留安装由用户决定。

## 7. 故障诊断

| 症状                                                             | 先查                                                              | 处置                                                                 |
| ---------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| `prepare-ghostty` 下载失败                                       | 网络、代理、GitHub 可达性                                         | 重试；不要手工放入未校验的库                                         |
| Metro 报 `Unable to resolve module @herdbeat/terminals/contract` | 是否在仓库根跑过 `pnpm build`                                     | 先构建 workspace 包，再重启 Metro（`--clear`）                       |
| iOS 首次构建停在 `pod install`                                   | CocoaPods、Xcode 版本、原生工程是否刚生成                         | 保留完整日志；删除本次生成的 `apps/mobile/ios/` 后重试               |
| iOS 真机签名失败                                                 | `xcrun devicectl list devices` 是否 available、Xcode 是否登录团队 | 解锁/信任设备；签名凭据由用户提供，不伪造                            |
| Android 报找不到 SDK/NDK                                         | `ANDROID_HOME`、SDK 36、NDK、CMake 3.22.1                         | 按「前置条件」设置后重跑；不要改仓库提交本机路径                     |
| Android 装完连不上 `127.0.0.1`                                   | `adb reverse --list`                                              | 重新 `adb reverse tcp:$PORT tcp:$PORT`；每次重装后都要做             |
| Android 配对页报「无法配对，请检查环境连接后重试」               | 是否漏了 Companion 端口的 `adb reverse`                           | 加 `adb reverse tcp:$PORT tcp:$PORT` 后重新邀请；不要改成 `10.0.2.2` |
| Android 红屏 `Unable to load script`，日志请求 8081              | debug host 或 Metro 端口不一致                                    | 让 8081 空闲，或在 Dev Settings 把 debug host 指到当前 Metro 端口    |
| Android 报 `Could not find device with name`                     | 是否把 `adb` serial 当成 Expo 设备名                              | 模拟器用 AVD 名，真机用型号；serial 只给 `adb` 命令                  |
| App 停在「正在打开只读终端…」                                    | Metro、Companion 日志、设备能否访问 origin                        | 模拟器确认 127.0.0.1；真机确认 HTTPS 代理和 `HERDBEAT_ORIGIN`        |
| App 显示「终端链接已失效」                                       | 终端是否仍在 core                                                 | 回 Companion 刷新目录，使用新的链接                                  |
| App 反复要求配对                                                 | 邀请是否超过 10 分钟、设备是否被撤销                              | 重新 `pnpm --silent invite`；撤销后必须新邀请                        |
| 点「接管终端」报 409                                             | 另一设备是否持有控制                                              | 在另一端释放或等其结束；不要并发假定成功                             |
| 中文候选没进草稿                                                 | 输入法是否启用、候选是否确认                                      | 先确认候选；按回车只换行，必须点「发送回复」                         |
| 旋转后探针尺寸没变                                               | 是否已接管、等过 150ms 防抖、键盘是否遮挡                         | 重新测量；只读时 PTY 尺寸由 core 持有，不应变化                      |
| Android 返回直接退出                                             | 是否在文本面板内                                                  | 文本面板内才拦截返回；根页面退出属预期                               |
| 推送登记失败                                                     | `eas.json`、APNs/FCM、项目 ID                                     | 配置缺失属于未验证范围，不要用本地替身冒充真机推送                   |

## 8. 质量门与未验证范围

移动端代码改动仍需在仓库根运行统一质量门；它只证明 TS/Web/协议夹具，不证明原生 App：

```sh
pnpm check
```

有真实 core 时可另跑：

```sh
HERDBEAT_TEST_HC="$(command -v hc)" pnpm test
```

以下路径在缺少设备或凭据时必须标为未验证，不得写成通过：

- 没有 Apple 签名团队时的 iOS 真机安装与启动。
- 没有 Android 真机或未授权 USB 调试时的真机安装。
- 没有手机信任的 HTTPS 反向代理时的真机配对和终端连接。
- 没有 APNs/FCM、`eas.json`、`googleServicesFile` 时的后台通知、加密提醒端到端投递和点开跳转。
- 未安装中文输入法时的真实候选交互；可以验证 ASCII 输入，但不能替代中文输入法验收。
- 真机旋转、锁屏/解锁和多设备切换需要两台已配对设备；只有模拟器时写明只用模拟器。
