# Android 构建与设备差异

从 [verify-mobile](../SKILL.md) 进入；常规点击、输入、返回、截图使用 agent-device，adb 用于构建连接和系统层证据。

## 前置条件与设备

JDK、SDK、NDK 和 CMake 版本以当前 Expo 工程及构建输出为准。先检查 `java -version`、`adb version`。本机 SDK 路径要先核实，例如：

```sh
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
adb devices -l
emulator -list-avds
```

工具在首次启动 daemon 时继承 PATH。报 adb 缺失时先检查环境与 daemon 归属；共享 daemon 可能持有别人的会话，不能批量杀掉重启。归属不清时记录阻塞。

多设备操作始终指定 `adb -s <serial>`，agent-device 使用 `--serial <serial>`。构建前检查会话占用；同包名 App 的安装会覆盖设备上的旧壳，Metro 端口不同不能隔离它。

```sh
emulator -avd <本轮选定的 AVD> &
adb -s <serial> wait-for-device
pnpm --filter @sigo/mobile android --device "<Expo 认识的设备名>" --port <Metro 端口>
```

Expo 的设备名不等于 adb serial：模拟器用 `adb -s <serial> emu avd name` 的 AVD 名，真机用 Expo 列出的设备名。只启动选定的设备，不默认取第一台。真机需 USB 调试授权，服务需手机可达的可信 HTTPS。

## 服务与 Metro

模拟器账号服务使用 `http://127.0.0.1:<服务端口>`，为系统登录浏览器和 App 映射本轮服务端口。先记录已有 reverse，只新增自己的映射：

```sh
adb -s <serial> reverse --list
adb -s <serial> reverse tcp:<服务端口> tcp:<服务端口>
adb -s <serial> reverse tcp:<Metro 端口> tcp:<Metro 端口>
```

构建和 agent-device 的 `open --metro-port` 指向同一 Metro。debug APK 仍连 8081 时，打开 Dev Settings，把 Debug server host & port for device 设为 `127.0.0.1:<Metro 端口>`，再重载。需要原生诊断时可用 `adb -s <serial> shell input keyevent 82` 打开开发菜单。

安装 App 或切换导航模式后重新核对 reverse。连不上时先查服务、端口与 bundle 归属；JS-only 用 `metro reload`，有明确缓存问题才重启本轮 Metro 并清缓存。

Chrome 首次条款由大佬确认。仅缺系统浏览器初始配置时记录具体阻塞，不把它当成 App 缺陷。

## 系统返回与导航模式

文本面板内用 `pnpm exec agent-device back --session "$DEVICE_SESSION" --settle`，确认面板关闭、终端仍在且探针没有新增输入。后续返回按当前导航层级逐层检查，不预设“再按一次必定退出”；到根页面时才验系统退出行为。

根页面返回退出 App 后，用 `adb -s <serial> shell monkey -p sh.sigo.app -c android.intent.category.LAUNCHER 1` 重开，核对登录状态、上次终端链接、终端画面和未发送草稿都恢复。恢复后不预设已获得输入权，输入和尺寸仍以探针为准。

只有验收项涉及导航模式或边缘手势时才切换模式。先记录当前 overlay、`navigation_mode` 和旋转设置，结束恢复原值。模式切换会重建 Activity；只改 `navigation_mode` 不足以切换系统导航栏：

```sh
adb -s <serial> shell cmd overlay list
adb -s <serial> shell settings get secure navigation_mode
adb -s <serial> shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
adb -s <serial> shell settings put secure navigation_mode 0
# 手势模式使用 com.android.internal.systemui.navbar.gestural，navigation_mode 为 2
```

原生手势超出语义节点能力时，可定向用 adb swipe；先记录屏幕与坐标，边缘返回起点贴边，并用相邻点核对手势边界。普通导航仍用 agent-device。

## 旋转、日志与清理

```sh
adb -s <serial> shell settings get system accelerometer_rotation
adb -s <serial> shell settings get system user_rotation
adb -s <serial> shell settings put system accelerometer_rotation 0
adb -s <serial> shell settings put system user_rotation 1
adb -s <serial> logcat -d -v threadtime > "$EVIDENCE/android-logcat.txt"
```

把本轮操作时间和 App PID 写进日志记录，过滤分析相关进程；共享设备不先清空全局 logcat。截图与录屏用主 skill 的命令。

关闭本轮 agent-device 会话后，只删除本轮新增的 reverse 映射，恢复记录的旋转和导航模式原值。仅当模拟器由本轮启动时执行 `adb -s <serial> emu kill`。不卸载 App，不结束其他任务的 Metro。

## 常见故障

| 症状                                        | 先查                               | 处置                                                       |
| ------------------------------------------- | ---------------------------------- | ---------------------------------------------------------- |
| 报找不到 SDK / NDK                          | `ANDROID_HOME`、构建输出里的缺件   | 按前置条件补齐后重跑；不改仓库提交本机路径                 |
| 装完连不上 `127.0.0.1`                      | `adb reverse --list`               | 重新映射服务端口；每次重装后都要做                         |
| 红屏 `Unable to load script`，日志请求 8081 | debug host 或 Metro 端口不一致     | 让 8081 空闲，或在 Dev Settings 把 debug host 指到当前端口 |
| 报 `Could not find device with name`        | 是否把 adb serial 当成 Expo 设备名 | 模拟器用 AVD 名，真机用型号；serial 只给 `adb` 命令        |
| 系统返回直接退出 App                        | 是否在文本面板内                   | 文本面板内才拦截返回；根页面退出属预期                     |
