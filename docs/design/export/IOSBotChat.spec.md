<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · Bot 会话（IOSBotChat）

- 源码：[IOSBotChat.dc.html](../IOSBotChat.dc.html)
- 源码哈希：`sha256:570545374680b458`
- 页面标题：iOS · Bot 会话
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `page` | 枚举 | chat / card | "chat" |
| `sheet` | 枚举 | none / half / full | "none" |
| `voice` | 枚举 | idle / recording / transcribed | "idle" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| page=chat，sheet=none / half / full，voice=idle | ios | not-started | 0 |
| page=chat，sheet=none，voice=recording / transcribed | ios | not-started | 0 |
| page=card | ios | not-started | 0 |

状态截图（运行 `pnpm design:render IOSBotChat` 生成到 `docs/design/export/IOSBotChat/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| page=chat，sheet=none，voice=idle | dark | `IOSBotChat/page-chat__sheet-none__voice-idle.dark.png` |
| page=chat，sheet=none，voice=idle | light | `IOSBotChat/page-chat__sheet-none__voice-idle.light.png` |
| page=chat，sheet=half，voice=idle | dark | `IOSBotChat/page-chat__sheet-half__voice-idle.dark.png` |
| page=chat，sheet=half，voice=idle | light | `IOSBotChat/page-chat__sheet-half__voice-idle.light.png` |
| page=chat，sheet=full，voice=idle | dark | `IOSBotChat/page-chat__sheet-full__voice-idle.dark.png` |
| page=chat，sheet=full，voice=idle | light | `IOSBotChat/page-chat__sheet-full__voice-idle.light.png` |
| page=chat，sheet=none，voice=recording | dark | `IOSBotChat/page-chat__sheet-none__voice-recording.dark.png` |
| page=chat，sheet=none，voice=recording | light | `IOSBotChat/page-chat__sheet-none__voice-recording.light.png` |
| page=chat，sheet=none，voice=transcribed | dark | `IOSBotChat/page-chat__sheet-none__voice-transcribed.dark.png` |
| page=chat，sheet=none，voice=transcribed | light | `IOSBotChat/page-chat__sheet-none__voice-transcribed.light.png` |
| page=card | dark | `IOSBotChat/page-card.dark.png` |
| page=card | light | `IOSBotChat/page-card.light.png` |

## 共享组件

- **BotDecisionCard**（theme={{theme}}，platform=ios，kind=guardrail，state=open）
- **BotDecisionCard**（theme={{theme}}，platform=ios，kind=delivery，state=open，preview=ready）

## Token

`--accent`、`--elevation-modal`、`--fg`、`--fg-bot-1`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-key`、`--fill-scrim`、`--fill-segment`、`--fill-segment-on`、`--fill-strong`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--status-idle`、`--surface-card`、`--surface-glass`、`--surface-grouped`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 若 `{{isChat}}`
  - header
    - a aria-label=“返回 Bots” → IOSBotsList
      - svg
    - button aria-expanded=“{{sheetOpen}}” type=“button”
      - svg
      - “Iris”
      - svg
  - “Safari 支付按钮那个修得怎么样了？”
  - p “修好了，交付卡在任务里，等你验收。”
  - button aria-expanded=“false” type=“button”
    - svg
    - “工作了 6m”
    - svg
  - p
    - “#43”
    - “的索引迁移要动生产库，得你批准：”
  - 组件 **BotDecisionCard**
  - 若 `{{isTranscribed}}` “听写结果在输入框里，看过再发送”
  - 若 `{{isRecording}}`
    - div role=“status”
      - 逐项 `{{wave}}` 为 `w`
      - “0:04”
  - 若 `{{notRecording}}`
    - label
      - “给 Iris 发消息”
      - “{{field}}”
  - 若 `{{isTranscribed}}`
    - button aria-label=“发送” type=“button”
      - svg
  - button aria-label=“按住说话” type=“button”
    - svg
  - 若 `{{isRecording}}` “松开转成文字，不会自动发送 · 上滑取消”
  - 若 `{{sheetOpen}}`
    - section role=“dialog” aria-label=“Iris 主页”
      - svg
      - “Iris”
      - “1 个任务进行中 · 云环境”
      - button aria-label=“Bot 设置” type=“button”
        - svg
      - div role=“tablist” aria-label=“主页”
        - button role=“tab” aria-selected=“true” type=“button” “任务”
        - button role=“tab” aria-selected=“false” type=“button” “资料”
      - 逐项 `{{taskGroups}}` 为 `g`
        - section aria-label=“{{g.label}}”
          - h3 “{{g.label}} {{g.count}}”
          - 逐项 `{{g.items}}` 为 `i`
            - a
              - “{{i.id}}”
              - “{{i.title}}”
              - 若 `{{i.hasTag}}` “{{i.tag}}”
      - 若 `{{isFull}}`
        - a
          - “已完成 12”
          - svg
- 若 `{{isCard}}`
  - header
    - a aria-label=“关闭”
      - svg
    - “Iris · 待验收”
    - “还有 1 个等你”
    - a aria-label=“进入终端” → IOSTerminal
      - svg
  - 组件 **BotDecisionCard**

## 文案

### 模板

- “返回 Bots”
- “Iris”
- “Safari 支付按钮那个修得怎么样了？”
- “修好了，交付卡在任务里，等你验收。”
- “工作了 6m”
- “#43”
- “的索引迁移要动生产库，得你批准：”
- “听写结果在输入框里，看过再发送”
- “0:04”
- “给 Iris 发消息”
- “发送”
- “按住说话”
- “松开转成文字，不会自动发送 · 上滑取消”
- “Iris 主页”
- “1 个任务进行中 · 云环境”
- “Bot 设置”
- “主页”
- “任务”
- “资料”
- “已完成 12”
- “关闭”
- “Iris · 待验收”
- “还有 1 个等你”
- “进入终端”

### 脚本（默认数据与按状态切换的文案）

- “M”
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
- “顺便把 Chrome 偶发失败也开个任务，不急”
- “给 Iris 发消息”
