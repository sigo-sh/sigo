<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · BotDecisionCard Bot 决策卡（BotDecisionCard）

- 源码：[BotDecisionCard.dc.html](../BotDecisionCard.dc.html)
- 源码哈希：`sha256:32607ae04e74b0fd`
- 页面标题：组件 · Bot 决策卡
- 分组：共享组件
- 预览尺寸：640 × 1000
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desk / ios | "desk" |
| `kind` | 枚举 | question / guardrail / delivery / failed / setting | "delivery" |
| `state` | 枚举 | open / resolved / resolvedElsewhere / stale | "open" |
| `preview` | 枚举 | ready / unavailable / asleep | "ready" |
| `item` | 数据 | — | — |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desk，kind=question / guardrail / delivery / failed / setting，state=open | desktop | not-started | 0 |
| platform=desk，kind=guardrail / delivery，state=resolved / resolvedElsewhere / stale | desktop | not-started | 0 |
| platform=desk，kind=delivery，state=open，preview=ready / unavailable / asleep | desktop | not-started | 0 |
| platform=ios，kind=question / guardrail / delivery / failed / setting，state=open | ios | not-started | 0 |
| platform=ios，kind=guardrail / delivery，state=resolved / resolvedElsewhere / stale | ios | not-started | 0 |
| platform=ios，kind=delivery，state=open，preview=ready / unavailable / asleep | ios | not-started | 0 |

