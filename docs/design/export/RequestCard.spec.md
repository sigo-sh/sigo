<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · RequestCard 请求卡片（RequestCard）

- 源码：[RequestCard.dc.html](../RequestCard.dc.html)
- 源码哈希：`sha256:c2e7df0e850c730e`
- 页面标题：组件 · 请求卡片
- 分组：共享组件
- 预览尺寸：560 × 200
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `platform` | 枚举 | desk / ios | "desk" |
| `theme` | 枚举 | dark / light | "dark" |
| `requestMode` | 枚举 | keys / options | "keys" |
| `waited` | 数据 | — | — |
| `question` | 数据 | — | — |
| `more` | 数据 | — | — |
| `options` | 数据 | — | — |
| `onTerminal` | 数据 | — | — |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desk，requestMode=keys / options | desktop | implemented | 1 |
| platform=ios，requestMode=keys / options | ios | implemented | 0 |

状态截图（运行 `pnpm design:render RequestCard` 生成到 `docs/design/export/RequestCard/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desk，requestMode=keys | dark | `RequestCard/platform-desk__requestMode-keys.dark.png` |
| platform=desk，requestMode=keys | light | `RequestCard/platform-desk__requestMode-keys.light.png` |
| platform=desk，requestMode=options | dark | `RequestCard/platform-desk__requestMode-options.dark.png` |
| platform=desk，requestMode=options | light | `RequestCard/platform-desk__requestMode-options.light.png` |
| platform=ios，requestMode=keys | dark | `RequestCard/platform-ios__requestMode-keys.dark.png` |
| platform=ios，requestMode=keys | light | `RequestCard/platform-ios__requestMode-keys.light.png` |
| platform=ios，requestMode=options | dark | `RequestCard/platform-ios__requestMode-options.dark.png` |
| platform=ios，requestMode=options | light | `RequestCard/platform-ios__requestMode-options.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-key`、`--fill-regular`、`--font-mono`、`--font-sans`、`--line-hair`、`--radius-group`、`--status-attention`、`--status-attention-dim`、`--status-attention-ring`、`--surface-float`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“等你回复”
  - svg
  - “{{waited}}”
  - 若 `{{isDesk}}`
    - “{{more}}”
    - kbd “⌘J”
  - 若 `{{isIos}}`
    - a → IOSInbox “{{more}}”
  - p “{{question}}”
  - 若 `{{isKeys}}`
    - 逐项 `{{keys}}` 为 `k`
      - button aria-label=“{{k.label}}” type=“button” “{{k.glyph}}”
    - 若 `{{isDesk}}` “按键直接送到终端”
    - 若 `{{isDesk}}`
      - button type=“button” “在终端中处理”
    - 若 `{{isIos}}`
      - a → IOSTerminal “在终端处理”
  - 若 `{{isOptions}}`
    - 逐项 `{{options}}` 为 `o`
      - button type=“button”
        - “{{o.key}}”
        - “{{o.text}}”

## 文案

### 模板

- “等你回复”
- “⌘J”
- “按键直接送到终端”
- “在终端中处理”
- “在终端处理”

### 脚本（默认数据与按状态切换的文案）

- “发送按键 1”
- “发送按键 2”
- “发送按键 3”
- “发送回车”
- “发送 esc”
- “记为未验证，推进 done”
- “先等我在 Android 上测完”
- “其他回复…”
- “等你回复 · 4 分钟”
- “把它们记为「未验证项」并推进 done 吗？”
- “还有 1 个”
- “还有 1 个在等你”
