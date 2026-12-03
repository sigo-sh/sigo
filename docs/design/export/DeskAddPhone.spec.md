<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 添加手机（DeskAddPhone）

- 源码：[DeskAddPhone.dc.html](../DeskAddPhone.dc.html)
- 源码哈希：`sha256:3903b6956323be17`
- 页面标题：Sigo 添加手机
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `state` | 枚举 | waiting / connected | "waiting" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| state=waiting / connected | desktop | implemented | 2 |

状态截图（运行 `pnpm design:render DeskAddPhone` 生成到 `docs/design/export/DeskAddPhone/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| state=waiting | dark | `DeskAddPhone/state-waiting.dark.png` |
| state=waiting | light | `DeskAddPhone/state-waiting.light.png` |
| state=connected | dark | `DeskAddPhone/state-connected.dark.png` |
| state=connected | light | `DeskAddPhone/state-connected.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}）

## Token

`--accent`、`--elevation-modal`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-regular`、`--fill-scrim`、`--fill-strong`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--radius-panel`、`--status-done`、`--surface-card`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- section role=“dialog” aria-modal=“true”
  - header
    - h2 “添加手机”
    - button aria-label=“关闭” type=“button”
      - svg
  - 若 `{{isWaiting}}`
    - div role=“img” aria-label=“添加手机用的二维码”
      - 逐项 `{{cells}}` 为 `c`
    - “4:52 后刷新 · 只能用一次”
  - 若 `{{isDone}}`
    - svg
    - “iPhone 17 Pro 已连接”
  - ol
    - li
      - “1”
      - “用手机相机扫码”
      - “没装 Sigo 会先打开 App Store 或 Google Play，装好后自动继续。”
    - li
      - “2”
      - “手机自动登录你的账号”
      - “不用在手机上输密码。这台电脑和账号里的其他电脑都会出现。”
  - “A”
  - “alex-chen”
  - “GitHub 账号 · 官方服务器”
  - 若 `{{isWaiting}}`
    - svg
    - “等待手机扫码…”
  - 若 `{{isDone}}`
    - button type=“button” “再添加一台”
    - button type=“button” “完成”
  - footer “不方便扫码？在手机上打开 Sigo，用同一个 GitHub 账号登录也行。”

## 文案

### 模板

- “添加手机”
- “关闭”
- “添加手机用的二维码”
- “4:52 后刷新 · 只能用一次”
- “iPhone 17 Pro 已连接”
- “1”
- “用手机相机扫码”
- “没装 Sigo 会先打开 App Store 或 Google Play，装好后自动继续。”
- “2”
- “手机自动登录你的账号”
- “不用在手机上输密码。这台电脑和账号里的其他电脑都会出现。”
- “A”
- “alex-chen”
- “GitHub 账号 · 官方服务器”
- “等待手机扫码…”
- “再添加一台”
- “完成”
- “不方便扫码？在手机上打开 Sigo，用同一个 GitHub 账号登录也行。”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