状态截图（运行 `pnpm design:render BotDecisionCard` 生成到 `docs/design/export/BotDecisionCard/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desk，kind=question，state=open | dark | `BotDecisionCard/platform-desk__kind-question__state-open.dark.png` |
| platform=desk，kind=question，state=open | light | `BotDecisionCard/platform-desk__kind-question__state-open.light.png` |
| platform=desk，kind=guardrail，state=open | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-open.dark.png` |
| platform=desk，kind=guardrail，state=open | light | `BotDecisionCard/platform-desk__kind-guardrail__state-open.light.png` |
| platform=desk，kind=delivery，state=open | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open.dark.png` |
| platform=desk，kind=delivery，state=open | light | `BotDecisionCard/platform-desk__kind-delivery__state-open.light.png` |
| platform=desk，kind=failed，state=open | dark | `BotDecisionCard/platform-desk__kind-failed__state-open.dark.png` |
| platform=desk，kind=failed，state=open | light | `BotDecisionCard/platform-desk__kind-failed__state-open.light.png` |
| platform=desk，kind=setting，state=open | dark | `BotDecisionCard/platform-desk__kind-setting__state-open.dark.png` |
| platform=desk，kind=setting，state=open | light | `BotDecisionCard/platform-desk__kind-setting__state-open.light.png` |
| platform=desk，kind=guardrail，state=resolved | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-resolved.dark.png` |
| platform=desk，kind=guardrail，state=resolved | light | `BotDecisionCard/platform-desk__kind-guardrail__state-resolved.light.png` |
| platform=desk，kind=guardrail，state=resolvedElsewhere | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-resolvedElsewhere.dark.png` |
| platform=desk，kind=guardrail，state=resolvedElsewhere | light | `BotDecisionCard/platform-desk__kind-guardrail__state-resolvedElsewhere.light.png` |
| platform=desk，kind=guardrail，state=stale | dark | `BotDecisionCard/platform-desk__kind-guardrail__state-stale.dark.png` |
| platform=desk，kind=guardrail，state=stale | light | `BotDecisionCard/platform-desk__kind-guardrail__state-stale.light.png` |
| platform=desk，kind=delivery，state=resolved | dark | `BotDecisionCard/platform-desk__kind-delivery__state-resolved.dark.png` |
| platform=desk，kind=delivery，state=resolved | light | `BotDecisionCard/platform-desk__kind-delivery__state-resolved.light.png` |
| platform=desk，kind=delivery，state=resolvedElsewhere | dark | `BotDecisionCard/platform-desk__kind-delivery__state-resolvedElsewhere.dark.png` |
| platform=desk，kind=delivery，state=resolvedElsewhere | light | `BotDecisionCard/platform-desk__kind-delivery__state-resolvedElsewhere.light.png` |
| platform=desk，kind=delivery，state=stale | dark | `BotDecisionCard/platform-desk__kind-delivery__state-stale.dark.png` |
| platform=desk，kind=delivery，state=stale | light | `BotDecisionCard/platform-desk__kind-delivery__state-stale.light.png` |
| platform=desk，kind=delivery，state=open，preview=ready | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-ready.dark.png` |
| platform=desk，kind=delivery，state=open，preview=ready | light | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-ready.light.png` |
| platform=desk，kind=delivery，state=open，preview=unavailable | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-unavailable.dark.png` |
| platform=desk，kind=delivery，state=open，preview=unavailable | light | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-unavailable.light.png` |
| platform=desk，kind=delivery，state=open，preview=asleep | dark | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-asleep.dark.png` |
| platform=desk，kind=delivery，state=open，preview=asleep | light | `BotDecisionCard/platform-desk__kind-delivery__state-open__preview-asleep.light.png` |
| platform=ios，kind=question，state=open | dark | `BotDecisionCard/platform-ios__kind-question__state-open.dark.png` |
| platform=ios，kind=question，state=open | light | `BotDecisionCard/platform-ios__kind-question__state-open.light.png` |
| platform=ios，kind=guardrail，state=open | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-open.dark.png` |
| platform=ios，kind=guardrail，state=open | light | `BotDecisionCard/platform-ios__kind-guardrail__state-open.light.png` |
| platform=ios，kind=delivery，state=open | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open.dark.png` |
| platform=ios，kind=delivery，state=open | light | `BotDecisionCard/platform-ios__kind-delivery__state-open.light.png` |
| platform=ios，kind=failed，state=open | dark | `BotDecisionCard/platform-ios__kind-failed__state-open.dark.png` |
| platform=ios，kind=failed，state=open | light | `BotDecisionCard/platform-ios__kind-failed__state-open.light.png` |
| platform=ios，kind=setting，state=open | dark | `BotDecisionCard/platform-ios__kind-setting__state-open.dark.png` |
| platform=ios，kind=setting，state=open | light | `BotDecisionCard/platform-ios__kind-setting__state-open.light.png` |
| platform=ios，kind=guardrail，state=resolved | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-resolved.dark.png` |
| platform=ios，kind=guardrail，state=resolved | light | `BotDecisionCard/platform-ios__kind-guardrail__state-resolved.light.png` |
| platform=ios，kind=guardrail，state=resolvedElsewhere | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-resolvedElsewhere.dark.png` |
| platform=ios，kind=guardrail，state=resolvedElsewhere | light | `BotDecisionCard/platform-ios__kind-guardrail__state-resolvedElsewhere.light.png` |
| platform=ios，kind=guardrail，state=stale | dark | `BotDecisionCard/platform-ios__kind-guardrail__state-stale.dark.png` |
| platform=ios，kind=guardrail，state=stale | light | `BotDecisionCard/platform-ios__kind-guardrail__state-stale.light.png` |
| platform=ios，kind=delivery，state=resolved | dark | `BotDecisionCard/platform-ios__kind-delivery__state-resolved.dark.png` |
| platform=ios，kind=delivery，state=resolved | light | `BotDecisionCard/platform-ios__kind-delivery__state-resolved.light.png` |
| platform=ios，kind=delivery，state=resolvedElsewhere | dark | `BotDecisionCard/platform-ios__kind-delivery__state-resolvedElsewhere.dark.png` |
| platform=ios，kind=delivery，state=resolvedElsewhere | light | `BotDecisionCard/platform-ios__kind-delivery__state-resolvedElsewhere.light.png` |
| platform=ios，kind=delivery，state=stale | dark | `BotDecisionCard/platform-ios__kind-delivery__state-stale.dark.png` |
| platform=ios，kind=delivery，state=stale | light | `BotDecisionCard/platform-ios__kind-delivery__state-stale.light.png` |
| platform=ios，kind=delivery，state=open，preview=ready | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-ready.dark.png` |
| platform=ios，kind=delivery，state=open，preview=ready | light | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-ready.light.png` |
| platform=ios，kind=delivery，state=open，preview=unavailable | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-unavailable.dark.png` |
| platform=ios，kind=delivery，state=open，preview=unavailable | light | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-unavailable.light.png` |
| platform=ios，kind=delivery，state=open，preview=asleep | dark | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-asleep.dark.png` |
| platform=ios，kind=delivery，state=open，preview=asleep | light | `BotDecisionCard/platform-ios__kind-delivery__state-open__preview-asleep.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--danger`、`--elevation-rest`、`--fg`、`--fg-diff-added`、`--fg-diff-removed`、`--fg-disabled`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-chip`、`--fill-faint`、`--fill-key`、`--fill-regular`、`--fill-segment`、`--fill-strong`、`--font-mono`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--radius-inner`、`--radius-tile`、`--status-attention`、`--status-attention-dim`、`--status-attention-ring`、`--status-done`、`--surface-card`、`--surface-card-dim`、`--surface-float`、`--surface-ground`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“{{ariaLabel}}”
  - 若 `{{isLine}}`
    - 若 `{{isElsewhere}}`
      - svg
    - 若 `{{isResolved}}`
      - svg
    - “{{lineText}}”
    - “{{task}}”
    - “{{lineTime}}”
  - 若 `{{isFull}}`
    - header
      - 若 `{{isQuestion}}`
        - svg
      - 若 `{{isGuardrail}}`
        - svg
      - 若 `{{isDelivery}}`
        - svg
      - 若 `{{isFailed}}`
        - svg
      - 若 `{{isSetting}}`
        - svg
      - “{{kindLabel}}”
      - “{{task}}”
      - h3 “{{title}}”
      - 若 `{{hasDiff}}`
        - “+142”
        - “−38”
      - “{{meta}}”
      - 若 `{{hasTerminal}}`
        - button type=“button”
          - svg
          - “进入终端”
    - 若 `{{isStale}}`
      - p
        - svg
        - “{{staleNote}}”
    - 若 `{{isQuestion}}`
      - p “复现时 Chrome 也偶发失败。这次只修 Safari，还是两个一起修？”
      - div role=“group” aria-label=“快捷选项”
        - 逐项 `{{options}}` 为 `o`
          - button type=“button”
            - “{{o.key}}”
            - “{{o.text}}”
    - 若 `{{isGuardrail}}`
      - “触发规则”
      - “生产环境写操作需要你批准”
      - “将要执行”
      - pre “psql "$PROD_DATABASE_URL" -f migrations/0312_orders_idx.sql”
      - “在云环境 cloud-1 · 预计锁表不到 2 秒 · 已在预发环境跑通”
    - 若 `{{isDelivery}}`
      - ul
        - 逐项 `{{summary}}` 为 `m`
          - li “{{m}}”
      - section aria-label=“验收标准”
        - h4
          - “验收标准”
          - “2 / 3 已验证”
        - 逐项 `{{criteria}}` 为 `c`
          - 若 `{{c.pass}}`
            - svg role=“img” aria-label=“已满足”
          - 若 `{{c.open}}`
            - svg role=“img” aria-label=“未验证”
          - “{{c.text}}”
          - “{{c.note}}”
      - section aria-label=“检查”
        - 逐项 `{{checks}}` 为 `k` “{{k}}”
      - section aria-label=“QA 截图与录屏”
        - 逐项 `{{shots}}` 为 `q`
          - button aria-label=“{{q.label}}” type=“button”
            - 若 `{{q.video}}`
              - svg
            - “{{q.label}}”
      - section aria-label=“实时预览”
        - 若 `{{previewReady}}`
          - svg
          - “实时预览 · pay-41”
          - “端到端加密，只在你的受信设备上打开”
          - button type=“button” “打开预览”
        - 若 `{{previewUnavailable}}`
          - svg
          - “不可预览”
          - “这次只改了构建脚本，没有可运行的 Web 服务”
        - 若 `{{previewAsleep}}`
          - svg
          - “预览已休眠”
          - “云环境 30 分钟没人访问，唤醒约 5 秒”
          - button type=“button” “唤醒并预览”
      - section aria-label=“变更”
        - h4
          - “变更”
          - “6 个文件 · 只读”
        - 逐项 `{{changes}}` 为 `f`
          - a → MainChanges
            - “{{f.path}}”
            - “+{{f.add}}”
            - “−{{f.del}}”
        - a → MainChanges “还有 3 个文件”
    - 若 `{{isFailed}}`
      - p
        - “构建在 SSR 阶段报”
        - code “ERR_REQUIRE_ESM”
        - “，来自 vite-plugin-pwa 0.19。”
      - section aria-label=“已经试过”
        - h4 “已经试过”
        - 逐项 `{{tried}}` 为 `t` “{{t}}”
      - a
        - svg
        - “runs/44/build.log · 第 218 行”
    - 若 `{{isSetting}}`
      - 若 `{{isRepo}}`
        - p “先绑定一个仓库，只在这里开分支和提 PR。推荐当前 Space 所在的仓库。”
        - svg
        - “zio-314/sigo”
        - “当前 Space · MacBook Pro”
        - button type=“button” “换一个…”
      - 若 `{{isConnect}}`
        - p “Issue → PR 要知道去哪接活。连上一个就够，之后在对话里随时加。”
        - 逐项 `{{services}}` 为 `v`
          - “{{v.letter}}”
          - “{{v.name}}”
          - “{{v.note}}”
          - 若 `{{v.connected}}`
            - svg
            - “已连接”
          - 若 `{{v.canConnect}}`
            - button type=“button” “连接”
    - footer
      - button type=“button”
        - svg
        - “回复”
      - 逐项 `{{actions}}` 为 `b`
        - button type=“button”
          - “{{b.label}}”
          - 若 `{{b.hasKbd}}`
            - kbd “⌘⏎”

## 文案

### 模板

- “+142”
- “−38”
- “进入终端”
- “复现时 Chrome 也偶发失败。这次只修 Safari，还是两个一起修？”
- “快捷选项”
- “触发规则”
- “生产环境写操作需要你批准”
- “将要执行”
- “psql "$PROD_DATABASE_URL" -f migrations/0312_orders_idx.sql”
- “在云环境 cloud-1 · 预计锁表不到 2 秒 · 已在预发环境跑通”
- “验收标准”
- “2 / 3 已验证”
- “已满足”
- “未验证”
- “检查”
- “QA 截图与录屏”
- “实时预览”
- “实时预览 · pay-41”
- “端到端加密，只在你的受信设备上打开”
- “打开预览”
- “不可预览”
- “这次只改了构建脚本，没有可运行的 Web 服务”
- “预览已休眠”
- “云环境 30 分钟没人访问，唤醒约 5 秒”
- “唤醒并预览”
- “变更”
- “6 个文件 · 只读”
- “+{{f.add}}”
- “−{{f.del}}”
- “还有 3 个文件”
- “构建在 SSR 阶段报”
- “ERR_REQUIRE_ESM”
- “，来自 vite-plugin-pwa 0.19。”
- “已经试过”
- “runs/44/build.log · 第 218 行”
- “先绑定一个仓库，只在这里开分支和提 PR。推荐当前 Space 所在的仓库。”
- “zio-314/sigo”
- “当前 Space · MacBook Pro”
- “换一个…”
- “Issue → PR 要知道去哪接活。连上一个就够，之后在对话里随时加。”
- “已连接”
- “连接”
- “回复”
- “⌘⏎”

### 脚本（默认数据与按状态切换的文案）

- “Meta+Enter”
- “进入终端”
- “拒绝并说明…”
- “批准执行”
- “提出修改…”
- “批准合并”
- “取消任务”
- “换个方向…”
- “稍后”
- “完成”
- “绑定”
- “提问”
- “Safari 支付按钮点击无响应”
- “等你 3 分钟”
- “护栏 · 等你批准”
- “给 orders 表补索引”
- “等你 1 分钟”
- “待验收”
- “用时 18m”
- “出错”
- “升级 vite 到 7.2”
- “重试 2 次后停下”
- “设置”
- “连接服务”
- “绑定仓库”
- “你答复了：只修 Safari，Chrome 另开任务”
- “你已批准执行迁移 0312”
- “你已批准合并 · PR #10812 已合入 main”
- “你已取消任务”
- “已连接 GitHub Issues”
- “已绑定 zio-314/sigo”
- “已在 iPhone 上答复：只修 Safari”
- “已在 iPhone 上批准执行迁移 0312”
- “已在 iPhone 上批准合并”
- “已在 Inbox 里取消任务”
- “已在 iPhone 上连接 GitHub Issues”
- “已在 iPhone 上绑定 zio-314/sigo”
- “已失效 · 任务 #41 已被你取消”
- “已失效 · 迁移 0312 已由别人手动执行”
- “已失效 · 之后又有新提交，等下一次交付”
- “已失效 · Iris 换了依赖版本，任务已恢复”
- “已失效 · 已在 Bot 设置里改过”
- “G”
- “GitHub Issues”
- “指派给这个 Bot 的 issue 自动接活”
- “L”
- “Linear”
- “带 bot 标签的任务自动接活”
- “2 分钟前”
- “已失效”
- “只修 Safari，Chrome 另开任务”
- “两个一起修”
- “先别动，等我看日志”
- “点击改用 pointerup 触发，绕开 Safari 对 click 的延迟合成”
- “支付按钮补上键盘可达（Enter / Space）”
- “新增两条 e2e：Safari、Chrome 各一条”
- “Safari 17 点击后 300ms 内弹出支付窗”
- “Chrome、Firefox 行为不变”
- “VoiceOver 读出按钮状态”
- “需你确认”
- “单测 412 通过”
- “e2e 18 通过”
- “CI 通过”
- “Safari · 支付页”
- “Chrome · 支付页”
- “录屏 0:42”
- “重试 2 次，错误相同”
- “清掉 node_modules 重装，错误相同”
- “把插件固定到 0.20-beta，类型检查不过”
