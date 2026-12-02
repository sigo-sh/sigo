<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Android · Inbox（AndroidInbox）

- 源码：[AndroidInbox.dc.html](../AndroidInbox.dc.html)
- 源码哈希：`sha256:4e3e69db2b4adf65`
- 页面标题：Sigo Android Inbox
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
| — | android | partial | 3 |

状态截图（`docs/design/export/AndroidInbox/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `AndroidInbox/default.dark.png` |
| 默认 | light | `AndroidInbox/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--danger`、`--elevation-overlay`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-accent-dim`、`--fg-on-danger`、`--fg-on-tile-`、`--fg-subtle`、`--fill-key`、`--line`、`--status-attention`、`--status-attention-ring`、`--surface-canvas`、`--surface-card`、`--tile-`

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
          - “{{a.meta}}”
          - 若 `{{a.unread}}` “未读”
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
- “等你处理 · 2”
- “H”
- “SIGO-13 收尾”
- “claude · sigo-13 · MacBook Pro”
- “4 分钟”
- “把 Android 只读、接管、输入记为「未验证项」，并推进 done 吗？”
- “电脑卡顿排查”
- “claude · sigo · MacBook Pro”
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
