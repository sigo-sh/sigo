<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · Bot 会话（DeskBotChat）

- 源码：[DeskBotChat.dc.html](../DeskBotChat.dc.html)
- 源码哈希：`sha256:e9cb39b1a8c9abdc`
- 页面标题：Desktop · Bot 会话
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desktop / web | "desktop" |
| `panel` | 枚举 | closed / tasks / library | "closed" |
| `env` | 枚举 | online / localOffline / quotaExhausted | "online" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desktop，panel=closed / tasks / library，env=online | desktop | not-started | 0 |
| platform=desktop，panel=closed，env=localOffline / quotaExhausted | desktop | not-started | 0 |
| platform=web，panel=tasks，env=online | web | not-started | 0 |

状态截图（运行 `pnpm design:render DeskBotChat` 生成到 `docs/design/export/DeskBotChat/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desktop，panel=closed，env=online | dark | `DeskBotChat/platform-desktop__panel-closed__env-online.dark.png` |
| platform=desktop，panel=closed，env=online | light | `DeskBotChat/platform-desktop__panel-closed__env-online.light.png` |
| platform=desktop，panel=tasks，env=online | dark | `DeskBotChat/platform-desktop__panel-tasks__env-online.dark.png` |
| platform=desktop，panel=tasks，env=online | light | `DeskBotChat/platform-desktop__panel-tasks__env-online.light.png` |
| platform=desktop，panel=library，env=online | dark | `DeskBotChat/platform-desktop__panel-library__env-online.dark.png` |
| platform=desktop，panel=library，env=online | light | `DeskBotChat/platform-desktop__panel-library__env-online.light.png` |
| platform=desktop，panel=closed，env=localOffline | dark | `DeskBotChat/platform-desktop__panel-closed__env-localOffline.dark.png` |
| platform=desktop，panel=closed，env=localOffline | light | `DeskBotChat/platform-desktop__panel-closed__env-localOffline.light.png` |
| platform=desktop，panel=closed，env=quotaExhausted | dark | `DeskBotChat/platform-desktop__panel-closed__env-quotaExhausted.dark.png` |
| platform=desktop，panel=closed，env=quotaExhausted | light | `DeskBotChat/platform-desktop__panel-closed__env-quotaExhausted.light.png` |
| platform=web，panel=tasks，env=online | dark | `DeskBotChat/platform-web__panel-tasks__env-online.dark.png` |
| platform=web，panel=tasks，env=online | light | `DeskBotChat/platform-web__panel-tasks__env-online.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，platform={{platform}}，bots={{shellBots}}，bot-selected=Iris）
- **BotDecisionCard**（theme={{theme}}，platform=desk，kind=delivery，state=open，preview=ready）
- **BotDecisionCard**（theme={{theme}}，platform=desk，kind=guardrail，state=open）

## Token

