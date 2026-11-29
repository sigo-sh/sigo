<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 外观设置（DeskAppearance）

- 源码：[DeskAppearance.dc.html](../DeskAppearance.dc.html)
- 源码哈希：`sha256:19209514934c39c0`
- 页面标题：Sigo 外观设置
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desktop / web | "desktop" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desktop | desktop | implemented | 7 |
| platform=web | web | implemented | 7 |

状态截图（`docs/design/export/DeskAppearance/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desktop | dark | `DeskAppearance/platform-desktop.dark.png` |
| platform=desktop | light | `DeskAppearance/platform-desktop.light.png` |
| platform=web | dark | `DeskAppearance/platform-web.dark.png` |
| platform=web | light | `DeskAppearance/platform-web.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}）
- **DeskSettingsNav**（theme={{theme}}，page=appearance，platform={{platform}}）

## Token

`--accent`、`--elevation-modal`、`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-scrim`、`--fill-segment`、`--fill-segment-on`、`--line`、`--line-hair`、`--surface-card`、`--surface-card-dim`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- section role=“dialog” aria-label=“设置” aria-modal=“true”
  - aside
    - h2 “设置”
    - 组件 **DeskSettingsNav**
  - header
    - h3 “外观”
    - button aria-label=“关闭设置” type=“button”
      - svg
  - main
    - section
      - h2 “主题”
      - div role=“radiogroup” aria-label=“主题”
        - 逐项 `{{themes}}` 为 `t`
          - button role=“radio” aria-checked=“{{t.on}}” type=“button” “{{t.name}}”
    - section
      - h2 “终端”
      - “字体”
      - “等宽字体，中文按两列对齐”
      - label “终端字体”
      - select
        - option “JetBrains Mono”
        - option “SF Mono”
        - option “Berkeley Mono · 未安装”
      - “字号”
      - “没在这台设备输入时只缩放本机画面，不改变电脑上的 PTY 尺寸”
      - label “终端字号”
      - input type=“range”
      - “13px”
      - “配色”
      - div role=“radiogroup” aria-label=“终端配色”
        - 逐项 `{{schemes}}` 为 `c`
          - button role=“radio” aria-checked=“{{c.on}}” type=“button”
            - “●”
            - “pnpm check”
            - “?”
            - “推进 done 吗？”
            - “2 先等我测完”
            - “{{c.name}}”
    - section
      - h2 “布局”
      - “密度”
      - “紧凑会缩小侧栏和标签的行高”
      - div role=“radiogroup” aria-label=“密度”
        - button role=“radio” aria-checked=“true” type=“button” “舒适”
        - button role=“radio” aria-checked=“false” type=“button” “紧凑”
      - “侧栏里已完成的任务”
      - “折叠时只留一行计数，点开再看”
      - div role=“radiogroup” aria-label=“已完成的任务”
        - button role=“radio” aria-checked=“true” type=“button” “折叠”
        - button role=“radio” aria-checked=“false” type=“button” “展开”

## 文案

### 模板

- “设置”
- “外观”
- “关闭设置”
- “主题”
- “终端”
- “字体”
- “等宽字体，中文按两列对齐”
- “终端字体”
- “JetBrains Mono”
- “SF Mono”
- “Berkeley Mono · 未安装”
- “字号”
- “没在这台设备输入时只缩放本机画面，不改变电脑上的 PTY 尺寸”
- “终端字号”
- “13px”
- “配色”
- “终端配色”
- “●”
- “pnpm check”
- “?”
- “推进 done 吗？”
- “2 先等我测完”
- “布局”
- “密度”
- “紧凑会缩小侧栏和标签的行高”
- “舒适”
- “紧凑”
- “侧栏里已完成的任务”
- “折叠时只留一行计数，点开再看”
- “已完成的任务”
- “折叠”
- “展开”

### 脚本（默认数据与按状态切换的文案）

- “跟随系统”
- “深色”
- “浅色”
- “Sigo”
- “高对比”
- “纸张”
- “跟随主题”
