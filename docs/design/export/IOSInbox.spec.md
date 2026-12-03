<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · Inbox（IOSInbox）

- 源码：[IOSInbox.dc.html](../IOSInbox.dc.html)
- 源码哈希：`sha256:80d322166b3aa6fd`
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
| `pins` | 枚举 | none / pinned / menu | "none" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| handoff=true / false，pins=none | ios | partial | 3 |
| handoff=true / false，pins=pinned / menu | ios | not-started | 0 |

状态截图（运行 `pnpm design:render IOSInbox` 生成到 `docs/design/export/IOSInbox/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| handoff=true，pins=none | dark | `IOSInbox/handoff-true__pins-none.dark.png` |
| handoff=true，pins=none | light | `IOSInbox/handoff-true__pins-none.light.png` |
| handoff=false，pins=none | dark | `IOSInbox/handoff-false__pins-none.dark.png` |
| handoff=false，pins=none | light | `IOSInbox/handoff-false__pins-none.light.png` |
| handoff=true，pins=pinned | dark | `IOSInbox/handoff-true__pins-pinned.dark.png` |
| handoff=true，pins=pinned | light | `IOSInbox/handoff-true__pins-pinned.light.png` |
| handoff=true，pins=menu | dark | `IOSInbox/handoff-true__pins-menu.dark.png` |
| handoff=true，pins=menu | light | `IOSInbox/handoff-true__pins-menu.light.png` |
| handoff=false，pins=pinned | dark | `IOSInbox/handoff-false__pins-pinned.dark.png` |
| handoff=false，pins=pinned | light | `IOSInbox/handoff-false__pins-pinned.light.png` |
| handoff=false，pins=menu | dark | `IOSInbox/handoff-false__pins-menu.dark.png` |
| handoff=false，pins=menu | light | `IOSInbox/handoff-false__pins-menu.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--elevation-floating`、`--elevation-overlay`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-danger`、`--fg-on-tile-`、`--fg-subtle`、`--fill-badge`、`--fill-key`、`--fill-scrim`、`--fill-selected`、`--fill-strong`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-active`、`--status-attention`、`--status-attention-ring`、`--status-done`、`--status-idle`、`--surface-card`、`--surface-float`、`--surface-glass`、`--surface-grouped`、`--tile-`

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
        - 若 `{{a.swipePin}}`
          - button aria-label=“置顶” type=“button”
            - svg
            - “置顶”
        - button type=“button” “已读”
        - button type=“button” “1 小时后”
      - article aria-label=“{{a.label}}”
        - a → IOSChat
          - “{{a.letter}}”
          - “{{a.title}}”
          - 若 `{{a.pinned}}`
          - “{{a.meta}}”
          - 若 `{{a.unread}}` “未读”
          - 若 `{{a.pinned}}`
            - svg role=“img” aria-label=“已置顶”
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
- 若 `{{showMenu}}`
  - article aria-label=“{{menuCard.label}}”
    - “{{menuCard.letter}}”
    - “{{menuCard.title}}”
    - “{{menuCard.meta}}”
    - svg role=“img” aria-label=“已置顶”
    - “{{menuCard.elapsed}}”
    - “{{menuCard.text}}”
  - div role=“menu” aria-label=“{{menuLabel}}”
    - 逐项 `{{menuItems}}` 为 `m`
      - button role=“menuitem” type=“button”
        - “{{m.label}}”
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
- “置顶”
- “已读”
- “1 小时后”
- “未读”
- “已置顶”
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
- “，已置顶”
- “H”
- “SIGO-13 收尾”
- “claude · sigo-13 · MacBook Pro”
- “4 分钟”
- “把 Android 只读、接管、输入记为「未验证项」，并推进 done 吗？”
- “S”
- “指标接口”
- “claude · service-api · vps-tokyo”
- “23 分钟”
- “go test ./metrics/... 通过，正在给 /v1/metrics 补分页参数。”
- “B”
- “发布 Relay Worker”
- “claude · sigo · MacBook Pro”
- “2 小时”
- “Worker 已发布，健康检查通过。”
- “置顶”
- “电脑卡顿排查”
- “12 分钟”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “盘点终端快捷键”
- “sigo · MacBook Pro”
- “1 小时”
- “已整理常用快捷键。”
- “E”
- “审查 MR 769”
- “codex · edgex-web · MacBook Pro”
- “6 分钟”
- “正在看 src/auth/session.ts 的过期判断，已经发现 2 处可疑写法。”
- “检查 GitHub Runner”
- “sigla · MacBook Pro”
- “等待下一项任务。”
- “M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1zM3 3l18 18”
- “取消置顶”
- “标为未读”
- “M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10z”
- “1 小时后提醒”
- “M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 7v5l3 2”
- “静音”
- “M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20”
- “发送 1”
- “发送 2”
- “发送 3”
- “发送回车”
- “发送 esc”
- “发布 Relay Worker 的操作”
