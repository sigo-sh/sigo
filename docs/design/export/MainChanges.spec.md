<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 变更视图（MainChanges）

- 源码：[MainChanges.dc.html](../MainChanges.dc.html)
- 源码哈希：`sha256:22e67eb1ff079dfe`
- 页面标题：Sigo 工作台 · 变更视图
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `changes` | 枚举 | ready / empty / noRepo / unpreviewable / failed | "ready" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| changes=ready / empty / noRepo / unpreviewable / failed | desktop | not-started | 0 |
| changes=ready / empty / noRepo / unpreviewable / failed | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainChanges` 生成到 `docs/design/export/MainChanges/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| changes=ready | dark | `MainChanges/changes-ready.dark.png` |
| changes=ready | light | `MainChanges/changes-ready.light.png` |
| changes=empty | dark | `MainChanges/changes-empty.dark.png` |
| changes=empty | light | `MainChanges/changes-empty.light.png` |
| changes=noRepo | dark | `MainChanges/changes-noRepo.dark.png` |
| changes=noRepo | light | `MainChanges/changes-noRepo.light.png` |
| changes=unpreviewable | dark | `MainChanges/changes-unpreviewable.dark.png` |
| changes=unpreviewable | light | `MainChanges/changes-unpreviewable.light.png` |
| changes=failed | dark | `MainChanges/changes-failed.dark.png` |
| changes=failed | light | `MainChanges/changes-failed.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus=claude，claude-view=changes，diff-stats={{diffStats}}，pane-props={{paneProps}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “二进制”
- “过大”
- “二进制文件，不预览”
- “git 不给二进制文件行数，只列出它被改动；过大的文本文件（超过 512 KB）保留行数、不预览”
