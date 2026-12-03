<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 套餐与用量（DeskPlanUsage）

- 源码：[DeskPlanUsage.dc.html](../DeskPlanUsage.dc.html)
- 源码哈希：`sha256:a0a0de258040107c`
- 页面标题：Desktop · 套餐与用量
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desktop / web | "desktop" |
| `plan` | 枚举 | freeTrial / pro / quotaExhausted | "pro" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desktop，plan=freeTrial / pro / quotaExhausted | desktop | not-started | 0 |
| platform=web，plan=pro | web | not-started | 0 |

状态截图（运行 `pnpm design:render DeskPlanUsage` 生成到 `docs/design/export/DeskPlanUsage/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desktop，plan=freeTrial | dark | `DeskPlanUsage/platform-desktop__plan-freeTrial.dark.png` |
| platform=desktop，plan=freeTrial | light | `DeskPlanUsage/platform-desktop__plan-freeTrial.light.png` |
| platform=desktop，plan=pro | dark | `DeskPlanUsage/platform-desktop__plan-pro.dark.png` |
| platform=desktop，plan=pro | light | `DeskPlanUsage/platform-desktop__plan-pro.light.png` |
| platform=desktop，plan=quotaExhausted | dark | `DeskPlanUsage/platform-desktop__plan-quotaExhausted.dark.png` |
| platform=desktop，plan=quotaExhausted | light | `DeskPlanUsage/platform-desktop__plan-quotaExhausted.light.png` |
| platform=web，plan=pro | dark | `DeskPlanUsage/platform-web__plan-pro.dark.png` |
| platform=web，plan=pro | light | `DeskPlanUsage/platform-web__plan-pro.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，platform={{platform}}，bots={{shellBots}}，plan={{shellPlan}}）
- **DeskSettingsNav**（theme={{theme}}，page=plan，platform={{platform}}）

## Token

`--accent`、`--elevation-modal`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-regular`、`--fill-scrim`、`--fill-strong`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--radius-panel`、`--status-done`、`--surface-card`、`--surface-card-dim`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- section role=“dialog” aria-label=“设置” aria-modal=“true”
  - aside
    - h2 “设置”
    - 组件 **DeskSettingsNav**
  - header
    - h3 “套餐与用量”
    - button aria-label=“关闭设置” type=“button”
      - svg
  - main
    - section
      - h2 “当前套餐”
      - “{{planName}}”
      - “{{planTag}}”
      - “{{planDesc}}”
      - button type=“button” “{{planBtn}}”
      - svg
      - “本机环境永久免费：本机跑 Bot、终端和 Inbox 都不计时长”
    - section
      - h2 “{{usageTitle}}”
      - “{{used}}”
      - “/ {{total}}”
      - “{{resetNote}}”
      - div role=“progressbar” aria-label=“{{usageTitle}}”
      - 若 `{{isExhausted}}`
        - p
          - svg
          - “云环境上的 Bot 已暂停，新事件在排队。历史、任务、交付证据和终端照常能看；也可以把 Bot 移回本机继续。”
    - section
      - h2 “云环境”
      - 逐项 `{{envs}}` 为 `e`
        - svg
        - “{{e.name}}”
        - “{{e.bots}}”
        - “{{e.status}}”
      - “休眠和唤醒都是自动的：没人用 30 分钟后休眠，来事件时几秒内唤醒。”

## 文案

### 模板

- “设置”
- “套餐与用量”
- “关闭设置”
- “当前套餐”
- “本机环境永久免费：本机跑 Bot、终端和 Inbox 都不计时长”
- “/ {{total}}”
- “云环境上的 Bot 已暂停，新事件在排队。历史、任务、交付证据和终端照常能看；也可以把 Bot 移回本机继续。”
- “云环境”
- “休眠和唤醒都是自动的：没人用 30 分钟后休眠，来事件时几秒内唤醒。”

### 脚本（默认数据与按状态切换的文案）

- “免费版”
- “云环境体验中”
- “可以先体验 5 小时云环境：合上电脑，Bot 也在干活”
- “升级 Pro”
- “云环境体验”
- “0.8 小时”
- “5 小时”
- “体验额度一次性，不重置”
- “Pro”
- “本月已用完”
- “每月含 200 小时云时长，最多 3 个云环境”
- “加购时长”
- “本月云时长”
- “200 小时”
- “1 月 1 日恢复”
- “管理订阅”
- “162 小时”
- “1 月 1 日重置”
- “Nova”
- “运行中”
- “Iris、Sentry 值班”
- “已暂停”
- “没有 Bot 在用”
- “已休眠”
- “依赖巡检”
