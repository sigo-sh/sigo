<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Web · 我的电脑（WebEnvironments）

- 源码：[WebEnvironments.dc.html](../WebEnvironments.dc.html)
- 源码哈希：`sha256:af1795922630b458`
- 页面标题：Sigo 环境目录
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

状态截图（运行 `pnpm design:render WebEnvironments` 生成到 `docs/design/export/WebEnvironments/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `WebEnvironments/default.dark.png` |
| 默认 | light | `WebEnvironments/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-regular`、`--font-mono`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--radius-tile`、`--status-attention`、`--status-attention-dim`、`--status-done`、`--surface-card`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- header
  - svg
  - “Sigo”
  - “A”
  - “alex-chen”
  - button type=“button” “退出登录”
- main
  - h1 “我的电脑”
  - p “通过中继连接，内容端到端加密，中继看不到终端里的字。”
  - a “添加电脑”
  - 逐项 `{{envs}}` 为 `e`
    - a
      - svg
      - “{{e.name}}”
      - “{{e.status}}”
      - “{{e.meta}}”
      - 若 `{{e.hasNeeds}}` “{{e.needs}}”
      - “{{e.action}}”
  - p
    - “在电脑上装 Sigo 并登录 alex-chen，它会自动出现在这里。没有图形界面的服务器运行”
    - code “sigo login”
    - “。”

## 文案

### 模板

- “Sigo”
- “A”
- “alex-chen”
- “退出登录”
- “我的电脑”
- “通过中继连接，内容端到端加密，中继看不到终端里的字。”
- “添加电脑”
- “在电脑上装 Sigo 并登录 alex-chen，它会自动出现在这里。没有图形界面的服务器运行”
- “sigo login”
- “。”

### 脚本（默认数据与按状态切换的文案）

- “MacBook Pro”
- “在线 · 42 ms”
- “2 个 core · 14 个终端 · 上次使用 刚刚”
- “2 个等你处理”
- “打开 →”
- “在线 · 118 ms”
- “1 个 core · 3 个终端 · 上次使用 2 小时前”
- “离线 3 天”
- “电脑关机或 Sigo 没在运行 · 上次在线 11 月 21 日”
- “等待批准”
- “这台电脑开了新设备批准 · 在电脑上核对 K7QM-2XFD”
