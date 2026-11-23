---
name: verify-android
description: 在 Android 模拟器 / 真机上验证 apps/mobile 的改动——agent-device 打开会话并读 a11y 树、按 id/ref 点击与输入、截图 / 录屏取证，再补 Android 专有的导航模式、系统返回、logcat。要验 Android 侧改动时用；出包与装机走 `build-apk`，iOS 走 `verify-mobile`。
---

# Verify Android（Sigla 业务层）

和 iOS 同一条 `agent-device` 主循环（`open` → `snapshot -i` → `press`/`fill` → `diff`），差别只在平台参数与 Android 专有的系统交互。**不要手搓 adb 点击**——agent-device 的 a11y 快照比 `uiautomator dump` 省 token，还自带 settle diff 和叠层处理。

## 0. 前提（`doctor` 不再报 adb 缺失 = 完成）

`agent-device` 的 daemon 继承**首次启动时**的 PATH。本机 adb 不在默认 PATH（`~/Library/Android/sdk/platform-tools`），先设好再跑：

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
pnpm exec agent-device doctor      # 应看到 "Android N available"
```

- 已经报 `adb not found in PATH` ⇒ 先 `pkill -f agent-device` 再重跑（daemon 带着旧环境）。
- `doctor` 其它 warning（HarmonyOS / Apple / Vega）与本仓无关。

首次装机走 `build-apk` 或 `pnpm android`；**JS-only 改动不用重装壳**。

## 1. 打开会话（打印快照 = 完成）

```bash
pnpm exec agent-device open pro.sigla.mobile.testnet \
  --platform android --serial emulator-5558 --metro-port 8197 --foreground
