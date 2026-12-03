<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · Bots（IOSBotsList）

- 源码：[IOSBotsList.dc.html](../IOSBotsList.dc.html)
- 源码哈希：`sha256:549650b053ebcb66`
- 页面标题：iOS · Bots
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | ios / android | "ios" |
| `bots` | 枚举 | empty / populated / localOffline / quotaExhausted | "populated" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=ios，bots=empty / populated / localOffline / quotaExhausted | ios | not-started | 0 |
| platform=android，bots=empty / populated | android | not-started | 0 |

状态截图（运行 `pnpm design:render IOSBotsList` 生成到 `docs/design/export/IOSBotsList/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=ios，bots=empty | dark | `IOSBotsList/platform-ios__bots-empty.dark.png` |
| platform=ios，bots=empty | light | `IOSBotsList/platform-ios__bots-empty.light.png` |
| platform=ios，bots=populated | dark | `IOSBotsList/platform-ios__bots-populated.dark.png` |
| platform=ios，bots=populated | light | `IOSBotsList/platform-ios__bots-populated.light.png` |
| platform=ios，bots=localOffline | dark | `IOSBotsList/platform-ios__bots-localOffline.dark.png` |
| platform=ios，bots=localOffline | light | `IOSBotsList/platform-ios__bots-localOffline.light.png` |
| platform=ios，bots=quotaExhausted | dark | `IOSBotsList/platform-ios__bots-quotaExhausted.dark.png` |
| platform=ios，bots=quotaExhausted | light | `IOSBotsList/platform-ios__bots-quotaExhausted.light.png` |
| platform=android，bots=empty | dark | `IOSBotsList/platform-android__bots-empty.dark.png` |
| platform=android，bots=empty | light | `IOSBotsList/platform-android__bots-empty.light.png` |
| platform=android，bots=populated | dark | `IOSBotsList/platform-android__bots-populated.dark.png` |
| platform=android，bots=populated | light | `IOSBotsList/platform-android__bots-populated.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--danger`、`--elevation-floating`、`--fg`、`--fg-bot-1`、`--fg-bot-2`、`--fg-bot-3`、`--fg-bot-4`、`--fg-bot-5`、`--fg-muted`、`--fg-on-danger`、`--fg-subtle`、`--fill-badge`、`--fill-selected`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-attention`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--surface-grouped`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- button aria-label=“新建 Bot” type=“button”
  - svg
- h1 “Bots”
- 若 `{{isEmpty}}`
  - “还没有 Bot”
  - a “新建 Bot”
- 若 `{{hasList}}`
  - ul aria-label=“Bot 列表”
    - 逐项 `{{bots}}` 为 `b`
      - li
        - a aria-label=“{{b.label}}” → IOSBotChat
          - svg
          - “{{b.name}}”
          - “{{b.time}}”
          - “{{b.last}}”
          - 若 `{{b.hasCount}}`
            - span aria-label=“{{b.countLabel}}” “{{b.count}}”
- nav aria-label=“主导航”
  - 逐项 `{{tabs}}` 为 `t`
    - a aria-current=“{{t.current}}”
      - 若 `{{t.isInbox}}`
        - svg
      - 若 `{{t.isBots}}`
        - svg
      - 若 `{{t.isSpaces}}`
        - svg
      - 若 `{{t.hasBadge}}`
        - span aria-label=“{{t.badgeLabel}}” “{{t.badge}}”
      - “{{t.label}}”
  - 若 `{{isIos}}`
    - button aria-label=“跳转到终端” type=“button”
      - svg

## 文案

### 模板

- “新建 Bot”
- “Bots”
- “还没有 Bot”
- “Bot 列表”
- “主导航”
- “跳转到终端”

### 脚本（默认数据与按状态切换的文案）

- “M”
- “件事等你处理”
- “Iris”
- “#43 护栏等你批准”
- “1 分钟”
- “Sentry 值班”
- “在查 Sentry #88213”
- “2 分钟”
- “PR 验收”
- “MacBook 离线 · 排队 2”
- “1 小时”
- “依赖巡检”
- “已暂停”
- “昨天”
- “12 分钟”
- “MacBook 离线 · 排队 1”
- “已暂停 · 云时长用完”
- “3 分钟”
- “验完 PR #10806，没问题”
- “个等你处理”
- “Inbox”
- “Bots”
- “Spaces”
