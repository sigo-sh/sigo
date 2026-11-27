<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 窗格地图（IOSPaneMap）

- 源码：[IOSPaneMap.dc.html](../IOSPaneMap.dc.html)
- 源码哈希：`sha256:63d5b34bce77432e`
- 页面标题：Sigo iOS 窗格地图
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | ios | not-started | 0 |

状态截图（`docs/design/export/IOSPaneMap/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSPaneMap/default.dark.png` |
| 默认 | light | `IOSPaneMap/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fg-terminal`、`--fill-grabber`、`--fill-key`、`--fill-scrim`、`--line-focus`、`--line-hair`、`--status-active`、`--status-attention`、`--surface-card`、`--surface-modal`、`--surface-terminal`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fg-terminal`、`--fill-grabber`、`--fill-key`、`--fill-scrim`、`--line-focus`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-modal`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“标签里的窗格”
  - “SIGO-13 收尾”
  - “sigo · sigo-13 · 3 个窗格”
  - button aria-label=“关闭” type=“button”
    - svg
  - a aria-label=“claude，等你回复，当前查看” → IOSTerminal
    - “claude”
    - “● pnpm check lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 failed ● 子票状态 SIGO-19 mobile forms done SIGO-20 mobile overlays done SIGO-21 mobile display done SIGO-22 completeness done 准备在 Multica 勾选 SIGO-13 验收。 ? 把它们记为「未验证项」并推进 done 吗？ ❯ 1 记为未验证，推进 done 2 先等我在 Android 上测完”
    - “等你回复 · 4m”
  - a aria-label=“zsh，空闲”
    - “zsh”
    - “➜ sigo git:(feat/sigo-13) gst nothing to commit, working tree clean ➜ sigo git:(feat/sigo-13) █”
  - a aria-label=“pnpm dev:web，进行中，由 MacBook 操作”
    - “dev:web”
    - “VITE v7.1.3 ready in 412 ms ➜ Local: http://127.0.0.1:5173/ 10:42:30 hmr update /src/terminal-reply”
  - p “缩略图实时更新。在终端页左右滑动标题也能切换窗格。”
  - “同一 Space 的其他标签”
  - 逐项 `{{tabs}}` 为 `t`
    - a
      - 逐项 `{{t.cells}}` 为 `c`
      - “{{t.name}}”
      - “{{t.meta}}”
      - svg
  - button type=“button”
    - svg
    - “在这个标签新建终端”

## 文案

### 模板

- “标签里的窗格”
- “SIGO-13 收尾”
- “sigo · sigo-13 · 3 个窗格”
- “关闭”
- “claude，等你回复，当前查看”
- “claude”
- “● pnpm check lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 failed ● 子票状态 SIGO-19 mobile forms done SIGO-20 mobile overlays done SIGO-21 mobile display done SIGO-22 completeness done 准备在 Multica 勾选 SIGO-13 验收。 ? 把它们记为「未验证项」并推进 done 吗？ ❯ 1 记为未验证，推进 done 2 先等我在 Android 上测完”
- “等你回复 · 4m”
- “zsh，空闲”
- “zsh”
- “➜ sigo git:(feat/sigo-13) gst nothing to commit, working tree clean ➜ sigo git:(feat/sigo-13) █”
- “pnpm dev:web，进行中，由 MacBook 操作”
- “dev:web”
- “VITE v7.1.3 ready in 412 ms ➜ Local: http://127.0.0.1:5173/ 10:42:30 hmr update /src/terminal-reply”
- “缩略图实时更新。在终端页左右滑动标题也能切换窗格。”
- “同一 Space 的其他标签”
- “在这个标签新建终端”

### 脚本（默认数据与按状态切换的文案）

- “桌面白屏排查”
- “desktop-fix · 等你处理 · 2 个窗格”
- “1fr 1fr”
- “Review MR 769”
- “sigo-13 · 进行中 · 1 个窗格”
