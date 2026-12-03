<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 品牌 · 标识星云彩色版（BrandColor）

- 源码：[BrandColor.dc.html](../BrandColor.dc.html)
- 源码哈希：`sha256:848c8d62264e5ece`
- 页面标题：Sigo 星云彩色版
- 分组：品牌
- 预览尺寸：1440 × 1180
- 主题：固定外观（画板没有 theme 属性）

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

画板没有属性。

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | desktop | implemented | 0 |
| — | web | implemented | 0 |
| — | ios | implemented | 0 |
| — | android | implemented | 0 |

状态截图（`docs/design/export/BrandColor/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | fixed | `BrandColor/default.fixed.png` |

## 共享组件

不引用共享组件。

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- header
  - h1 “Sigo 标识 · 星云彩色版”
  - p “定稿网点圆 S 的彩色版：按点在圆上的方位取色，靛蓝 → 紫 → 粉 → 青绕一圈，S 上的点提亮。黑白仍是主版；彩色版用于应用图标、启动画面、官网首屏等深色场景。”
- section aria-label=“首屏”
  - svg
  - “SIGO”
- section aria-label=“应用图标”
  - h2 “应用图标”
  - svg
  - svg
  - svg
- section aria-label=“浅色底”
  - svg
  - “SIGO”
  - “浅色底可用，但多色在白底上偏杂，优先用黑白版。”
- section aria-label=“导航与小尺寸”
  - svg
  - “SIGO”
  - svg
  - “Sigo”
  - “16px 用小尺寸版，单色淡紫 #B9A6FF”
  - “菜单栏托盘仍用黑白单色模板（系统要求）。”
- section aria-label=“色环”
  - h2 “色环”
  - “#5B63F0”
  - “#8B5CF6”
  - “#EC4899”
  - “#22D3EE”
  - “绕圆一圈取色，起点在左上；S 上的点按贴近程度向白色提亮 55%。”

## 文案

### 模板

- “Sigo 标识 · 星云彩色版”
- “定稿网点圆 S 的彩色版：按点在圆上的方位取色，靛蓝 → 紫 → 粉 → 青绕一圈，S 上的点提亮。黑白仍是主版；彩色版用于应用图标、启动画面、官网首屏等深色场景。”
- “首屏”
- “SIGO”
- “应用图标”
- “浅色底”
- “浅色底可用，但多色在白底上偏杂，优先用黑白版。”
- “导航与小尺寸”
- “Sigo”
- “16px 用小尺寸版，单色淡紫 #B9A6FF”
- “菜单栏托盘仍用黑白单色模板（系统要求）。”
- “色环”
- “#5B63F0”
- “#8B5CF6”
- “#EC4899”
- “#22D3EE”
- “绕圆一圈取色，起点在左上；S 上的点按贴近程度向白色提亮 55%。”

### 脚本（默认数据与按状态切换的文案）

- “M”
