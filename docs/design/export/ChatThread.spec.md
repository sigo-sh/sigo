<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · ChatThread 桌面对话（ChatThread）

- 源码：[ChatThread.dc.html](../ChatThread.dc.html)
- 源码哈希：`sha256:1baad7fb7c2090b3`
- 页面标题：组件 · 桌面对话视图
- 分组：共享组件
- 预览尺寸：640 × 620
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `requestMode` | 枚举 | options / terminal | "options" |
| `onTerminal` | 数据 | — | — |
| `bare` | 数据 | — | — |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| requestMode=options / terminal | desktop | implemented | 1 |
| requestMode=options / terminal | web | implemented | 1 |

状态截图（运行 `pnpm design:render ChatThread` 生成到 `docs/design/export/ChatThread/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| requestMode=options | dark | `ChatThread/requestMode-options.dark.png` |
| requestMode=options | light | `ChatThread/requestMode-options.light.png` |
| requestMode=terminal | dark | `ChatThread/requestMode-terminal.dark.png` |
| requestMode=terminal | light | `ChatThread/requestMode-terminal.light.png` |

## 共享组件

- **RequestCard**（platform=desk，theme={{theme}}，request-mode={{requestMode}}，on-terminal={{toTerminal}}）

## Token

`--accent`、`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-on-primary`、`--fg-subtle`、`--fill-primary`、`--fill-regular`、`--font-mono`、`--font-sans`、`--line-hair`、`--radius-bubble`、`--radius-capsule`、`--radius-inner`、`--radius-row`、`--status-done`、`--surface-card`、`--surface-float`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- div role=“separator” aria-label=“新对话” “新对话 · 10:12”
- “把 SIGO-13 收尾：合入剩下的子票，跑 check，然后在 Multica 勾验收。”
- p
  - “SIGO-22 已合入集成分支”
  - code “5a993123”
  - “。Standards 与 Spec 两路 review 并行中。”
- 逐项 `{{tools}}` 为 `t`
  - button aria-expanded=“false” type=“button”
    - svg
    - 若 `{{t.isCmd}}`
      - svg
    - 若 `{{t.isFile}}`
      - svg
    - 若 `{{t.isThink}}`
      - svg
    - “{{t.label}}”
    - “{{t.summary}}”
    - 若 `{{t.ok}}`
- p “四张子票都已完成：”
- ul
  - 逐项 `{{tickets}}` 为 `k`
    - li
      - “{{k.id}}”
      - “{{k.name}}”
- p “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- 组件 **RequestCard**
- label
  - “给 claude 发消息”
  - textarea placeholder=“给 claude 发消息，发送即接管”
- button aria-label=“发送” type=“button”
  - svg
- “⏎ 发送 · ⇧⏎ 换行 · 输入送到同一个终端”

## 文案

### 模板

- “新对话”
- “新对话 · 10:12”
- “把 SIGO-13 收尾：合入剩下的子票，跑 check，然后在 Multica 勾验收。”
- “SIGO-22 已合入集成分支”
- “5a993123”
- “。Standards 与 Spec 两路 review 并行中。”
- “四张子票都已完成：”
- “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- “给 claude 发消息”
- “给 claude 发消息，发送即接管”
- “发送”
- “⏎ 发送 · ⇧⏎ 换行 · 输入送到同一个终端”

### 脚本（默认数据与按状态切换的文案）

- “pnpm check”
- “lint ✓ · types ✓ · boundaries ✓ · 412 passed”
- “读取”
- “docs/agents/acceptance.md · 128 行”
- “思考 · 12 秒”
- “SIGO-19”
- “mobile forms”
- “SIGO-20”
- “mobile overlays”
- “SIGO-21”
- “mobile display”
- “SIGO-22”
