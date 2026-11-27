<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 扫码登录（IOSPair）

- 源码：[IOSPair.dc.html](../IOSPair.dc.html)
- 源码哈希：`sha256:95b414562b81c4ea`
- 页面标题：Sigo iOS 扫码登录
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
| — | ios | implemented | 0 |

状态截图（`docs/design/export/IOSPair/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSPair/default.dark.png` |
| 默认 | light | `IOSPair/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-avatar`、`--fill-grabber`、`--surface-card`、`--surface-modal`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-avatar`、`--fill-grabber`、`--line-hair`、`--status-done`、`--surface-card`、`--surface-modal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- div role=“img” aria-label=“相机取景：电脑「添加手机」窗口里的二维码” “[电脑上的二维码]”
- button aria-label=“关闭” type=“button”
  - svg
- “扫码登录”
- button aria-label=“打开手电筒” type=“button”
  - svg
- p “在电脑的 Sigo 里打开「添加手机」”
- section aria-label=“扫到的账号”
  - “A”
  - “alex-chen”
  - “GitHub 账号 · 来自 MacBook Pro”
  - svg
  - “登录后会看到账号里的 3 台电脑”
  - button type=“button” “登录并连接”
  - p “二维码只能用一次。不是你的电脑就关掉。”

## 文案

### 模板

- “相机取景：电脑「添加手机」窗口里的二维码”
- “[电脑上的二维码]”
- “关闭”
- “扫码登录”
- “打开手电筒”
- “在电脑的 Sigo 里打开「添加手机」”
- “扫到的账号”
- “A”
- “alex-chen”
- “GitHub 账号 · 来自 MacBook Pro”
- “登录后会看到账号里的 3 台电脑”
- “登录并连接”
- “二维码只能用一次。不是你的电脑就关掉。”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
