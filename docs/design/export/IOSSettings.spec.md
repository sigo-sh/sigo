<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 设置（IOSSettings）

- 源码：[IOSSettings.dc.html](../IOSSettings.dc.html)
- 源码哈希：`sha256:a92ca7c37f5ba6a1`
- 页面标题：Sigo iOS 设置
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
| — | ios | implemented | 6 |
| — | android | implemented | 6 |

状态截图（`docs/design/export/IOSSettings/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSSettings/default.dark.png` |
| 默认 | light | `IOSSettings/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-switch-off`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--accent-dim`、`--danger`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-switch-off`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- button type=“button” “完成”
- h1 “设置”
- 逐项 `{{groups}}` 为 `g`
  - section
    - “{{g.label}}”
    - 逐项 `{{g.rows}}` 为 `r`
      - 若 `{{r.isLink}}`
        - a
          - 若 `{{r.isDot}}`
          - 若 `{{r.isIcon}}`
            - svg
          - “{{r.label}}”
          - 若 `{{r.hasSub}}` “{{r.sub}}”
          - “{{r.value}}”
          - 若 `{{r.isNav}}`
            - svg
      - 若 `{{r.isSwitch}}`
        - svg
        - “{{r.label}}”
        - “{{r.sub}}”
        - button role=“switch” aria-label=“{{r.label}}” aria-checked=“{{r.on}}” type=“button”
    - 若 `{{g.hasFoot}}`
      - p “{{g.foot}}”

## 文案

### 模板

- “完成”
- “设置”

### 脚本（默认数据与按状态切换的文案）

- “M12 5v14M5 12h14”
- “M5 11a7 7 0 0 1 14 0v1M8.5 20c1-2 1.5-4.5 1.5-7a2 2 0 0 1 4 0c0 3-.5 5.5-1.5 8M16 19c.4-1.5.6-3.5.6-6”
- “M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM9 12l2 2 4-4”
- “M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4”
- “M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M8.5 12l2.5 2.5 4.5-5”
- “M3 7h18v10H3zM6.5 10.5h1M10 10.5h1M13.5 10.5h1M17 10.5h.5M8 14h8”
- “M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21”
- “M7 8h12l-3-3M17 16H5l3 3”
- “M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l4-4-4-4M14 12H4”
- “账号”
- “GitHub 登录 · 官方服务器”
- “电脑”
- “在电脑上装 Sigo 并登录同一账号即可添加。和电脑在同一网络时自动直连，更快。”
- “MacBook Pro”
- “在线 · 局域网直连 · 14 个终端”
- “在线 · 中继 · 端到端加密”
- “离线 3 天”
- “通知”
- “等你处理”
- “锁屏显示问题摘要”
- “完成”
- “只在离开电脑时提醒”
- “输入”
- “按键栏”
- “3 页 · 18 键”
- “听写”
- “Apple 本机”
