# 截屏 / 录屏保护与剪贴板

## 1. 覆盖面

所有会显示或接收秘密的界面都是原生 view，保护挂在 view 自身上，不依赖 JS：

| View | 用途 | 挂载点 |
|---|---|---|
| `MnemonicDisplayView` | 手抄备份、导出助记词、导出私钥（16 格 × 4 位） | `ManualBackupFlow.tsx`，被 `BackupWalletScreen` / `ExportSecretScreen` / `DeleteWalletScreen` 复用 |
| `MnemonicVerifyView` | 3 处抽查（候选词点选，不弹键盘） | 同上 |
| `SecretInputView` | 导入助记词或私钥 | `ImportWalletScreen.tsx` |
| `PasswordInputView` | 云备份密码 | `CloudBackupFlow.tsx`、`RestoreCloudBackupScreen.tsx`、`backup-password/`（验证 / 修改 / 重置，SIGLA-1552） |
| 原生签名确认面（ADR-0178） | 本地钱包全部 master 签名的整屏确认 | 原生自己呈现：iOS `IOS/SigningConfirmationWindow.swift`（独立 `UIWindow`，内容挂在 `SecureContainerView` 下）/ Android `AND/SigningConfirmationActivity.kt`（Activity 窗口常驻 `FLAG_SECURE` + `filterTouchesWhenObscured`，确认键另拒 `FLAG_WINDOW_IS_PARTIALLY_OBSCURED`，API 31+ `setHideOverlayWindows(true)`）。JS 不挂载、不能遮挡。源码形态守卫：`KV/scripts/confirmation-surface.test.mjs`「防截屏 / 防覆盖在 Activity 上」（SIGLA-1503）；iOS 无对应断言 |

## 2. 实现

**iOS**（`IOS/SecureContainerView.swift`）

- 内容托管在 `UITextField(isSecureTextEntry = true)` 的画布子视图里。系统截屏、录屏、AirPlay 镜像、App 切换器快照都会把这一层渲染成空白。
- 回退路径：拿不到画布时，订阅 `UIScreen.capturedDidChangeNotification`，在录屏或镜像时隐藏内容。这条路径**拦不住截屏**（L-2）。
- `MnemonicDisplayView`、`MnemonicVerifyView`、`SecretInputView` 都用这个容器。`PasswordInputView` 靠两个 `isSecureTextEntry` 输入框自身的遮挡。

**Android**（`AND/SecureWindow.kt`）

- 四个 view 在 attach 时给当前 Activity 窗口加 `FLAG_SECURE`，detach 时摘掉，按窗口做引用计数。
- 效果覆盖整个窗口：截屏、录屏、投屏、最近任务缩略图都是黑的。只在这些 view 挂载期间生效。

**剪贴板与输入面（两端）**

- 展示 view 没有复制入口：iOS 用 `UILabel` / `UIButton`；Android `setTextIsSelectable(false)`、`isLongClickable = false`。
- 输入框的编辑菜单只保留「粘贴」：iOS `PasteOnlyTextView`；Android 的 ActionMode 只留 `android.R.id.paste`。
- 输入框关闭了联想、自动纠错、拼写检查、自动填充和内容捕获。Android 另设 `IME_FLAG_NO_PERSONALIZED_LEARNING`。iOS 另关 inline prediction（17+）和 Writing Tools（18+）。

## 3. 实测证据

| 平台 | 环境 | 方法 | 结果 | 证据 |
|---|---|---|---|---|
| Android | 模拟器 Medium Phone API 36（arm64），Debug 包，2026-10-18 | 显示助记词界面时分别用 `adb exec-out screencap -p` 和 `agent-device screenshot` 截图 | ✅ **两张都是全黑**（原图 15,580 B，只有 4 种字节值）；3 处抽查界面、云备份密码界面、生物识别弹窗同样是黑的；升级 Rust 核心后的第二轮复测结果相同（像素极值 0,0） | `evidence/android/12-mnemonic-adb.jpg`、`evidence/android/40-cloud-password.jpg`；升级核心后复测：`evidence/android/round2/09-mnemonic-secure.jpg`、`evidence/android/round2/10-verify.jpg` |
| Android | 同上 | 进出助记词界面后执行 `agent-device clipboard read` | ✅ 剪贴板为空 | [qa-evidence.md](./qa-evidence.md) Android Flow 1 |
| iOS | 模拟器 iPhone 17（iOS 26.5） | — | ⚠️ **模拟器上无法判定**：`simctl io screenshot`、`recordVideo` 和 agent-device 读的都是模拟器原始帧缓冲，绕过了安全层，所以「拍到了」不说明防护失效。菜单 Device → Trigger Screenshot 经 osascript 触发后，相册里没有新图（SIGLA-1483 实测） | — |
| iOS | 真机 | 系统截屏、控制中心录屏、App 切换器 | ⏳ **未测**：本次 QA 时真机不可用，归 L-13 | — |
| Android | 模拟机 API 36，2026-10-18（SIGLA-1503） | 原生签名确认面亮着时 `adb screencap` | ✅ 整屏黑图（只有系统状态栏）；字段证据改用 uiautomator a11y 树文本 | SIGLA-1503 证据 comment |
| iOS | 模拟器（SIGLA-1502） | 原生签名确认面 | ⚠️ 同上，模拟器判不了 `SecureContainerView` | — |
| 两端 | 真机 | 确认面截屏 / 录屏 / 投屏 / 最近任务缩略图；Android 第三方悬浮窗覆盖时点击无效 | ⏳ **未测**，归 L-13 ⑥⑦ / SIGLA-1506 | — |

QA 期间所有包含助记词的画面都没有留存：iOS 的抽查失败页截图当场删除，助记词展示页一张都没截；Android 的截图本身就是黑的。

## 4. 有意不防的面

- **无障碍树**：每格读作 `"<n>. <word>"`，这样读屏用户也能抄写。代价是 Android 上的恶意无障碍服务可以读到这些词（L-9）。iOS QA 中，agent-device 的 a11y 快照里也能看到抽查答案的单词（`cell` 节点），与本条同源。
- **剪贴板**：用户自己粘贴进来的秘密仍留在系统剪贴板，App 不主动清理（L-10）。
- **App 切换器**：已由隐私遮罩覆盖（SIGLA-1494，L-6 已关闭）——iOS 离开前台即原生盖启动屏窗口，Android API 33+ 不截最近任务快照、更低版本盖品牌遮罩；普通截图不受影响（不开全局 `FLAG_SECURE`）。
