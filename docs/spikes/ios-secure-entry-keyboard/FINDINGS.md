# iOS secure entry 能否挡第三方键盘（SIGLA-1494 spike）

日期：2026-10-18 · 结论先行：**方案 (b)**。`UITextView` 要**一直**保持 `isSecureTextEntry = true`，显示 / 隐藏自己做遮罩。用「关掉 `isSecureTextEntry`」来实现「显示明文」的话，关掉之后第三方键盘会回来。

落地：`apps/mobile/modules/sigla-key-vault/ios/SecretInputView.swift`（SIGLA-1494）；裁定见 `contexts/wallet/CONTEXT.md`「密钥金库」。

## 问题

助记词 / 私钥输入框是原生多行 `UITextView`。要它永远不弹第三方 custom keyboard extension，同时保留显示 / 隐藏切换。需要确认：

1. `UITextField` secure 能不能挡住 custom keyboard（对照机制）
2. `UITextField` secure 切到 false 以后（focused 时切，以及 resign 后再 focus）还挡不挡
3. `UITextView` secure 挡不挡；文字会不会被遮成圆点；输入 / 粘贴能不能用；refocus 后再输入会不会清空旧文本
4. `UITextView` secure 切到 false 以后还挡不挡
5. 对照组：普通 `UITextView` 必须弹出 custom keyboard，否则实验无效

## 环境

- Xcode 26.6 (17F113)，iOS Simulator runtime iOS 26.5 (23F77)，新建的专用 `iPhone 17` 模拟器，跑完已删除
- 宿主 `ConnectHardwareKeyboard` 本来就是 0，没有改动；在该模拟器里把 `HardwareKeyboardLastSeen` 设成 false

## 方法

- 用 xcodegen 建一个 UIKit host app，加一个 Custom Keyboard extension（`dev.spike.kbhost.kb`）。键盘就是一整块红底，中间大字 `CUSTOM KB`。
- 不走 Settings UI 启用键盘，直接写偏好后重启模拟器：`simctl spawn <udid> defaults write .GlobalPreferences AppleKeyboards -array dev.spike.kbhost.kb "en_US@sw=QWERTY;hw=Automatic"`，同时写 `com.apple.keyboard.preferences` 的 `KeyboardLastUsed` / `KeyboardsCurrentAndNext`。
- 每次启动用 launch argument 选场景，各步骤串行执行，每步结束后间隔 1.5 s 打一行日志：
  `s1 focus → s2 type "X" → s3 paste → s4 resign → s5 refocus → s6 type "Y" → s7 toggle off(focused) → s8 type "Z" → s9 resign → s10 refocus → s10b focus 另一个普通 UITextView → s10c 回焦本字段 → s11 toggle on(focused) → s12 resign → s13 refocus`
- 输入走 `UIKeyboardImpl.activeInstance addInputString:`（spike 专用私有 API，和系统键盘按键同一条路径，会触发 secure 字段的 clear-on-edit）。粘贴用 `paste(nil)`，剪贴板内容是 `PASTED`。
- 判定以截图为准：红块 = custom keyboard，QWERTY = 系统键盘。日志另记 `textInputMode` 的 `identifier`（KVC），与截图一致。脚本每读到一行日志就 `simctl io screenshot`。
- 场景：`tv_plain` · `tf_secure` · `tv_secure` · `tv_secure_reload`（toggle 后调 `reloadInputViews()`）· `tf_secure_reload` · `tv_secure_offbeforefocus`（创建时 secure，首次 focus 前改成 false）

## 结果

截图文件名 `<scenario>_<step>.png`，留在 spike scratch 目录，未入库。

