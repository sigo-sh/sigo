<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 新建 Bot（DeskBotNew）

- 源码：[DeskBotNew.dc.html](../DeskBotNew.dc.html)
- 源码哈希：`sha256:451ff8bb8bf72258`
- 页面标题：Desktop · 新建 Bot
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desktop / web | "desktop" |
| `step` | 枚举 | dialog / firstMessage | "dialog" |
| `env` | 枚举 | local / cloudTrial / cloudExhausted | "local" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desktop，step=dialog，env=local / cloudTrial / cloudExhausted | desktop | not-started | 0 |
| platform=desktop，step=firstMessage，env=local / cloudTrial | desktop | not-started | 0 |
| platform=web，step=dialog，env=local | web | not-started | 0 |

状态截图（运行 `pnpm design:render DeskBotNew` 生成到 `docs/design/export/DeskBotNew/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desktop，step=dialog，env=local | dark | `DeskBotNew/platform-desktop__step-dialog__env-local.dark.png` |
| platform=desktop，step=dialog，env=local | light | `DeskBotNew/platform-desktop__step-dialog__env-local.light.png` |
| platform=desktop，step=dialog，env=cloudTrial | dark | `DeskBotNew/platform-desktop__step-dialog__env-cloudTrial.dark.png` |
| platform=desktop，step=dialog，env=cloudTrial | light | `DeskBotNew/platform-desktop__step-dialog__env-cloudTrial.light.png` |
| platform=desktop，step=dialog，env=cloudExhausted | dark | `DeskBotNew/platform-desktop__step-dialog__env-cloudExhausted.dark.png` |
| platform=desktop，step=dialog，env=cloudExhausted | light | `DeskBotNew/platform-desktop__step-dialog__env-cloudExhausted.light.png` |
| platform=desktop，step=firstMessage，env=local | dark | `DeskBotNew/platform-desktop__step-firstMessage__env-local.dark.png` |
| platform=desktop，step=firstMessage，env=local | light | `DeskBotNew/platform-desktop__step-firstMessage__env-local.light.png` |
| platform=desktop，step=firstMessage，env=cloudTrial | dark | `DeskBotNew/platform-desktop__step-firstMessage__env-cloudTrial.dark.png` |
| platform=desktop，step=firstMessage，env=cloudTrial | light | `DeskBotNew/platform-desktop__step-firstMessage__env-cloudTrial.light.png` |
| platform=web，step=dialog，env=local | dark | `DeskBotNew/platform-web__step-dialog__env-local.dark.png` |
| platform=web，step=dialog，env=local | light | `DeskBotNew/platform-web__step-dialog__env-local.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，platform={{platform}}，bots=populated，plan={{plan}}，bot-add={{botAdd}}，bot-selected={{botSelected}}，offline-machine={{offlineMachine}}，offline-for={{offlineFor}}）
- **BotDecisionCard**（theme={{theme}}，platform=desk，kind=setting，state=open，item=repo）
- **BotDecisionCard**（theme={{theme}}，platform=desk，kind=setting，state=open，item=connect）

## Token

