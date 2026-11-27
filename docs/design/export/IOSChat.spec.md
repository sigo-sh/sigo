<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 对话视图（IOSChat）

- 源码：[IOSChat.dc.html](../IOSChat.dc.html)
- 源码哈希：`sha256:4ad06698e482f72f`
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `requestMode` | 枚举 | keys / options | "keys" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| requestMode=keys / options | ios | not-started | 0 |

状态截图（`docs/design/export/IOSChat/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| requestMode=keys | dark | [requestMode-keys.dark.png](./IOSChat/requestMode-keys.dark.png) |
| requestMode=keys | light | [requestMode-keys.light.png](./IOSChat/requestMode-keys.light.png) |
| requestMode=options | dark | [requestMode-options.dark.png](./IOSChat/requestMode-options.dark.png) |
| requestMode=options | light | [requestMode-options.light.png](./IOSChat/requestMode-options.light.png) |

## 共享组件

- **RequestCard**（platform=ios，theme={{theme}}，request-mode={{requestMode}}）

## Token

`--accent`、`--accent-foreground`、`--background`、`--card-plain`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--hair`、`--key`、`--key-active`、`--muted-foreground`、`--selected`、`--status-attention`、`--status-done`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- a aria-label=“返回 Inbox” → IOSInbox
  - svg
- “SIGO-13 收尾”
- “claude · sigo-13”
- span aria-label=“第 1 个窗格，共 3 个”
- a aria-label=“标签内的窗格：3 个，当前是左侧” → IOSPaneMap
- button aria-label=“更多” type=“button”
  - svg
- div role=“group” aria-label=“视图”
  - a → IOSTerminal “终端”
  - “对话”
- div role=“separator” aria-label=“新对话” “新对话 · 10:12”
- “把 SIGO-13 收尾：合入剩下的子票，跑 check，然后在 Multica 勾验收。”
- p
  - “SIGO-22 已合入集成分支”
  - code “5a993123”
  - “，两路 review 并行中。”
- button aria-expanded=“false” type=“button”
  - svg
  - svg
  - “pnpm check”
  - “412 passed · 0 failed”
- button aria-expanded=“false” type=“button”
  - svg
  - svg
  - “读取”
  - “acceptance.md”
- button aria-expanded=“false” type=“button”
  - svg
  - svg
  - “思考 · 12 秒”
- p “四张子票都已完成。准备在 Multica 勾选 SIGO-13 验收；Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- 组件 **RequestCard**
- button aria-label=“附加图片或粘贴截图” type=“button”
  - svg
- label “给 claude 发消息”
- input type=“text” placeholder=“给 claude 发消息”
- button aria-label=“听写” type=“button”
  - svg
- button aria-label=“发送” type=“button”
  - svg

## 文案

### 模板

- “返回 Inbox”
- “SIGO-13 收尾”
- “claude · sigo-13”
- “第 1 个窗格，共 3 个”
- “标签内的窗格：3 个，当前是左侧”
- “更多”
- “视图”
- “终端”
- “对话”
- “新对话”
- “新对话 · 10:12”
- “把 SIGO-13 收尾：合入剩下的子票，跑 check，然后在 Multica 勾验收。”
- “SIGO-22 已合入集成分支”
- “5a993123”
- “，两路 review 并行中。”
- “pnpm check”
- “412 passed · 0 failed”
- “读取”
- “acceptance.md”
- “思考 · 12 秒”
- “四张子票都已完成。准备在 Multica 勾选 SIGO-13 验收；Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- “附加图片或粘贴截图”
- “给 claude 发消息”
- “听写”
- “发送”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