| # | 场景 / 步骤 | 键盘 | 遮罩 | 备注 |
|---|---|---|---|---|
| 5 | `tv_plain` s1/s5 | **CUSTOM KB** | 否 | 对照组成立，实验有效 |
| 1 | `tf_secure` s1 focus | 系统，挡住 | 圆点 | |
| 1 | `tf_secure` s2 / s6 type | 系统 | 圆点 | **会清空**：首次输入后 `"abandon ability"` 变 `"X"`；refocus 后再输入，`"XPASTED"` 变 `"Y"` |
| 2 | `tf_secure` s7 toggle off (focused) | 系统，仍挡住 | 明文 | 当前这次编辑里不换键盘 |
| 2 | `tf_secure` s10 resign 后 refocus 同一字段 | 系统 | 明文 | 只是没被换回来，不算挡住，见下一行 |
| 2 | `tf_secure` s10b 焦点去别的字段 → s10c 回到本字段 | **CUSTOM KB** | 明文 | **不挡** |
| 2 | `tf_secure` s11 toggle on (focused) | 系统 | 圆点 | `UITextField` 切成 secure 时当场换成系统键盘 |
| 3 | `tv_secure` s1 focus | 系统，挡住 | **否，明文** | 系统键盘上方出现 Passwords 条，没有地球键 |
| 3 | `tv_secure` s2 type / s3 paste | 系统 | 明文 | 正常输入和粘贴：`abandon abilityXPASTED` |
| 3 | `tv_secure` s5 refocus + s6 type | 系统 | 明文 | **不清空**，结果 `…XPASTEDY` |
| 4 | `tv_secure` s7 toggle off (focused) | 系统 | 明文 | 当前这次编辑里不换键盘 |
| 4 | `tv_secure` s10 refocus 同一字段 | 系统 | 明文 | 只是没被换回来，同上 |
| 4 | `tv_secure` s10b → s10c 回到本字段 | **CUSTOM KB** | 明文 | **不挡** |
| 4' | `tv_secure` s11 toggle on (focused)，**没调** reload | **CUSTOM KB 还在** | 明文 | ⚠️ `UITextView` 切回 secure 不会自己换键盘；到 s13 refocus 才换成系统键盘 |
| 4' | `tv_secure_reload` s11 toggle on + `reloadInputViews()` | 系统 | 明文 | 调一次 reload 当场换掉 |
| 3' | `tv_secure_offbeforefocus` s1 | **CUSTOM KB** | 否 | 只看 focus 当下的 trait |

观察：

- 系统**按 focus 当下的** `isSecureTextEntry` 决定键盘。secure 只是把 custom keyboard「暂时换掉」，trait 一旦变成 false，焦点下一次从别的输入对象切回来，custom keyboard 就回来了。同一字段 resign 再 refocus 没换回来，依赖时序和实现，**不能当防线**。
- `UITextView` 设 secure 后**不遮罩文本**，refocus 后输入**不清空**，输入和粘贴都正常。文档说 copy 会被禁用，本 spike 没测 copy 菜单。
- `UITextView` 在 focused 状态下从 false 切到 true 不会立即换键盘，要调 `reloadInputViews()`；`UITextField` 会自动换。

## 文档原文

- App Extension Programming Guide › Custom Keyboard（<https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/CustomKeyboard.html>）：
  > "There are certain text input objects that your custom keyboard is not eligible to type into. First is any secure text input object. Such an object is defined by its `secureTextEntry` property being set to `YES` and is distinguished by presenting typed characters as dots."
  > "When a user taps in a secure text input object, the system temporarily replaces your custom keyboard with the system keyboard. When the user then taps in a nonsecure text input object, your keyboard automatically resumes."
  > "An app developer can elect to reject the use of all custom keyboards in their app. … Such an app employs the `application:shouldAllowExtensionPointIdentifier:` method from the `UIApplicationDelegate` protocol (returning a value of `NO`), and thereby always uses the system keyboard."
- `UITextInputTraits.isSecureTextEntry`（<https://developer.apple.com/documentation/uikit/uitextinputtraits/issecuretextentry>）：
  > "Setting this property to true in any view that conforms to UITextInputTraits disables the user's ability to copy the text in the view and, in some cases, also disables the user's ability to record and broadcast the text in the view."
  > "Setting this property to true in a UITextField object additionally enables a password-style experience, in which the text being entered is obscured."

  第二句说明只有 `UITextField` 遮罩文本，与实测 `UITextView` 显示明文一致。
- `UIApplicationDelegate.application(_:shouldAllowExtensionPointIdentifier:)`（<https://developer.apple.com/documentation/uikit/uiapplicationdelegate/application(_:shouldallowextensionpointidentifier:)>）：
  > "You can implement this method to reject a specified type of app extension, based on its extension point identifier, from use in your app."
  > "In iOS 8.0, the only type of app extension you can reject is the custom keyboard."

## 结论

- **(a) 关掉 `isSecureTextEntry` 实现「显示」：证伪。** trait 变 false 后，用户切到别的字段再回来，custom keyboard 就回来了，明文助记词暴露给第三方键盘。
- **(b) `UITextView` 永久 `isSecureTextEntry = true`，显示 / 隐藏自己遮罩：实测可行。** secure `UITextView` 每次 focus 都用系统键盘，包括从 custom keyboard 字段切过来（s13）。它本来就不遮罩、不清空，输入和粘贴正常，所以「显示」直接显示原文，「隐藏」自己画遮罩。代价是 copy 被禁用，对助记词输入正合适。
- 如果实现上要在 focused 状态下改 trait，改完必须调 `reloadInputViews()`。
- App 级兜底是 `application(_:shouldAllowExtensionPointIdentifier:)` 对 `.keyboard` 返回 false，影响全 App 输入（中日韩第三方输入法用户），本票不采用。
- 局限：只在模拟器上验证，没上真机；输入走私有 API 模拟；没覆盖 RN 层包装。
