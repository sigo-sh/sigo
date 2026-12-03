<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · DeskSettingsNav 设置导航（DeskSettingsNav）

- 源码：[DeskSettingsNav.dc.html](../DeskSettingsNav.dc.html)
- 源码哈希：`sha256:0fc69c6f09da26d7`
- 页面标题：组件 · 设置导航
- 分组：共享组件
- 预览尺寸：208 × 200
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `page` | 枚举 | general / appearance / account / plan | "appearance" |
| `platform` | 枚举 | desktop / web | "desktop" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| page=general / appearance / account，platform=desktop | desktop | implemented | 5 |
| page=appearance / account，platform=web | web | implemented | 5 |
| page=plan，platform=desktop / web | desktop | not-started | 0 |

状态截图（运行 `pnpm design:render DeskSettingsNav` 生成到 `docs/design/export/DeskSettingsNav/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| page=general，platform=desktop | dark | `DeskSettingsNav/page-general__platform-desktop.dark.png` |
| page=general，platform=desktop | light | `DeskSettingsNav/page-general__platform-desktop.light.png` |
| page=appearance，platform=desktop | dark | `DeskSettingsNav/page-appearance__platform-desktop.dark.png` |
| page=appearance，platform=desktop | light | `DeskSettingsNav/page-appearance__platform-desktop.light.png` |
| page=account，platform=desktop | dark | `DeskSettingsNav/page-account__platform-desktop.dark.png` |
| page=account，platform=desktop | light | `DeskSettingsNav/page-account__platform-desktop.light.png` |
| page=appearance，platform=web | dark | `DeskSettingsNav/page-appearance__platform-web.dark.png` |
| page=appearance，platform=web | light | `DeskSettingsNav/page-appearance__platform-web.light.png` |
| page=account，platform=web | dark | `DeskSettingsNav/page-account__platform-web.dark.png` |
| page=account，platform=web | light | `DeskSettingsNav/page-account__platform-web.light.png` |
| page=plan，platform=desktop | dark | `DeskSettingsNav/page-plan__platform-desktop.dark.png` |
| page=plan，platform=desktop | light | `DeskSettingsNav/page-plan__platform-desktop.light.png` |
| page=plan，platform=web | dark | `DeskSettingsNav/page-plan__platform-web.dark.png` |
| page=plan，platform=web | light | `DeskSettingsNav/page-plan__platform-web.light.png` |

## 共享组件

不引用共享组件。

## Token

`--fg`、`--fg-muted`、`--fill-selected`、`--font-sans`、`--radius-row`、`--surface-card-dim`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- nav aria-label=“设置”
  - 逐项 `{{nav}}` 为 `n`
    - a aria-current=“{{n.current}}” “{{n.name}}”

## 文案

### 模板

- “设置”

### 脚本（默认数据与按状态切换的文案）

- “通用”
- “外观”
- “快捷键”
- “账号与设备”
- “套餐与用量”
- “通知”
