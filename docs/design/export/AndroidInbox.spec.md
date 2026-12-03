<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Android · Inbox（AndroidInbox）

- 源码：[AndroidInbox.dc.html](../AndroidInbox.dc.html)
- 源码哈希：`sha256:1d34d57ba64a75c8`
- 页面标题：Sigo Android Inbox
- 分组：iPad / Android
- 预览尺寸：412 × 915
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `pins` | 枚举 | none / pinned / menu | "none" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| pins=none | android | partial | 3 |
| pins=pinned / menu | android | not-started | 0 |

状态截图（运行 `pnpm design:render AndroidInbox` 生成到 `docs/design/export/AndroidInbox/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| pins=none | dark | `AndroidInbox/pins-none.dark.png` |
| pins=none | light | `AndroidInbox/pins-none.light.png` |
| pins=pinned | dark | `AndroidInbox/pins-pinned.dark.png` |
| pins=pinned | light | `AndroidInbox/pins-pinned.light.png` |
| pins=menu | dark | `AndroidInbox/pins-menu.dark.png` |
| pins=menu | light | `AndroidInbox/pins-menu.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--danger`、`--elevation-overlay`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-accent-dim`、`--fg-on-danger`、`--fg-on-tile-`、`--fg-subtle`、`--fill-key`、`--line`、`--line-focus`、`--status-active`、`--status-attention`、`--status-attention-ring`、`--status-done`、`--status-idle`、`--surface-canvas`、`--surface-card`、`--surface-float`、`--tile-`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- header
  - h1 “Inbox”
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
  - section aria-label=“{{g.label}}”
    - button aria-expanded=“{{g.expanded}}” type=“button”
      - “{{g.label}}”
      - svg
    - 逐项 `{{g.items}}` 为 `a`
      - article aria-label=“{{a.label}}”
        - a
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
- button type=“button”
  - svg
  - “新建终端”
- 若 `{{showMenu}}`
  - div role=“menu” aria-label=“{{menuLabel}}”
    - 逐项 `{{menuItems}}` 为 `m`
      - button role=“menuitem” type=“button”
        - svg
        - “{{m.label}}”
- nav aria-label=“主导航”
  - 逐项 `{{tabs}}` 为 `t`
    - a
      - svg
      - 若 `{{t.hasBadge}}`
        - span aria-label=“2 个等你处理” “2”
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
- “未读”
- “已置顶”
- “?”
- “回复按键”
- “新建终端”
- “主导航”
- “2 个等你处理”
- “2”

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
- “B”
- “发布 Relay Worker”
- “claude · sigo · MacBook Pro”
- “2 小时”
- “Worker 已发布，健康检查通过。”
- “置顶 · 2”
- “等你处理 · 1”
- “等你处理 · 2”
- “电脑卡顿排查”
- “12 分钟”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “已完成 · 1”
- “S”
- “盘点终端快捷键”
- “sigo · MacBook Pro”
- “1 小时”
- “已整理常用快捷键。”
- “进行中 · 3”
- “E”
- “审查 MR 769”
- “codex · edgex-web · MacBook Pro”
- “6 分钟”
- “正在看 src/auth/session.ts 的过期判断，已经发现 2 处可疑写法。”
- “指标接口”
- “claude · service-api · vps-tokyo”
- “23 分钟”
- “go test ./metrics/... 通过，正在给 /v1/metrics 补分页参数。”
- “空闲 · 1”
- “检查 GitHub Runner”
- “sigla · MacBook Pro”
- “等待下一项任务。”
- “取消置顶”
- “M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1zM3 3l18 18”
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
- “Inbox”
- “M3.5 13.5l2.6-7.2A2 2 0 0 1 8 5h8a2 2 0 0 1 1.9 1.3l2.6 7.2V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18zM3.5 13.5H8l1.5 2.5h5l1.5-2.5h4.5”
- “Spaces”
- “M3.5 4.5h17v15h-17zM12 4.5v15M12 12h8.5”
- “电脑”
- “M4 5h16v10H4zM2 19h20”
- “发布 Relay Worker 的操作”
