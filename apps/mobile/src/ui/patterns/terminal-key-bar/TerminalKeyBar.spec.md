---
component: apps/mobile/src/ui/patterns/terminal-key-bar/TerminalKeyBar.tsx#TerminalKeyBar
---

# TerminalKeyBar 终端按键栏（iOS）

手机终端页底部胶囊输入栏上方的可展开按键栏，按画板 [IOSTerminal](../../../../../../docs/design/IOSTerminal.dc.html) 的 `mode=control` 实现，设计决策 [0015](../../../../../../docs/design/decisions/0015-mobile-terminal-input-bar.md)。按下键面即把真实终端字节交给调用方，由终端页负责隐式接管和发送。

## 结构

- 根：横向两栏，垂直居中，间距 8。左侧是玻璃胶囊按键栏，右侧是 50 × 50 的玻璃圆形回车键。
- 按键栏：高 84，圆角胶囊，0.5 的 `line-glass` 细线，左右内边距 8；上下两行——第一行 36 高的 6 个键面和方向控制，第二行是 44 高的整行分页按钮（3 个圆点 + 右箭头）。
- 键面：36 高、最小 36 宽，等宽字体；普通键 `fill-key` 底，按下 / 修饰锁 `fill-key-active` 底；按下命中区经 `hitSlopFor(36)` 补到 44。
- 方向控制：36 圆，`fill-key` 底，四向箭头图标；点按边缘或按住拖动发送方向键，命中区经 `hitSlopFor(36)` 补到 44，拖动时 `fill-key-active` 底。
- 分页按钮：整行 44 高，圆点表示当前页，右侧小箭头提示可点；点一下切到下一页。
- 回车键：50 圆，玻璃背板，`accent` 色的返回箭头图标。

## 变体

- iOS 画板的 `mode=control` 是展开态；`mode=observe` 在输入栏里显示「显示终端按键」，按下只展开，不发送也不接管。
- Android 使用同一组件；玻璃背板退化为 `surface-float` 实色。

## 状态

- `mode`：observe / control
- `disabled`：false / true
- `modes.applicationCursorKeys`：false / true（DECCKM，应用光标键）
- `modes.kittyKeyboardFlags`：0 / 非 0（kitty 键盘协议）

`disabled` 时所有键面和回车键置灰且不发送；方向控制仍可朗读但不响应。修饰键点亮后，下一个键面或方向键会带着修饰发送并自动松开；切页、收起、App 退到后台都会清掉修饰和按住重复。

## Props 对应

| 画板    | 代码       | 说明                                                               |
| ------- | ---------- | ------------------------------------------------------------------ |
| `mode`  | —          | 展开与否由终端页的 `keysExpanded` 决定；本组件只画展开态           |
| `keys`  | 内置三页   | 画板只画第 1 页 5 个键；本组件按「3 页 · 18 键」补出控制键和符号页 |
| `glyph` | `glyph`    | 键面字形                                                           |
| `press` | `onKeys`   | 按下后把编码好的终端字节交给调用方                                 |
| `theme` | 主题 token | 深 / 浅色由 `useThemeColors` 和 NativeWind token 自动切换          |

代码另有 `disabled`：没有输入权或尺寸未就绪时置灰。

## Token

- `fill-key`：键面与方向控制底
- `fill-key-active`：按下、修饰锁、分页未选中圆点
- `fg`：键面文字与方向图标
- `fg-muted`：分页当前圆点
- `line-glass`：按键栏与回车键描边
- `surface-float`：Android / iOS 26 以下的玻璃退化底
- `accent`：回车图标
- `font-mono`：键面文字

## 可访问语义

- 按键栏是 `toolbar`，读屏名「终端按键，第 N 页，共 3 页」；分页行是一个 44 高的真实按钮，读屏名写「终端按键第 N 页，共 3 页，点按切换到第 N+1 页」。
- 每个键面是 `button`，读屏名写动作（「发送 esc」「发送 Tab」「发送 Control C」「发送退格」）；修饰键读屏名「Ctrl 修饰键」「Alt 修饰键」，点亮时 `selected`。
- 方向控制是 `button`，读屏名「方向键」，并提供上 / 下 / 左 / 右四个访问动作；提示「点按边缘或按住拖动」。
- 回车键是独立的 `button`，读屏名「回车」。

## 禁止

- 不直接发送网络请求、不判断接管代次；只把字节交给调用方。
- 不缓存断线期间的按键，不在恢复后自动重放。
- 不推断 TUI 选项，不高亮任何选项。
- 不写字面色值；图标用 SVG / 字体图标，不写 emoji。

## 偏差

- 画板第 1 页只有 5 个键面（esc / ctrl / alt / tab / ⇧tab），本组件加退格凑满每页 6 个、共 18 键；第 2 页控制键和第 3 页符号页没有画板，由本票按常用终端输入补全（SIGO-206）。
- 键面用组件库 `KeyCap` 的 `fill-key` 底色，画板是透明键面；方向控制和回车沿用画板的玻璃材质（SIGO-206）。
- 按键栏高 84（画板 50），分页行 44 高并多一个右箭头，换取分页按钮的真实 44pt 命中区；方向键与分页都满足 `MIN_HIT_TARGET`（SIGO-206）。
