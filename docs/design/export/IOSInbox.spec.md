<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · Inbox（IOSInbox）

- 源码：[IOSInbox.dc.html](../IOSInbox.dc.html)
- 源码哈希：`sha256:0d207b5a1e360285`
- 页面标题：Sigo iOS Inbox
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
| handoff=true / false | ios | partial | 3 |

状态截图（`docs/design/export/IOSInbox/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| handoff=true | dark | `IOSInbox/handoff-true.dark.png` |
| handoff=true | light | `IOSInbox/handoff-true.light.png` |
| handoff=false | dark | `IOSInbox/handoff-false.dark.png` |
| handoff=false | light | `IOSInbox/handoff-false.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--elevation-floating`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-danger`、`--fg-on-tile-`、`--fg-subtle`、`--fill-badge`、`--fill-key`、`--fill-selected`、`--fill-strong`、`--line-glass`、`--line-glass-highlight`、`--status-attention`、`--status-attention-ring`、`--surface-card`、`--surface-glass`、`--surface-grouped`、`--tile-`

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
  - section aria-label=“{{g.label}}”
    - button aria-expanded=“{{g.expanded}}” type=“button”
      - “{{g.label}}”
      - “{{g.count}}”
      - svg
    - 逐项 `{{g.items}}` 为 `a`
      - 若 `{{a.swiped}}`
        - button type=“button” “已读”
        - button type=“button” “1 小时后”
      - article aria-label=“{{a.label}}”
        - a → IOSChat
          - “{{a.letter}}”
          - “{{a.title}}”
          - “{{a.meta}}”
          - 若 `{{a.unread}}` “未读”
          - “{{a.elapsed}}”
          - 若 `{{a.isNeeds}}` “?”
          - “{{a.text}}”
        - 若 `{{a.isNeeds}}`
          - div role=“group” aria-label=“回复按键”
            - 逐项 `{{keys}}` 为 `k`
              - button aria-label=“{{k.label}}” type=“button” “{{k.t}}”
- nav aria-label=“主导航”
  - a aria-current=“page”
    - svg
    - “Inbox”
    - span aria-label=“2 个等你处理” “2”
  - a → IOSSpaces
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
- “?”
- “回复按键”
- “主导航”
- “2 个等你处理”
- “2”
- “Spaces”
- “跳转到终端”

### 脚本（默认数据与按状态切换的文案）

- “等你处理”
- “已完成”
- “空闲”
- “进行中”
- “H”
- “SIGO-13 收尾”
- “claude · sigo-13 · MacBook Pro”
- “4 分钟”
- “把 Android 只读、接管、输入记为「未验证项」，并推进 done 吗？”
- “电脑卡顿排查”
- “claude · sigo · MacBook Pro”
- “12 分钟”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “S”
- “盘点终端快捷键”
- “sigo · MacBook Pro”
- “1 小时”
- “已整理常用快捷键。”
- “E”
- “审查 MR 769”
- “codex · edgex-web · MacBook Pro”
- “6 分钟”
- “正在看 src/auth/session.ts 的过期判断，已经发现 2 处可疑写法。”
- “指标接口”
- “claude · service-api · vps-tokyo”
- “23 分钟”
- “go test ./metrics/... 通过，正在给 /v1/metrics 补分页参数。”
- “检查 GitHub Runner”
- “sigla · MacBook Pro”
- “等待下一项任务。”
- “发送 1”
- “发送 2”
- “发送 3”
- “发送回车”
- “发送 esc”
