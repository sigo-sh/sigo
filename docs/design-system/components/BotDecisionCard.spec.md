---
board: BotDecisionCard
---

# BotDecisionCard Bot 决策卡（待实现）

Bot 会话里需要用户拍板或配置的那张卡：提问、护栏、交付（待验收）、出错四种变体，加一种设置卡。同一张卡复用在 Bot 会话、逐个处理和手机全屏卡片页。画板 [BotDecisionCard](../../design/BotDecisionCard.dc.html)，设计决策 [0050](../../design/decisions/0050-bot-chat-and-cards.md)；实现时移到组件旁边并补 `component`。

## 结构

- 根：`section`，`aria-label` 是「类型 编号 标题」，`data-kind` / `data-state` 写出当前取值。桌面圆角 12（`radius-card`）、内边距 14、`elevation-rest` 加 0.5px `line-hair` 细环；按钮、快捷选项、「进入终端」都是胶囊（全圆角，次按钮和选项用 `surface-float` 浮层表面），块状内容（预览行、代码块、缩略图）圆角 6（`radius-inner`，决策 0056）（决策 0055）；iOS 圆角 22、内边距 16，按钮 44 高。
- 头部：类型标签（图标 + 文字，等你处理类用 `status-attention`，出错用 `danger`，设置用 `fg-muted`）、任务编号（等宽）、标题、右侧耗时；交付卡另有 `+N −M` 和桌面的「进入终端」。
- 主体按类型：提问是问题 + 1–3 个快捷选项；护栏是「触发规则」淡琥珀块 + 「将要执行」终端代码块 + 一行环境说明；交付是摘要 3–5 条、验收标准逐条对照、检查胶囊、QA 截图 / 录屏缩略图、实时预览行、变更列表（点开是 0038 只读 diff）；出错是原因、已经试过、日志位置；设置是一项配置（绑定仓库或连接服务）。
- 底部：左边「回复」（回复带引用发给该任务的 Run），右边按钮组。桌面横排，主按钮在最右并带 `⌘⏎`；iOS 竖排全宽，主按钮在最上。

## 变体

- `platform=desk`：桌面 / Web。
- `platform=ios`：iOS，字号和触控目标放大，「进入终端」并入按钮组。

## 状态

- `platform`：desk / ios
- `kind`：question / guardrail / delivery / failed / setting
- `state`：open / resolved / resolvedElsewhere / stale
- `preview`：ready / unavailable / asleep

`resolved` 收成一行「你已批准合并 · 2 分钟前」；`resolvedElsewhere` 同样一行，图标换成手机，文案「已在 iPhone 上批准合并」；`stale` 保留整卡，表面退到 `surface-card-dim`，去掉琥珀，顶部写失效原因，按钮全部禁用。`preview` 只对交付卡有效：就绪给「打开预览」，不可预览写原因、没有按钮，已休眠给「唤醒并预览」。

## Props 对应

| 画板       | 代码 | 说明                                                           |
| ---------- | ---- | -------------------------------------------------------------- |
| `platform` | —    | 待实现：web 与 mobile 各一个组件                               |
| `kind`     | —    | 待实现：卡片类型                                               |
| `state`    | —    | 待实现：卡片生命周期                                           |
| `preview`  | —    | 待实现：交付卡实时预览状态                                     |
| `item`     | —    | 待实现：设置卡内容，`repo`（绑定仓库）或 `connect`（连接服务） |

## Token

- `surface-card`：卡片表面
- `surface-card-dim`：已失效的卡片表面、预览行、缩略图底
- `status-attention`：等你处理类的类型标签
- `status-attention-ring`：护栏卡描边
- `status-attention-dim`：护栏「触发规则」块
- `danger`：出错标签、「取消任务」
- `accent`：主按钮、设置卡选中环、链接
- `fg-on-accent`：主按钮文字
- `status-done`：验收标准已满足、检查通过
- `fg-diff-added`：变更 +N
- `fg-diff-removed`：变更 −M
- `surface-terminal`：护栏动作代码块
- `fg-terminal`：代码块文字
- `fill-chip`：检查胶囊
- `fill-faint`：失效原因条、禁用主按钮
- `fg-disabled`：禁用按钮文字
- `elevation-rest`：桌面卡片外圈、次按钮与选项阴影
- `line-hair`：桌面卡片细环
- `surface-float`：桌面次按钮、快捷选项、「进入终端」底
- `radius-card`：桌面卡片圆角
- `radius-inner`：桌面块状内容圆角

## 可访问语义

根是 `section` 带完整 `aria-label`；验收标准图标带 `role="img"` 和「已满足 / 未验证」；批准按钮写 `aria-keyshortcuts="Meta+Enter"`。失效卡的按钮用 `disabled`，读屏能读到失效原因。

## 禁止

- 护栏和交付的批准不能单按 `⏎`，桌面只认 `⌘⏎`；手机不能靠滑动批准（决策 0014）。
- 琥珀只用于等你处理；出错用 `danger`，设置卡不着色。
- 不用 emoji、卡通形象；图标一律内联描边 SVG（决策 0019）。
- 卡片里不出现「Run」这个词。

## 偏差

无（未实现）。
