<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 逐个处理（IOSQueue）

- 源码：[IOSQueue.dc.html](../IOSQueue.dc.html)
- 源码哈希：`sha256:26aa055cf217e0b2`
- 页面标题：Sigo iOS 逐个处理
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `step` | 枚举 | request / done | "request" |
| `requestMode` | 枚举 | options / terminal | "options" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| step=request / done，requestMode=options / terminal | ios | not-started | 0 |

状态截图（运行 `pnpm design:render IOSQueue` 生成到 `docs/design/export/IOSQueue/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| step=request，requestMode=options | dark | `IOSQueue/step-request__requestMode-options.dark.png` |
| step=request，requestMode=options | light | `IOSQueue/step-request__requestMode-options.light.png` |
| step=request，requestMode=terminal | dark | `IOSQueue/step-request__requestMode-terminal.dark.png` |
| step=request，requestMode=terminal | light | `IOSQueue/step-request__requestMode-terminal.light.png` |
| step=done，requestMode=options | dark | `IOSQueue/step-done__requestMode-options.dark.png` |
| step=done，requestMode=options | light | `IOSQueue/step-done__requestMode-options.light.png` |
| step=done，requestMode=terminal | dark | `IOSQueue/step-done__requestMode-terminal.dark.png` |
| step=done，requestMode=terminal | light | `IOSQueue/step-done__requestMode-terminal.light.png` |

## 共享组件

- **RequestCard**（platform=ios，theme={{theme}}，request-mode={{requestMode}}，waited=等你回复 · 4 分钟，question=把它们记为「未验证项」并推进 done 吗？，more=还有 2 个）

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-tile-1`、`--fg-subtle`、`--fill-faint`、`--fill-key`、`--fill-strong`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-attention`、`--status-attention-ring`、`--status-done`、`--status-done-dim`、`--surface-card`、`--surface-glass`、`--surface-grouped`、`--tile-1`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- header
  - button aria-label=“退出逐个处理” type=“button”
    - svg
  - h1 “逐个处理”
  - div role=“progressbar” aria-label=“处理进度”
    - 逐项 `{{dots}}` 为 `d`
  - 若 `{{isRequest}}`
    - button type=“button” “跳过”
- 若 `{{isRequest}}`
  - article aria-label=“SIGO-13 收尾，等你处理，第 1 个，共 3 个”
    - “H”
    - “SIGO-13 收尾”
    - “claude · sigo-13 · MacBook Pro”
    - “4 分钟”
    - “把 SIGO-13 收尾：合入剩下的子票，跑 check，然后勾验收。”
    - p
      - “四张子票都已合入，”
      - code “pnpm check”
      - “412 个测试全过。”
    - svg
    - “读取 docs/agents/acceptance.md · 128 行”
    - p “Android 只验到配对页，只读、接管、输入没在真机实测。”
    - 组件 **RequestCard**
    - label “回复 claude”
    - input type=“text” placeholder=“回复，发送即接管”
    - button aria-label=“发送” type=“button”
      - svg
  - p “回复后自动翻到下一个 · 左右滑动只是跳过”
- 若 `{{isDone}}`
  - div role=“status”
    - svg
    - h2 “都处理完了”
    - p “回复了 3 个请求，agent 们已经接着跑了。”
    - button type=“button” “回到 Inbox”

## 文案

### 模板

- “退出逐个处理”
- “逐个处理”
- “处理进度”
- “跳过”
- “SIGO-13 收尾，等你处理，第 1 个，共 3 个”
- “H”
- “SIGO-13 收尾”
- “claude · sigo-13 · MacBook Pro”
- “4 分钟”
- “把 SIGO-13 收尾：合入剩下的子票，跑 check，然后勾验收。”
- “四张子票都已合入，”
- “pnpm check”
- “412 个测试全过。”
- “读取 docs/agents/acceptance.md · 128 行”
- “Android 只验到配对页，只读、接管、输入没在真机实测。”
- “回复 claude”
- “回复，发送即接管”
- “发送”
- “回复后自动翻到下一个 · 左右滑动只是跳过”
- “都处理完了”
- “回复了 3 个请求，agent 们已经接着跑了。”
- “回到 Inbox”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