`--accent`、`--elevation-rest`、`--elevation-sidebar`、`--fg`、`--fg-bot-1`、`--fg-muted`、`--fg-on-accent`、`--fg-on-primary`、`--fg-subtle`、`--fill-primary`、`--fill-regular`、`--fill-strong`、`--font-mono`、`--font-sans`、`--line`、`--line-hair`、`--radius-bubble`、`--radius-capsule`、`--radius-card`、`--radius-panel`、`--radius-tile`、`--status-active`、`--status-attention`、`--status-done`、`--status-idle`、`--surface-canvas`、`--surface-float`、`--surface-ground`、`--surface-vibrancy`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- main aria-label=“Iris 的会话”
  - header
    - button aria-expanded=“{{panelOpen}}” type=“button”
      - svg
      - “Iris”
      - “{{pillNote}}”
    - button aria-label=“主页” aria-pressed=“{{panelOpen}}” type=“button”
      - svg
  - “Linear 上 ENG-212：Safari 里支付按钮点了没反应，修一下。”
  - p
    - “收到，建成任务”
    - “#41”
    - “。先复现，再修，修完把证据一起给你。”
  - p “修好了。根因是 Safari 对 click 的延迟合成，改成 pointerup 触发。VoiceOver 那条没有自动化，要你看一眼。”
  - 组件 **BotDecisionCard**
  - button aria-expanded=“false” type=“button”
    - “工作了 6m”
    - svg
  - p
    - “另外”
    - “#43”
    - “的索引迁移要动生产库，按护栏得你批准：”
  - 组件 **BotDecisionCard**
  - 若 `{{isOffline}}`
    - div role=“status”
      - “MacBook 离线 · 2 个事件排队，上线后接着干”
      - button type=“button” “移到云环境”
  - 若 `{{isLocked}}`
    - section aria-label=“Iris 已暂停”
      - svg
      - “本月云时长用完，Iris 已暂停”
      - “新事件会排队，1 月 1 日恢复。历史、任务、交付证据和终端照常能看。”
      - button type=“button” “查看套餐”
      - button type=“button” “移回本机”
  - 若 `{{hasInput}}`
    - button aria-label=“添加附件” type=“button”
      - svg
    - label
      - “给 Iris 发消息”
      - textarea placeholder=“给 Iris 派活、追问或说一句改设置”
    - button aria-label=“按住说话” type=“button”
      - svg
    - button aria-label=“发送” type=“button”
      - svg
  - 若 `{{hasPanel}}`
    - aside aria-label=“Iris 主页”
      - button aria-label=“Bot 设置” type=“button”
        - svg
      - button aria-label=“收起主页” type=“button”
        - svg
      - svg
      - h2 “Iris”
      - “{{homeStatus}}”
      - 若 `{{hasUsageHint}}` “云时长本月剩 20%”
      - div role=“tablist” aria-label=“主页”
        - 逐项 `{{tabs}}` 为 `t`
          - button role=“tab” aria-selected=“{{t.selected}}” type=“button” “{{t.label}}”
      - 若 `{{isTasks}}`
        - 逐项 `{{taskGroups}}` 为 `g`
          - section aria-label=“{{g.label}}”
            - h3
              - “{{g.label}}”
              - “{{g.count}}”
            - 逐项 `{{g.items}}` 为 `i`
              - a
                - 若 `{{i.needs}}`
                  - svg
                - 若 `{{i.work}}`
                  - svg
                - 若 `{{i.wait}}`
                  - svg
                - 若 `{{i.plan}}`
                  - svg
                - “{{i.id}}”
                - “{{i.title}}”
                - 若 `{{i.hasTag}}` “{{i.tag}}”
        - a
          - svg
          - “已完成 12”
          - svg
      - 若 `{{isLibrary}}`
        - section aria-label=“交付物”
          - h3 “交付物”
          - 逐项 `{{deliverables}}` 为 `d`
            - a
              - 若 `{{d.isPr}}`
                - svg
              - 若 `{{d.isShot}}`
                - svg
              - 若 `{{d.isPreview}}`
                - svg
              - “{{d.title}}”
              - “{{d.meta}}”
        - section aria-label=“规则与记忆”
          - h3 “规则与记忆”
          - 逐项 `{{docs}}` 为 `f`
            - a
              - svg
              - “{{f.name}}”
              - “{{f.meta}}”

## 文案

### 模板

- “Iris 的会话”
- “Iris”
- “主页”
- “Linear 上 ENG-212：Safari 里支付按钮点了没反应，修一下。”
- “收到，建成任务”
- “#41”
- “。先复现，再修，修完把证据一起给你。”
- “修好了。根因是 Safari 对 click 的延迟合成，改成 pointerup 触发。VoiceOver 那条没有自动化，要你看一眼。”
- “工作了 6m”
- “另外”
- “#43”
- “的索引迁移要动生产库，按护栏得你批准：”
- “MacBook 离线 · 2 个事件排队，上线后接着干”
- “移到云环境”
- “Iris 已暂停”
- “本月云时长用完，Iris 已暂停”
- “新事件会排队，1 月 1 日恢复。历史、任务、交付证据和终端照常能看。”
- “查看套餐”
- “移回本机”
- “添加附件”
- “给 Iris 发消息”
- “给 Iris 派活、追问或说一句改设置”
- “按住说话”
- “发送”
- “Iris 主页”
- “Bot 设置”
- “收起主页”
- “云时长本月剩 20%”
- “已完成 12”
- “交付物”
- “规则与记忆”

### 脚本（默认数据与按状态切换的文案）

- “M”
- “MacBook 离线 · 2 个事件排队”
- “已暂停 · 云时长用完”
- “1 个任务进行中 · 云环境”
- “本机 · 离线”
- “云环境 · 已暂停”
- “云环境”
- “任务”
- “资料”
- “等你处理”
- “Safari 支付按钮点击无响应”
- “待验收”
- “给 orders 表补索引”
- “护栏”
- “进行中”
- “结账页首屏慢 1.2s”
- “优惠券叠加规则”
- “等 CI”
- “计划中”
- “下线旧版支付 SDK”
- “PR #10812 修复 Safari 支付点击”
- “#41 · 18 分钟前”
- “实时预览 pay-41”
- “#41 · 云环境”
- “QA 截图 3 张、录屏 1 段”
- “PR #10806 优惠券叠加”
- “#40 · 昨天”
- “SOUL.md”
- “职责与规则 · 你 3 天前改过”
- “MEMORY.md”
- “记忆 · Iris 今天记了 2 条”
