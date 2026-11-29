<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 锁屏通知与实时活动（IOSLockScreen）

- 源码：[IOSLockScreen.dc.html](../IOSLockScreen.dc.html)
- 源码哈希：`sha256:3fe5e21c27162cad`
- 页面标题：Sigo iOS 锁屏通知
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：固定外观（画板没有 theme 属性）

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

画板没有属性。

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | ios | implemented | 1 |

状态截图（`docs/design/export/IOSLockScreen/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | fixed | `IOSLockScreen/default.fixed.png` |

## 共享组件

不引用共享组件。

## Token

`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--status-active`、`--status-attention`、`--status-done`、`--surface-glass`、`--surface-terminal`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--status-active`、`--status-attention`、`--status-done`、`--surface-glass`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- “11月24日 星期二”
- “9:41”
- section aria-label=“实时活动：Sigo”
  - svg
  - “Sigo · 2 台电脑”
  - “实时”
  - “2”
  - “等你处理”
  - “3”
  - “进行中”
  - “4”
  - “今天完成”
- section aria-label=“通知：SIGO-13 收尾在等你”
  - svg
  - “SIGO-13 收尾 在等你”
  - “4 分钟前”
  - “sigo · MacBook Pro”
  - pre
    - “?”
    - “把它们记为「未验证项」并推进 done 吗？ ❯ 1 记为未验证，推进 done 2 先等我在 Android 上测完 3 其他回复…”
  - div role=“group” aria-label=“通知操作”
    - button type=“button” “1”
    - button type=“button” “2”
    - button type=“button” “⏎”
    - button type=“button” “回复…”
  - “按键需要 Face ID 解锁后才会送达。”
- section aria-label=“通知：审查 MR 769 完成”
  - “审查 MR 769 完成 · 3 条建议”
  - “12 分钟前”

## 文案

### 模板

- “11月24日 星期二”
- “9:41”
- “实时活动：Sigo”
- “Sigo · 2 台电脑”
- “实时”
- “2”
- “等你处理”
- “3”
- “进行中”
- “4”
- “今天完成”
- “通知：SIGO-13 收尾在等你”
- “SIGO-13 收尾 在等你”
- “4 分钟前”
- “sigo · MacBook Pro”
- “?”
- “把它们记为「未验证项」并推进 done 吗？ ❯ 1 记为未验证，推进 done 2 先等我在 Android 上测完 3 其他回复…”
- “通知操作”
- “1”
- “⏎”
- “回复…”
- “按键需要 Face ID 解锁后才会送达。”
- “通知：审查 MR 769 完成”
- “审查 MR 769 完成 · 3 条建议”
- “12 分钟前”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
