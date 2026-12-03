<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Web · 登录（WebPair）

- 源码：[WebPair.dc.html](../WebPair.dc.html)
- 源码哈希：`sha256:6f16ba831ea4da95`
- 页面标题：Sigo 登录
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | web | implemented | 1 |

状态截图（运行 `pnpm design:render WebPair` 生成到 `docs/design/export/WebPair/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `WebPair/default.dark.png` |
| 默认 | light | `WebPair/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-regular`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-panel`、`--surface-card`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- header
  - svg
  - “Sigo”
- h1 “登录 Sigo”
- p “登录后能看到你账号里的所有电脑，打开终端接着干活。”
- button type=“button”
  - svg
  - “使用 GitHub 继续”
- button type=“button”
  - svg
  - “使用 Google 继续”
- ul
  - li
    - svg
    - “终端内容端到端加密，中继和我们都看不到。”
  - li
    - svg
    - “还没有电脑？在电脑上装 Sigo 并登录同一账号。”
- footer
  - “服务器 · 官方”
  - a “使用自建服务器”

## 文案

### 模板

- “Sigo”
- “登录 Sigo”
- “登录后能看到你账号里的所有电脑，打开终端接着干活。”
- “使用 GitHub 继续”
- “使用 Google 继续”
- “终端内容端到端加密，中继和我们都看不到。”
- “还没有电脑？在电脑上装 Sigo 并登录同一账号。”
- “服务器 · 官方”
- “使用自建服务器”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
