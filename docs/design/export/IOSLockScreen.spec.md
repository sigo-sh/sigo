<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 锁屏通知与实时活动（IOSLockScreen）

- 源码：[IOSLockScreen.dc.html](../IOSLockScreen.dc.html)
- 源码哈希：`sha256:11239d59cab42c5e`
- 页面标题：Sigo iOS 锁屏通知
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：固定外观（画板没有 theme 属性）

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `scene` | 枚举 | terminal / bots | "terminal" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| scene=terminal | ios | implemented | 2 |
| scene=bots | ios | not-started | 0 |

状态截图（运行 `pnpm design:render IOSLockScreen` 生成到 `docs/design/export/IOSLockScreen/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| scene=terminal | fixed | `IOSLockScreen/scene-terminal.fixed.png` |
| scene=bots | fixed | `IOSLockScreen/scene-bots.fixed.png` |

## 共享组件

不引用共享组件。

## Token

`--fg`、`--fg-bot-1`、`--fg-bot-2`、`--fg-bot-3`、`--fg-bot-4`、`--fg-bot-5`、`--fg-muted`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--status-active`、`--status-attention`、`--status-done`、`--surface-glass`、`--surface-terminal`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--status-active`、`--status-attention`、`--status-done`、`--surface-glass`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 若 `{{isTerminal}}`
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
      - button type=“button”
        - “1”
        - “记为未验证，推进 done”
      - button type=“button”
        - “2”
        - “先等我在 Android 上测完”
      - button type=“button” “回复…”
    - “回复需要 Face ID 解锁后才会送达。”
  - section aria-label=“通知：审查 MR 769 完成”
    - “审查 MR 769 完成 · 3 条建议”
    - “12 分钟前”
- 若 `{{isBots}}`
  - “12月3日 星期四”
  - “9:41”
  - section aria-label=“实时活动：Bots”
    - 逐项 `{{laAvatars}}` 为 `a`
      - svg
    - “Bots”
    - “3”
    - “个任务进行中 ·”
    - “2”
    - “个等你”
    - “实时”
  - section aria-label=“时效性通知：Iris 等你批准”
    - svg
    - “Iris”
    - “2 分钟前”
    - “#43 给 orders 表补索引 · 护栏”
    - “要在生产库执行索引迁移，等你批准。打开 Sigo 查看后批准。”
    - svg
    - “时效性通知 · 锁屏上不能批准”
  - section aria-label=“通知：Iris 问你一个问题”
    - svg
    - “Iris”
    - “刚刚”
    - “#41 Safari 支付按钮 · 提问”
    - “顺便把 Chrome 偶发的支付失败也修了吗？”
    - div role=“group” aria-label=“快速回复”
      - button type=“button” “一起修”
      - button type=“button” “先不管”
      - button type=“button” “回复…”
  - section aria-label=“通知：Iris 交付待验收”
    - svg
    - “Iris”
    - “6 分钟前”
    - “#41 Safari 支付按钮点击无响应 · 交付”
    - “修好了，测试全过，等你验收。”
  - section aria-label=“通知：Sentry 值班 任务失败”
    - svg
    - “Sentry 值班”
    - “18 分钟前”
    - “#44 排查 Sentry #88190 · 失败”
    - “连不上 staging 数据库，停下了。要换个方向或取消吗？”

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
- “记为未验证，推进 done”
- “先等我在 Android 上测完”
- “回复…”
- “回复需要 Face ID 解锁后才会送达。”
- “通知：审查 MR 769 完成”
- “审查 MR 769 完成 · 3 条建议”
- “12 分钟前”
- “12月3日 星期四”
- “实时活动：Bots”
- “Bots”
- “个任务进行中 ·”
- “个等你”
- “时效性通知：Iris 等你批准”
- “Iris”
- “2 分钟前”
- “#43 给 orders 表补索引 · 护栏”
- “要在生产库执行索引迁移，等你批准。打开 Sigo 查看后批准。”
- “时效性通知 · 锁屏上不能批准”
- “通知：Iris 问你一个问题”
- “刚刚”
- “#41 Safari 支付按钮 · 提问”
- “顺便把 Chrome 偶发的支付失败也修了吗？”
- “快速回复”
- “一起修”
- “先不管”
- “通知：Iris 交付待验收”
- “6 分钟前”
- “#41 Safari 支付按钮点击无响应 · 交付”
- “修好了，测试全过，等你验收。”
- “通知：Sentry 值班 任务失败”
- “Sentry 值班”
- “18 分钟前”
- “#44 排查 Sentry #88190 · 失败”
- “连不上 staging 数据库，停下了。要换个方向或取消吗？”

### 脚本（默认数据与按状态切换的文案）

- “M”
