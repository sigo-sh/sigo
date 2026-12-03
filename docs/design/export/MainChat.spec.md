<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 对话视图（MainChat）

- 源码：[MainChat.dc.html](../MainChat.dc.html)
- 源码哈希：`sha256:13e9f32b8b068d44`
- 页面标题：Sigo 工作台 · 对话视图
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `requestMode` | 枚举 | options / terminal | "options" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| requestMode=options / terminal | desktop | not-started | 0 |
| requestMode=options / terminal | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainChat` 生成到 `docs/design/export/MainChat/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| requestMode=options | dark | `MainChat/requestMode-options.dark.png` |
| requestMode=options | light | `MainChat/requestMode-options.light.png` |
| requestMode=terminal | dark | `MainChat/requestMode-terminal.dark.png` |
| requestMode=terminal | light | `MainChat/requestMode-terminal.light.png` |

## 共享组件

- **MainCards**（theme={{theme}}，focus=claude，claude-view=chat，request-mode={{requestMode}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **MainCards**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
