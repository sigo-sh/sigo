<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · Inbox 置顶（MainInboxPins）

- 源码：[MainInboxPins.dc.html](../MainInboxPins.dc.html)
- 源码哈希：`sha256:acc7c8c0cf3919c5`
- 页面标题：Sigo 工作台 · Inbox 置顶
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `pins` | 枚举 | pinned / menu | "pinned" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| pins=pinned / menu | desktop | not-started | 0 |
| pins=pinned / menu | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainInboxPins` 生成到 `docs/design/export/MainInboxPins/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| pins=pinned | dark | `MainInboxPins/pins-pinned.dark.png` |
| pins=pinned | light | `MainInboxPins/pins-pinned.light.png` |
| pins=menu | dark | `MainInboxPins/pins-menu.dark.png` |
| pins=menu | light | `MainInboxPins/pins-menu.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus=claude，claude-view=terminal，inbox={{inbox}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “SIGO-13 收尾”
- “审查 MR 769”
- “检查 GitHub Runner”
