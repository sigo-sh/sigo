# Notifications Context

推送域（ADR-0330 §1）：把生产方的推送意图按设备订阅投到手机锁屏。Supplier——生产方（bot / strategy / social / users 的手机待签 / fills 流）只经 `@sigla/notifications/contract` 组意图；本 context 不 import 任何生产方。

## Ownership

拥有：推送种类登记与每种的载荷形状、种类 → 车道、设备与订阅及其上限、订阅管理凭据、投递状态机（受理 → 逐设备占位 → Expo 提交 → 回执）、fills 合并窗口与通知有效期、按设备 locale 渲染的推送文案（`domain/locales`）。

不拥有：会话内容与收件箱状态（social）、用户身份与登录设备（users，Conformist 经其门读取）、bot / 部署的业务判定（推不推由生产方判）、任何金融状态（点开后客户端直连 HL）。

## Language

**推送意图（Push Intent）**：生产方要推的一条通知，只含模板键、安全参数（事件类型、币种、用户自起的名字）与不透明 ID，带幂等键 `intentId` 与过期时刻。金额 / 价格 / 方向 / 地址 / 模型文本永不进意图。
_Avoid_: 推送消息、notification payload

**推送种类（Push Kind）**：订阅与投递的分类（`fills` / `bot` / `sign` / `strategy` / `dm` / `dm_request` / `group_mention` / `group_reply` / `group_digest`）。能开通 / 投递 = 代码里有发送逻辑的种类 ∩ 库里 `push_kinds` 登记过的。

**车道（Push Lane）**：按「延迟敏感度 × 爆发性」分的投递队列——`txn`（成交、Bot 审批、手机待签、部署通知）与 `social`（私信、群）。由 `pushLaneOf(kind)` 唯一决定，生产方不自己判断（ADR-0330 §4）。

**设备（Push Device）**：一个 App 安装 × 一个 Expo token。同一 token 只属于一个安装；Expo 判失效（`DeviceNotRegistered`）即停用。
_Avoid_: 登录设备（那是 users 的概念）

**订阅（Subscription）**：设备 × 用户 × 种类。开通时验一次 users 会话，之后换 token / 撤订 / 续期只认这条订阅的管理凭据（只存哈希）。上限：每设备 10 个账户、每账户 10 台未失效设备、fills 全局 5 个账户。

**投递（Delivery）**：一条意图落库后的状态机：`pending` → `sent` / `expired` / `failed`。逐设备先占位再提交 Expo——重复投递 / 并发消费只有一个能占到；结果不明的那台不重发（宁缺不重）。会话型种类到点回查收件箱，不再该发就记 `expired`。

**fills 窗口（Fill Window）**：同账户同币种 30 秒内的成交合并成一条提醒；通知有效期 5 分钟；首次开启之前的成交不提醒。窗口状态住 NotificationStream DO 的 SQLite。
