<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 状态 · 机器离线（IOSStateOffline）

- 源码：[IOSStateOffline.dc.html](../IOSStateOffline.dc.html)
- 源码哈希：`sha256:7c00080a0896bf46`
- 页面标题：Sigo iOS 机器离线
- 分组：iOS 状态
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "light" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | ios | implemented | 0 |

状态截图（`docs/design/export/IOSStateOffline/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSStateOffline/default.dark.png` |
| 默认 | light | `IOSStateOffline/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-offline`、`--fg-on-tile-1`、`--fg-on-tile-4`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-attention`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--tile-1`、`--tile-4`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-offline`、`--fg-on-tile-1`、`--fg-on-tile-4`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--tile-1`、`--tile-4`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- h1 “Inbox”
- div role=“status”
  - “vps-tokyo 连不上”
  - “3 分钟前失联。那台机器上的 agent 照常运行，恢复后这里自动更新。”
  - button type=“button” “重试”
- section
  - “等你处理”
  - “1”
  - a → IOSTerminal
    - “H”
    - “SIGO-13 收尾”
    - “4m”
    - “把 Android 只读、接管、输入记为未验证项，并推进 done 吗？”
    - “sigo · sigo-13 · MacBook Pro”
- section
  - “vps-tokyo · 失联前的状态”
  - 逐项 `{{offline}}` 为 `a`
    - a
      - “S”
      - “{{a.title}}”
      - “{{a.time}}”
      - “{{a.meta}}”
  - p “点开能看到失联前的最后画面，恢复连接前不能输入。”
- nav aria-label=“主导航”
  - a aria-current=“page”
    - svg
    - “Inbox”
  - a → IOSSpaces
    - svg
    - “Spaces”

## 文案

### 模板

- “Inbox”
- “vps-tokyo 连不上”
- “3 分钟前失联。那台机器上的 agent 照常运行，恢复后这里自动更新。”
- “重试”
- “等你处理”
- “1”
- “H”
- “SIGO-13 收尾”
- “4m”
- “把 Android 只读、接管、输入记为未验证项，并推进 done 吗？”
- “sigo · sigo-13 · MacBook Pro”
- “vps-tokyo · 失联前的状态”
- “S”
- “点开能看到失联前的最后画面，恢复连接前不能输入。”
- “主导航”
- “Spaces”

### 脚本（默认数据与按状态切换的文案）

- “指标接口”
- “进行中 · service-api · metrics”
- “日志轮转脚本”
- “空闲 · ops-scripts”
