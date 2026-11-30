# 主流终端默认快捷键与输入边界

研究日期：2026-11-30。面向 SIGO-225；只读官方文档与官方源码，未运行各产品。以下是当日网站及主分支快照，不保证用户已安装的旧版本相同。`⌘`=Command，`⌥`=Option/Alt，`⌃`=Control，`⇧`=Shift；“未核实”不等于没有功能。“可配置”不等于默认已绑定。

## 产品身份与平台

- **iTerm2**：macOS 终端；没有本次可比较的 Windows/Linux 原生默认集。[官网](https://iterm2.com/)
- **Ghostty**：本次核对 macOS/Linux；不把源码里的非 Darwin 分支直接宣称为可用 Windows 产品。[官方仓库](https://github.com/ghostty-org/ghostty)
- **Herdr**：确认为 `herdrdev/herdr-app`，官方 README 自称管理终端与 coding agents 的桌面应用，结构为 space → tab → pane；`herdr-core` 运行终端，关窗口保留进程，关 pane/tab 结束终端。支持 macOS/Linux/Windows。**不是同名 TUI 的按键表**。[官方 README](https://github.com/herdrdev/herdr-app/blob/master/README.md)
- **kitty**：macOS/Linux；kitty “window”通常指 tab 内的终端区域，“OS window”才是系统窗口。[官方概览](https://sw.kovidgoyal.net/kitty/overview/)

## macOS：应用动作默认键

每列来源：iTerm2 [官方菜单源码](https://github.com/gnachman/iTerm2/blob/master/sources/MainMenu/Base.lproj/MainMenu.xib)、[导航文档](https://iterm2.com/documentation-general-usage.html)；Ghostty [Config.zig 的默认绑定初始化](https://github.com/ghostty-org/ghostty/blob/main/src/config/Config.zig)；Herdr [keys.macos.json](https://github.com/herdrdev/herdr-app/blob/master/defaults/keys.macos.json)；kitty [概览默认表](https://sw.kovidgoyal.net/kitty/overview/)、[配置](https://sw.kovidgoyal.net/kitty/conf/)。这些是应用处理的动作，不应全部发送给 PTY。

| 动作 | iTerm2 | Ghostty | Herdr app | kitty |
|---|---|---|---|---|
| 新系统窗口 | ⌘N | ⌘N | 未核实；⌘N **新 space** | ⌘N |
| 新 tab | ⌘T | ⌘T | ⌘T | ⌘T |
| 关闭 | ⌘W 当前会话 | ⌘W 当前 surface；⌘⌥W tab | ⌘W tab；⌘⇧W pane | ⌘W tab；⌘⇧D kitty window |
| 左右分屏 | ⌘D | ⌘D | ⌘D | ⌘Return 新 kitty window；方向由布局控制 |
| 上下分屏 | ⌘⇧D | ⌘⇧D | ⌘⇧D | 可配置 `launch --location=hsplit/vsplit`；不是固定默认方向键 |
| 前/后 tab | ⌘⇧[ / ]，也支持 ⌘←/→ | ⌘⇧[ / ]，⌃⇧Tab / ⌃Tab | ⌘⇧[ / ]，⌃⇧Tab / ⌃Tab | ⌘⇧[ / ]，⌃⇧Tab / ⌃Tab |
| 定位数字 tab | ⌘数字 | ⌘1–8；⌘9 最后一个 | ⌘1–9 | 默认数字键选择 **kitty window**，不要误写为 tab |
| 前/后 pane | ⌘[ / ] | ⌘[ / ] | ⌘[ / ] 是前/后 **agent** | ⌃⇧[ / ] |
| 按方向 pane | ⌘⌥方向键 | ⌘⌥方向键 | ⌘⌥方向键 | 可配置邻接导航，无此通用默认键 |
| pane 放大 | ⌘⇧Return | ⌘⇧Return | ⌘⇧Return | 布局动作可配置 |
| 搜索终端内容 | ⌘F；⌘G/⌘⇧G 后/前结果 | ⌘F | ⌘F | 默认 ⌃⇧H 把 scrollback 交给 pager；不要声称默认 ⌘F 内置搜索 |
| 复制/粘贴 | ⌘C / ⌘V | ⌘C / ⌘V | ⌘C / ⌘V | ⌘C / ⌘V |
| 翻页 | 本次默认键未核实 | ⌘PageUp / PageDown | 无默认 scroll 绑定；有 `terminal.scroll` | ⌘PageUp / PageDown |
| 顶/底 | 本次默认键未核实 | ⌘Home / End | 同上 | ⌘Home / End |
| 字号增/减/复原 | ⌘+ / − / 0 | ⌘+ / − / 0 | ⌘+ / − / 0 是 **app.zoom**，不应等同纯终端字号 | ⌘+ / − / 0 |
| 清屏/历史 | ⌘K 清 buffer；⌘⇧K 只清 scrollback | ⌘K `clear_screen`（正常屏可执行时） | 默认键表未绑定，不能拿 ⌃L 当应用清历史 | ⌘K 清至光标；⌘⌥K 只清历史；⌃⇧Delete / ⌘⌥R 重置 |
| 设置 | ⌘, | ⌘, 打开配置；⌘⇧, 重载 | ⌘, | ⌘, 编辑配置；⌃⌘, 重载 |
| 命令面板 | 未在官方菜单/整页文档核实同类默认面板 | ⌘⇧P | ⌘⇧P；⌘P 是 picker | ⌃⇧F3 |

kitty 命令面板同时展示有键和无键动作，不能把面板中列出的动作视为默认已绑定。[官方命令面板](https://sw.kovidgoyal.net/kitty/kittens/command-palette/)

## Windows / Linux 差异

- **Ghostty Linux**：新窗口/tab `Ctrl+Shift+N/T`；分屏向右/下 `Ctrl+Shift+O/E`；pane 导航 `Ctrl+Alt+方向键`；tab `Ctrl+Tab`、`Ctrl+Shift+Tab`；复制/粘贴 `Ctrl+Shift+C/V`；搜索 `Ctrl+Shift+F`；滚动 `Shift+PageUp/PageDown/Home/End`；字号 `Ctrl++/−/0`；面板 `Ctrl+Shift+P`；打开/重载配置 `Ctrl+,` / `Ctrl+Shift+,`。上述并非简单将所有 ⌘ 改 Ctrl。[默认源码](https://github.com/ghostty-org/ghostty/blob/main/src/config/Config.zig)
- **Herdr Linux/Windows**：新 space/tab `Ctrl+Shift+N/T`；分屏 `Ctrl+Shift+O/E`；关 tab/pane `Ctrl+Shift+W/X`；导航 pane `Alt+H/J/K/L`、`Alt+Left/Right`；切 tab `Ctrl+Tab`、`Ctrl+Shift+Tab`；选 tab `Ctrl+1–9`，选 space `Alt+1–9`；复制/粘贴 `Ctrl+Shift+C/V`；搜索 `Ctrl+Shift+F`；面板 `Ctrl+Shift+P`，设置 `Ctrl+,`。macOS 使用独立默认键文件，不能机械替换修饰键。[通用默认键](https://github.com/herdrdev/herdr-app/blob/master/defaults/keys.json)
- **kitty Linux**：新 OS window `Ctrl+Shift+N`、新 kitty window `Ctrl+Shift+Enter`、新 tab `Ctrl+Shift+T`；关 tab `Ctrl+Shift+Q`；下一 tab `Ctrl+Shift+Right`；复制/粘贴 `Ctrl+Shift+C/V`；滚动 `Ctrl+Shift+Up/Down/PageUp/PageDown/Home/End`；字号 `Ctrl+Shift+Equal/Minus/Backspace`；配置 `Ctrl+Shift+F2`，面板 `Ctrl+Shift+F3`。macOS 保留这些通用绑定并增加 ⌘ 别名；没有本次可比的原生 Windows 默认集。[官方概览](https://sw.kovidgoyal.net/kitty/overview/)

## 终端输入、Option 与协议

1. **Ctrl 字母优先保留给程序。** Herdr 官方明确列出 `Ctrl+C/D/L/R/W/A/E/U/K/Z/[` 为终端程序依赖的键；Windows `Ctrl+Alt` 还可能是 AltGr。不能为了应用导航抢占整组。`Ctrl+L` 是发送给程序的输入，不可当成通用“清除终端历史”动作。[Herdr 按键规则](https://github.com/herdrdev/herdr-app/blob/master/defaults/AGENTS.md#keys-keysjson)
2. **Option 不存在跨产品统一默认。** Ghostty 当日文档：未设 `macos-option-as-alt` 时随布局决定，U.S. Standard / U.S. International 默认 true，其他默认 false；可设 true/false/left/right。这与旧版“始终默认 false”的说法不同。[配置参考](https://ghostty.org/docs/config/reference#macos-option-as-alt)
3. **Herdr macOS** 保留 Option 的布局字符和 dead-key 组合，但显式把 `Option+←/→` 映射为 `ESC b/f`，`Option+Backspace` 发 `0x17`；`Cmd+←/→/Backspace` 发 `0x01/0x05/0x15`。因此“按应用修饰键”也可能最终是终端输入，而不是 UI 操作。[macOS 默认键](https://github.com/herdrdev/herdr-app/blob/master/defaults/keys.macos.json)、[输入规则](https://github.com/herdrdev/herdr-app/blob/master/defaults/AGENTS.md#keys-keysjson)
4. **iTerm2** 可在 Profile → Keys 分别配置左右 Option 的行为（Normal / Meta / Esc+），也支持全局修饰键重映射；本次没有固定版本实机证明其所有默认 profile 状态，不把用户配置示例当默认。[官方 Keys 文档](https://iterm2.com/documentation-preferences-profiles-keys.html)
5. **kitty keyboard protocol** 是终端程序主动协商的事件编码，解决传统编码的键位歧义，可请求事件种类/修饰键等信息；它不是应用快捷键集合，应用层先消费的键不能靠协议自动“穿透”。Herdr 明确说明遵守程序协商的 Kitty 模式（含 Windows）。[协议](https://sw.kovidgoyal.net/kitty/keyboard-protocol/)、[Herdr 规则](https://github.com/herdrdev/herdr-app/blob/master/defaults/AGENTS.md#keys-keysjson)
6. **kitty Option 默认**：`macos_option_as_alt=no`，按 macOS 原生方式输入 Unicode；可改 left/right/both。kitty 自己的 Option/Alt 绑定仍优先于发给程序。当前源码还绑定 ⌘K 清至光标、⌘⌥K 清历史、⌘L 清上一条命令，不能只引用概览页的 reset 行。[默认定义](https://github.com/kovidgoyal/kitty/blob/master/kitty/options/definition.py)
7. **可配置与消费边界**：Ghostty 的 `keybind` 默认消费匹配输入，可用 `unconsumed:` 继续送给终端，`performable:` 让不可执行动作放行。Herdr 可给键绑定 `terminal`，显式交还程序。不要把“有快捷键”建模为所有焦点/终端模式下都抢键。[Ghostty keybind](https://ghostty.org/docs/config/keybind)、[Herdr 规则](https://github.com/herdrdev/herdr-app/blob/master/defaults/AGENTS.md#keys-keysjson)

## 给 Sigo 的研究判断（推论，非实现决定）

- macOS 可借鉴共同习惯：⌘T、⌘D/⌘⇧D、⌘⌥方向键、⌘F、⌘C/V、⌘,、⌘⇧P；但 ⌘N 的 space/窗口语义、⌘[ ] 的 pane/agent 语义和字号/整体缩放需要先定名。
- Windows/Linux 单独维护动作映射，保留 Ctrl 字母输入、AltGr、布局字符和 IME；浏览器宿主还须另查浏览器保留键，桌面终端默认不能直接照搬。
- 清屏、清历史、reset、滚动视口、向程序发按键应是不同动作；帮助页应显示当前平台、当前绑定及消费条件。

## 未验证边界

未做产品安装与按键实测；未穷举非 US 布局和 IME；未核实各产品发布版与 main/master 的差异；iTerm2 翻页默认、同类命令面板默认、Herdr 新系统窗口动作未核实。Ghostty/kitty 在 Windows 的第三方移植不纳入原生默认比较。后续如需“当前发行版默认”承诺，应固定 release/tag 并实测，不以滚动主分支代替。
