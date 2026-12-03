<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · 终端视口（TerminalViewport）

- 源码：[TerminalViewport.dc.html](../TerminalViewport.dc.html)
- 源码哈希：`sha256:6a1000cf442534df`
- 页面标题：组件 · 终端视口
- 分组：共享组件
- 预览尺寸：720 × 360
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `state` | 枚举 | latest / history / fit / original / fullscreen | "history" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| state=latest / history / fit / original / fullscreen | desktop | partial | 9 |
| state=latest / history / fit / original / fullscreen | web | partial | 9 |

状态截图（运行 `pnpm design:render TerminalViewport` 生成到 `docs/design/export/TerminalViewport/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| state=latest | dark | `TerminalViewport/state-latest.dark.png` |
| state=latest | light | `TerminalViewport/state-latest.light.png` |
| state=history | dark | `TerminalViewport/state-history.dark.png` |
| state=history | light | `TerminalViewport/state-history.light.png` |
| state=fit | dark | `TerminalViewport/state-fit.dark.png` |
| state=fit | light | `TerminalViewport/state-fit.light.png` |
| state=original | dark | `TerminalViewport/state-original.dark.png` |
| state=original | light | `TerminalViewport/state-original.light.png` |
| state=fullscreen | dark | `TerminalViewport/state-fullscreen.dark.png` |
| state=fullscreen | light | `TerminalViewport/state-fullscreen.light.png` |

## 共享组件

不引用共享组件。

## Token

`--elevation-rest`、`--fg`、`--fg-subtle`、`--fg-terminal`、`--font-mono`、`--font-sans`、`--line-hair`、`--radius-container`、`--surface-card`、`--surface-float`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“终端视口”
  - div role=“region” aria-label=“终端画面”
    - pre “{{screen}}”
  - 若 `{{reviewing}}`
    - button type=“button” “回到最新”
  - 若 `{{showMode}}`
    - button aria-pressed=“{{original}}” type=“button” title=“只调整本地显示，不改变终端尺寸；Shift＋滚轮平移画面” “{{modeLabel}}”

## 文案

### 模板

- “终端视口”
- “终端画面”
- “回到最新”
- “只调整本地显示，不改变终端尺寸；Shift＋滚轮平移画面”

### 脚本（默认数据与按状态切换的文案）

- “HISTORY-”
- “完整画面”
- “原字号”