```

- `--serial`：`agent-device devices` 里那台；本机常有多台（含别的 pane 的），别连错。
- `--metro-port`：本 worktree 的 metro 端口（每个 worktree 一个）。agent-device 会自己配 host 可达性（含 `adb reverse`）。
- 会话默认按 cwd 生成；同一台设备被别的会话占着会报 `DEVICE_IN_USE`（提示里带占用的 session 名）——`agent-device session list` 查、`agent-device close --session <name>` 释放。多个 worktree 共用一台设备时，各自加 `--session <worktree 名>`。
- `--relaunch`：要从冷启动 / 上一个导航态里脱开时加。
- JS-only 改动：`pnpm exec agent-device metro reload`，**不要**用 adb 重开深链，也不要把 metro `--clear`（冷 bundle 会拖出启动 ANR）。
- App 连不上 dev server：`pnpm exec agent-device metro prepare --project-root apps/mobile --port <port>`。
- 原生模块（Kotlin / gradle / podspec）改了才重编：

  ```bash
  cd apps/mobile/android && ./gradlew :app:assembleDebug
  adb install -r app/build/outputs/apk/debug/app-debug.apk
  ```

  装完 / 切导航模式后 `adb reverse` 会丢，重开一次 `open` 即可。

## 2. 断言与操作（拿到 diff = 完成）

```bash
pnpm exec agent-device snapshot -i                     # 交互节点 + @eN ref
pnpm exec agent-device press id=drawer-trigger-bot --settle
pnpm exec agent-device press '@e3' --settle
pnpm exec agent-device fill id=bot-guest-composer-input "hello" --settle
pnpm exec agent-device scroll down --settle
pnpm exec agent-device back --settle                   # 系统返回 / 返回键
pnpm exec agent-device wait text "Expected" 10000
pnpm exec agent-device is visible id=drawer-panel
pnpm exec agent-device snapshot --diff                 # 只回结构差异
```

- **优先 ref / id / label**；坐标是最后手段（`snapshot -i` 里没有语义目标时）。
- ref 会因界面变动失效：`press` 失败就重新 `snapshot -i`。
- `--settle` 返回「动作 + 静默后的 diff」，比再截一张图省一轮。
- 判「可见 / 状态」用 `is visible` 或 diff；⚠️ 平移隐藏的子树**可能仍在树里**（抽屉关闭时 `drawer-row-*` 也在），别只靠节点存在。
- RN dev 包的 LogBox 叠层：`pnpm exec agent-device react-native dismiss-overlay`。持续告警可能清不掉，那就点它右侧的 ✕ 或避开底部；验证时按 dev-only 噪声排除。

## 3. 取证

```bash
pnpm exec agent-device screenshot /tmp/shot.png        # 1080×2400（设备像素）
pnpm exec agent-device screenshot --crop-on id=drawer-panel /tmp/panel.png
pnpm exec agent-device record start /tmp/journey.mp4
# …操作…
pnpm exec agent-device record stop
pnpm exec agent-device close                            # 收尾必做，释放设备
```

- 会话级证据：`open --save-script [path]`，`close` 时发布录屏。
- 原生日志（agent-device 覆盖不到的）：

  ```bash
  adb logcat -c
  # …操作…
  adb logcat -d | grep -E "drawer-edge|ReactNativeJS" > evidence.log
  ```

## 4. 导航模式与系统手势（Android 专有，agent-device 不覆盖）

三键 / 手势切换：只写 `settings put secure navigation_mode` **不生效**，必须切 overlay；切换会重建 Activity：

```bash
# 三键
adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
adb shell settings put secure navigation_mode 0
# 手势
adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural
adb shell settings put secure navigation_mode 2
```

- 系统返回**是否**被触发：`adb logcat -c` 后操作，再 `adb logcat -d | grep "CoreBackPreview: startBackNavigation"`。
- 需要注入原生手势时：`adb shell input swipe x1 y1 x2 y2 毫秒`；**系统返回手势的起点要贴边（x≤4）**。
- 边缘手势 / 排除带边界：用两个**相邻 y 点**夹（一个开、一个走系统返回），别只测一个点。
- 返回键也可以 `adb shell input keyevent KEYCODE_BACK`；但常规导航断言优先用 `agent-device back --settle`。

## 5. Android 原生模块（新建 / 改动时）

- 模块只经 `expo-modules-core` 拿 RN。**不要**写 `implementation 'com.facebook.react:react-android'`：`native-dependency-admissions` 闸只认 `g:a:v` 字面量，而 RN 本体没有该钉的版本号。确实需要 RN 类时，钉版本并登记 `apps/mobile/dependency-admissions.jsonc`。
- ViewGroup 在 `onInterceptTouchEvent` 拦截后，子树自动收 `ACTION_CANCEL`，RN 触摸随之取消 —— 不需要 `NativeGestureUtil`。
- `expo-module.config.json` 要有 `"platforms": ["apple", "android"]` + android modules 全名；模块自己的 `.gitignore` 补 `!/android/`（`apps/mobile/.gitignore` 的 `android/` 会连模块源码目录一起吞），再忽略 `android/build/`、`android/.gradle/`。
- vitest 不认 `.native` 后缀：组件测试直接 `import "./X.native"`。

## 6. 故障表

| 症状 | 真因 | 处置 |
|---|---|---|
| `adb not found in PATH` / `devices` 为空 | daemon 起在没有 adb 的环境里 | 设好 PATH 后 `pkill -f agent-device` 重跑 |
| App 启动 ANR / `failed to complete startup` | 冷 bundle 60s+，启动被拖过 ANR 阈值 | 先 `metro prepare` 预热；JS-only 不 `--clear`；测试机可 `settings put global hide_error_dialogs 1` |
| 停在 dev launcher / 连不上 localhost | reverse 丢了（装包 / 切导航模式）或端口不对 | 重开 `open`（带 `--metro-port`） |
| 点击没反应 | LogBox 叠层盖住底部 | `react-native dismiss-overlay`，或点 ✕ |
| ref 失效 | 界面已变 | `snapshot -i` 重取 |
| CI gates（或 `pnpm check --only gates`）的架构审计报 gradle 依赖无法解析 | 写了不带版本的三元组 | 见 §5；单跑 `pnpm arch:native-admissions` 秒级复现 |
| 收不到原生日志 | 装的是 release / 非 debuggable 包 | 用 debug APK；日志只在 debuggable 时打印 |
