<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · Inbox（IOSInbox）

- 源码：[IOSInbox.dc.html](../IOSInbox.dc.html)
- 源码哈希：`sha256:d50e4886f300e226`
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `handoff` | 开关 | true / false | true |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| handoff=true / false | ios | implemented | 0 |

状态截图（`docs/design/export/IOSInbox/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| handoff=true | dark | [handoff-true.dark.png](./IOSInbox/handoff-true.dark.png) |
| handoff=true | light | [handoff-true.light.png](./IOSInbox/handoff-true.light.png) |
| handoff=false | dark | [handoff-false.dark.png](./IOSInbox/handoff-false.dark.png) |
| handoff=false | light | [handoff-false.light.png](./IOSInbox/handoff-false.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--accent-foreground`、`--background`、`--badge`、`--card-plain`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--hair`、`--muted-foreground`、`--selected`、`--status-active`、`--status-attention`、`--text-3`、`--tile-`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--accent-dim`、`--accent-foreground`、`--background`、`--badge`、`--card-plain`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--hair`、`--muted-foreground`、`--selected`、`--status-active`、`--status-attention`、`--status-done`、`--text-3`、`--tile-1`、`--tile-1-foreground`、`--tile-2`、`--tile-2-foreground`、`--tile-3`、`--tile-3-foreground`、`--tile-4`、`--tile-4-foreground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- button type=“button”
  - “全部机器”
  - svg
- button aria-label=“新建终端” type=“button”
  - svg
- button aria-label=“设置” type=“button”
  - svg
- h1 “Inbox”
- 若 `{{showHandoff}}`
  - a → IOSTerminal
    - svg
    - “刚离开 MacBook Pro”
    - “接着看 SIGO-13 收尾”
    - “打开”
- 逐项 `{{groups}}` 为 `g`
  - section
    - “{{g.label}}”
    - “{{g.count}}”
    - 逐项 `{{g.items}}` 为 `a`
      - 若 `{{a.swiped}}`
        - button type=“button” “已读”
        - button type=“button” “1 小时后”
      - a → IOSTerminal
        - “{{a.letter}}”
        - “{{a.title}}”
        - 若 `{{a.unread}}` “未读”
        - “{{a.time}}”
        - 若 `{{a.hasAsk}}` “{{a.ask}}”
        - “{{a.meta}}”
- button type=“button”
  - “已完成 4 · 空闲 24”
  - svg
- nav aria-label=“主导航”
  - a aria-current=“page”
    - svg
    - “Inbox”
    - span aria-label=“2 个等你处理” “2”
  - a
    - svg
    - “Spaces”
  - button aria-label=“跳转到终端” type=“button”
    - svg

## 文案

### 模板

- “全部机器”
- “新建终端”
- “设置”
- “Inbox”
- “刚离开 MacBook Pro”
- “接着看 SIGO-13 收尾”
- “打开”
- “已读”
- “1 小时后”
- “未读”
- “已完成 4 · 空闲 24”
- “主导航”
- “2 个等你处理”
- “2”
- “Spaces”
- “跳转到终端”

### 脚本（默认数据与按状态切换的文案）

- “等你处理”
- “H”
- “SIGO-13 收尾”
- “sigo · sigo-13 · MacBook Pro”
- “把 Android 只读、接管、输入记为未验证项，并推进 done 吗？”
- “电脑卡顿排查”
- “sigo · desktop-fix · MacBook Pro”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “进行中”
- “E”
- “审查 MR 769”
- “edgex-web · 2 个 helper · MacBook Pro”
- “S”
- “指标接口”
- “service-api · vps-tokyo”