`--accent`、`--accent-dim`、`--elevation-modal`、`--elevation-rest`、`--fg`、`--fg-bot-5`、`--fg-muted`、`--fg-on-accent`、`--fg-on-accent-dim`、`--fg-on-primary`、`--fg-subtle`、`--fill-primary`、`--fill-regular`、`--fill-scrim`、`--fill-selected`、`--font-sans`、`--line-hair`、`--radius-bubble`、`--radius-capsule`、`--radius-card`、`--radius-panel`、`--surface-canvas`、`--surface-card`、`--surface-float`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- 若 `{{isDialog}}`
  - section role=“dialog” aria-modal=“true”
    - header
      - h2 “新建 Bot”
      - button aria-label=“关闭” type=“button”
        - svg
    - div role=“radiogroup” aria-label=“模板”
      - 逐项 `{{templates}}` 为 `t`
        - button role=“radio” aria-checked=“{{t.on}}” type=“button” “{{t.label}}”
    - svg
    - button aria-label=“换一个头像” type=“button” title=“换一个头像”
      - svg
    - label
      - “名字”
      - input
    - label
      - “它负责什么”
      - “· 可选”
      - textarea “接 Linear 和 GitHub 上指派给它的 issue，开分支修好，带证据提 PR。”
    - “运行在”
    - div role=“radiogroup” aria-label=“运行在”
      - 逐项 `{{envs}}` 为 `e`
        - button role=“radio” aria-checked=“{{e.on}}” type=“button”
          - 若 `{{e.isLocal}}`
            - svg
          - 若 `{{e.isCloud}}`
            - svg
          - “{{e.name}}”
          - 若 `{{e.hasUpgrade}}`
            - a → DeskSettingsNav “升级 Pro”
          - “{{e.desc}}”
          - “{{e.note}}”
    - “Agent”
    - “Claude Code”
    - “本机检测到 · 用你自己的订阅”
    - button aria-expanded=“false” type=“button” “更改”
    - footer
      - a
        - svg
        - “从文件导入 SOUL.md、MEMORY.md、AGENTS.md”
      - button type=“button” “取消”
      - button type=“button”
        - “创建”
        - kbd “⌘⏎”
- 若 `{{isFirst}}`
  - main aria-label=“Nova 的会话”
    - header
      - button aria-expanded=“false” type=“button”
        - svg
        - “Nova”
        - “{{pillNote}}”
        - svg
    - div role=“separator” aria-label=“新建” “{{createdNote}}”
    - p “我是 Nova，负责把 issue 修成带证据的 PR。开工前还差两样，点一下就好：”
    - 组件 **BotDecisionCard**
    - 组件 **BotDecisionCard**
    - p
      - svg
      - “默认开启 3 条护栏：合并主分支要你批准、遇到登录或 2FA 先停、单次最长 2 小时。”
      - a “查看”
    - p “都弄好后，我先挑一个小 issue 试跑一次，跑完给你看结果。”
    - button aria-label=“添加附件” type=“button”
      - svg
    - label
      - “给 Nova 发消息”
      - textarea placeholder=“也可以直接说：只接带 bug 标签的 issue”
    - button aria-label=“按住说话” type=“button”
      - svg
    - button aria-label=“发送” type=“button”
      - svg

## 文案

### 模板

- “新建 Bot”
- “关闭”
- “模板”
- “换一个头像”
- “名字”
- “它负责什么”
- “· 可选”
- “接 Linear 和 GitHub 上指派给它的 issue，开分支修好，带证据提 PR。”
- “运行在”
- “升级 Pro”
- “Agent”
- “Claude Code”
- “本机检测到 · 用你自己的订阅”
- “更改”
- “从文件导入 SOUL.md、MEMORY.md、AGENTS.md”
- “取消”
- “创建”
- “⌘⏎”
- “Nova 的会话”
- “Nova”
- “新建”
- “我是 Nova，负责把 issue 修成带证据的 PR。开工前还差两样，点一下就好：”
- “默认开启 3 条护栏：合并主分支要你批准、遇到登录或 2FA 先停、单次最长 2 小时。”
- “查看”
- “都弄好后，我先挑一个小 issue 试跑一次，跑完给你看结果。”
- “添加附件”
- “给 Nova 发消息”
- “也可以直接说：只接带 bug 标签的 issue”
- “按住说话”
- “发送”

### 脚本（默认数据与按状态切换的文案）

- “M”
- “本机”
- “电脑休眠或离线时暂停，回来接着干”
- “MacBook Pro 离线 · 永久免费”
- “MacBook Pro 在线 · 永久免费”
- “云环境”
- “24/7 在线，合上电脑也在干”
- “免费体验已用完”
- “免费体验剩 4 小时 12 分 · 首次选择自动创建”
- “Nova”
- “还差两样就能开工”
- “刚刚”
- “MacBook Pro”
- “离线 2 小时”
- “Issue → PR”
- “Sentry 救火”
- “PR 验收”
- “空白”
- “刚刚创建 · 运行在云环境 cloud-1”
- “刚刚创建 · 运行在 MacBook Pro”
