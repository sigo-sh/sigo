<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 品牌 · Sigo 标识（定稿）（BrandHalftone）

- 源码：[BrandHalftone.dc.html](../BrandHalftone.dc.html)
- 源码哈希：`sha256:3ef42193bb08799c`
- 页面标题：Sigo 标识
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

状态截图（`docs/design/export/BrandHalftone/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | fixed | `BrandHalftone/default.fixed.png` |

## 共享组件

不引用共享组件。

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- header
  - h1 “Sigo 标识 · 网点圆 S（定稿）”
  - p “13×13 网点，全部落在同一个圆内；点大小按离 S 的远近柔和渐变（对比 0.55），S 两头带一点旋臂（0.12），背景点靠边渐隐。单色。字标 JetBrains Mono 600，字距 0.32em。32px 及以下用小尺寸版。”
- section aria-label=“横排组合 深色”
  - svg
  - “SIGO”
- section aria-label=“加载动画”
  - h2 “加载 / 思考中”
  - “从 S 开始亮起，沿旋臂往外一圈圈亮开，停一下再暗下去，像星系在呼吸。”
  - svg
  - svg
- section aria-label=“浅色组合”
  - svg
  - “SIGO”
  - svg
  - “SIGO”
- section aria-label=“应用图标”
  - h2 “应用图标”
  - 逐项 `{{icons}}` 为 `i`
    - svg
    - “{{i.label}}”
- section aria-label=“小尺寸”
  - h2 “小尺寸版（32px 及以下）”
  - “背景点全部去掉，只留 S 上的大点和一圈外环：16px 下 S 和圆都还在。”
  - 逐项 `{{ladder}}` 为 `l`
    - svg
    - “{{l.px}}”
  - svg
  - svg
  - svg
  - “菜单栏”
  - svg
  - “Sigo”
  - svg
  - “Sigo”

## 文案

### 模板

- “Sigo 标识 · 网点圆 S（定稿）”
- “13×13 网点，全部落在同一个圆内；点大小按离 S 的远近柔和渐变（对比 0.55），S 两头带一点旋臂（0.12），背景点靠边渐隐。单色。字标 JetBrains Mono 600，字距 0.32em。32px 及以下用小尺寸版。”
- “横排组合 深色”
- “SIGO”
- “加载动画”
- “加载 / 思考中”
- “从 S 开始亮起，沿旋臂往外一圈圈亮开，停一下再暗下去，像星系在呼吸。”
- “浅色组合”
- “应用图标”
- “小尺寸”
- “小尺寸版（32px 及以下）”
- “背景点全部去掉，只留 S 上的大点和一圈外环：16px 下 S 和圆都还在。”
- “菜单栏”
- “Sigo”

### 脚本（默认数据与按状态切换的文案）

- “M”
- “128 深”
- “128 浅”
