<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Android · Inbox（AndroidInbox）

- 源码：[AndroidInbox.dc.html](../AndroidInbox.dc.html)
- 源码哈希：`sha256:7f6476f540a58145`
- 分组：iPad / Android
- 预览尺寸：412 × 915
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | android | implemented | 0 |

状态截图（`docs/design/export/AndroidInbox/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | [default.dark.png](./AndroidInbox/default.dark.png) |
| 默认 | light | [default.light.png](./AndroidInbox/default.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--accent-dim-foreground`、`--accent-foreground`、`--background`、`--card`、`--foreground`、`--hair`、`--muted-foreground`、`--status-active`、`--status-attention`、`--text-3`、`--tile-`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--accent-dim`、`--accent-dim-foreground`、`--accent-foreground`、`--background`、`--card`、`--foreground`、`--hair`、`--modal`、`--muted-foreground`、`--status-active`、`--status-attention`、`--status-done`、`--text-3`、`--tile-1`、`--tile-1-foreground`、`--tile-2`、`--tile-2-foreground`、`--tile-4`、`--tile-4-foreground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- header
  - “Inbox”
  - button aria-label=“搜索” type=“button”
    - svg
  - button aria-label=“账号与设置” type=“button” “A”
- div role=“group” aria-label=“筛选”
  - button aria-pressed=“true” type=“button”
    - svg
    - “全部电脑”
  - button aria-pressed=“false” type=“button” “MacBook Pro”
  - button aria-pressed=“false” type=“button” “vps-tokyo”
- a
  - “刚离开 MacBook Pro”
  - “接着看 SIGO-13 收尾”
  - “打开”
- 逐项 `{{groups}}` 为 `g`
  - “{{g.label}}”
  - 逐项 `{{g.items}}` 为 `a`
    - a
      - “{{a.letter}}”
      - “{{a.title}}”
      - “{{a.time}}”
      - 若 `{{a.hasAsk}}` “{{a.ask}}”
      - “{{a.meta}}”
- button type=“button”
  - svg
  - “新建终端”
- nav aria-label=“主导航”
  - 逐项 `{{tabs}}` 为 `t`
    - a
      - svg
      - 若 `{{t.hasBadge}}` “2”
      - “{{t.label}}”

## 文案

### 模板

- “Inbox”
- “搜索”
- “账号与设置”
- “A”
- “筛选”
- “全部电脑”
- “MacBook Pro”
- “vps-tokyo”
- “刚离开 MacBook Pro”
- “接着看 SIGO-13 收尾”
- “打开”
- “新建终端”
- “主导航”
- “2”

### 脚本（默认数据与按状态切换的文案）

- “等你处理 · 2”
- “H”
- “SIGO-13 收尾”
- “等你回复 · MacBook Pro”
- “4 分钟”
- “把 Android 只读、接管、输入记为未验证项，并推进 done 吗？”
- “电脑卡顿排查”
- “12 分钟”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “进行中 · 3”
- “E”
- “审查 MR 769”
- “进行中 · edgex-web”
- “6 分钟”
- “S”
- “指标接口”
- “进行中 · vps-tokyo”
- “23 分钟”
- “Inbox”
- “M3.5 13.5l2.6-7.2A2 2 0 0 1 8 5h8a2 2 0 0 1 1.9 1.3l2.6 7.2V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18zM3.5 13.5H8l1.5 2.5h5l1.5-2.5h4.5”
- “Spaces”
- “M3.5 4.5h17v15h-17zM12 4.5v15M12 12h8.5”
- “电脑”
- “M4 5h16v10H4zM2 19h20”
