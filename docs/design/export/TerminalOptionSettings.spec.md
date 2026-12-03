<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 终端 Option 设置（TerminalOptionSettings）

- 源码：[TerminalOptionSettings.dc.html](../TerminalOptionSettings.dc.html)
- 源码哈希：`sha256:d7ccbc380aee8fbd`
- 页面标题：终端 Option 设置
- 分组：Desktop / Web
- 预览尺寸：720 × 340
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `state` | 枚举 | native / leftAlt / rightAlt / bothAlt / limited / limitedWithSavedSide | "native" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| state=native / leftAlt / rightAlt / bothAlt / limited / limitedWithSavedSide | desktop | partial | 1 |
| state=native / leftAlt / rightAlt / bothAlt / limited / limitedWithSavedSide | web | partial | 1 |

状态截图（运行 `pnpm design:render TerminalOptionSettings` 生成到 `docs/design/export/TerminalOptionSettings/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| state=native | dark | `TerminalOptionSettings/state-native.dark.png` |
| state=native | light | `TerminalOptionSettings/state-native.light.png` |
| state=leftAlt | dark | `TerminalOptionSettings/state-leftAlt.dark.png` |
| state=leftAlt | light | `TerminalOptionSettings/state-leftAlt.light.png` |
| state=rightAlt | dark | `TerminalOptionSettings/state-rightAlt.dark.png` |
| state=rightAlt | light | `TerminalOptionSettings/state-rightAlt.light.png` |
| state=bothAlt | dark | `TerminalOptionSettings/state-bothAlt.dark.png` |
| state=bothAlt | light | `TerminalOptionSettings/state-bothAlt.light.png` |
| state=limited | dark | `TerminalOptionSettings/state-limited.dark.png` |
| state=limited | light | `TerminalOptionSettings/state-limited.light.png` |
| state=limitedWithSavedSide | dark | `TerminalOptionSettings/state-limitedWithSavedSide.dark.png` |
| state=limitedWithSavedSide | light | `TerminalOptionSettings/state-limitedWithSavedSide.light.png` |

## 共享组件

不引用共享组件。

## Token

`--fg`、`--fg-disabled`、`--fg-muted`、`--fill-hover`、`--fill-primary`、`--fill-regular`、`--font-sans`、`--line-focus`、`--radius-group`、`--radius-row`、`--surface-card`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section
  - h2 “Option 键”
  - p “原生模式使用键盘布局输入字符和重音。设为 Alt 后，该侧 Option 用于发送终端 Alt 组合。布局字符无法确认时保留原生输入。”
  - div role=“radiogroup”
    - 逐项 `{{choices}}` 为 `choice`
      - button role=“radio” aria-checked=“{{choice.checked}}” type=“button”
        - “{{choice.label}}”
        - 若 `{{choice.selected}}`
          - svg
  - 若 `{{limited}}`
    - p “当前宿主还未确认左右 Option。可在终端输入区分别按下并松开左右 Option。确认前只能选择两侧均原生或两侧均作为 Alt。”
  - 若 `{{storedSide}}`
    - p “已保存「仅右侧作为 Alt」。当前按两侧原生处理，重新支持侧别后恢复该选择。”

## 文案

### 模板

- “Option 键”
- “原生模式使用键盘布局输入字符和重音。设为 Alt 后，该侧 Option 用于发送终端 Alt 组合。布局字符无法确认时保留原生输入。”
- “当前宿主还未确认左右 Option。可在终端输入区分别按下并松开左右 Option。确认前只能选择两侧均原生或两侧均作为 Alt。”
- “已保存「仅右侧作为 Alt」。当前按两侧原生处理，重新支持侧别后恢复该选择。”

### 脚本（默认数据与按状态切换的文案）

- “两侧均原生”
- “仅左侧作为 Alt”
- “仅右侧作为 Alt”
- “两侧均作为 Alt”
