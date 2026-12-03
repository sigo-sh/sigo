<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 首次启动（DeskCoreMissing）

- 源码：[DeskCoreMissing.dc.html](../DeskCoreMissing.dc.html)
- 源码哈希：`sha256:cf0d2e0fb4c8b0b5`
- 页面标题：Sigo 桌面首次启动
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
| — | desktop | implemented | 5 |

状态截图（运行 `pnpm design:render DeskCoreMissing` 生成到 `docs/design/export/DeskCoreMissing/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `DeskCoreMissing/default.dark.png` |
| 默认 | light | `DeskCoreMissing/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-regular`、`--font-sans`、`--line`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--radius-panel`、`--status-done`、`--surface-card`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- main
  - svg
  - h1 “欢迎使用 Sigo”
  - p “在这台电脑上看终端，离开时用手机接着回。”
  - ol
    - li
      - svg
      - “已连上本机 herdr-core”
      - “默认 core”
      - “hc 0.1.21 · 12 个终端”
      - a “更改”
    - li
      - “2”
      - “登录，让手机也能用”
      - “登录后这台电脑会出现在你所有设备上。不用开端口，也不用配 VPN。”
      - button type=“button”
        - svg
        - “使用 GitHub 继续”
      - button type=“button”
        - svg
        - “使用 Google 继续”
      - svg
      - “终端内容端到端加密，中继只转发密文。”
  - a → MainCards “暂不登录，只在这台电脑上用”
  - “服务器 · 官方”
  - a “更改”

## 文案

### 模板

- “欢迎使用 Sigo”
- “在这台电脑上看终端，离开时用手机接着回。”
- “已连上本机 herdr-core”
- “默认 core”
- “hc 0.1.21 · 12 个终端”
- “更改”
- “2”
- “登录，让手机也能用”
- “登录后这台电脑会出现在你所有设备上。不用开端口，也不用配 VPN。”
- “使用 GitHub 继续”
- “使用 Google 继续”
- “终端内容端到端加密，中继只转发密文。”
- “暂不登录，只在这台电脑上用”
- “服务器 · 官方”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
