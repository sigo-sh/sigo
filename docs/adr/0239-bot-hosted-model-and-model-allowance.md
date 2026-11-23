---
status: accepted
date: 2026-11-04
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0241-bot-multi-provider-byok-and-custom-endpoints
  - 0255-bot-computer-metering-into-platform-allowance
  - 0312-bot-hosted-model-via-opencode-go-relay
codified_in: []
---

# 0239. Bot 托管模型与模型额度：默认用 Sigla 模型、按花费计量、BYOK 退为进阶

Date: 2026-11-04

## Status

Accepted（2026-11-04 大佬确认）。「待裁决」三项拆成决策票，只挡生产开闸、不挡开发——数额、反刷门槛、首选 provider 都是 KV / 权益可调参数，开发期用占位值。

§2 托管 provider 与下方「第一阶段直连 DeepSeek」由 [ADR-0312](./0312-bot-hosted-model-via-opencode-go-relay.md) 修订：`standard` 档首选 OpenCode Go（经固定 IP 中转），DeepSeek 直连退为后备。

推翻 [ADR-0236](./0236-billing-subscriptions-entitlements-and-revenue-ledger.md) 决策 3（「v1 保持 BYOK」），修订决策 7（「不做试用」只指付费订阅的试用期，不含本文的模型额度）；ADR-0236 的 Status 行已回填；`contexts/bot/CONTEXT.md` 的「模型凭证」「配额」「用量」「Routine」「失败原因」「模板」词条已按 §10 改写（新语言先落词条，代码随实现票跟上）。

## 修订（2026-11-04，对外口径）

画稿评审（SIGLA-1941）裁定：

- 托管模型**对外不起名**。「Sigla model」会被读成 Sigla 自研模型，「Included」「Auto」也都不用。设置里没有模型二选一，只有 **Usage** 与进阶开关 **Use your own API key**；聊天里需要指代时说 bot（「Your bot is busy right now」）。
- 模型额度对外统一叫 **Usage**（usage limit），显示**已用**比例（「28% used」）、重置时刻与新人加赠到期，不叫 Allowance。

下文出现的「Sigla 模型」「剩余比例」按此理解为内部称呼与旧口径，§1 / §3 / §9 的对外文案以本节为准。

## 修订（2026-11-04，托管 provider 与隐私披露）

待裁决 3 由 SIGLA-1944 裁定（调研与成本对比见该票 comment）：

- **第一阶段直连 DeepSeek**：`chat` 与 `routine` 两个用途都只用 `deepseek` / `deepseek-flash`，暂无备选候选；这就是 §2 路由表的代码缺省值。DeepSeek 整体不可用时由 §8 熔断回 `hosted_unavailable`。经 OpenRouter 只路由到零数据保留（ZDR）上游的方案保留为以后的切换选项，改 KV `BOT_CONFIG.hostedModels` 即可，不用发版。
- **Google 内容例外**（[ADR-0299](./0299-connector-content-retention-audit-and-restricted-data-models.md) §5、§9）：有 Google connector 授予的 bot 走路由用途 `no_training`（OpenRouter 零留存）；隐私政策「可能被用于改进模型」不适用于 Google 内容。
- **隐私政策不点名 provider**：推翻 §2「具体模型提供方在隐私政策的子处理者列表里如实披露」。`apps/web/public/privacy.html` 第 5 节只按类别披露「第三方 AI 模型提供方」，写明发送的内容（可能含账户、仓位与订单信息）、可能在用户所在国以外处理，以及可能被用于改进模型；不写具体国家。已知代价：对欧盟用户而言，跨境传输的去向披露不足，存在合规风险。
- 后续换 provider 时，只要仍属「第三方 AI 模型提供方」这一类，隐私政策不用跟着改。

## 修订（2026-11-05，长对话压缩）

[ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) §6、§8 修订：

- §2 路由表新增用途 `compaction`，`standard` 和 `premium` 都只用 `deepseek-flash`。
- §3 计量范围包含压缩。压缩不算 Run，花费记在压缩记录上，扣 Usage，平台软闸照记，不计入 §5 的 Routine 日内上限。
- §4「托管模式的上下文上限比 BYOK 低，具体值实测后定」落为软阈值 64K、硬上限 80K、绝对上限 144K（SIGLA-1942 的 64K 是软阈值，不是每次调用的绝对上限）。

## 修订（2026-11-09，并入云电脑）

[ADR-0255](./0255-bot-computer-metering-into-platform-allowance.md)：「模型额度」更名「平台额度」，口径扩到云电脑运行成本（实例运行秒 × 规格最坏单价）；BYOK 所有者的云电脑也扣它；权益键 `bot.model_allowance_daily` 改名 `bot.platform_allowance_daily`。桶、先到期先扣、对外 Usage 比例与本文 §3–§5 规则不变。

## Context

现状（SIGLA-1635 / 1655 / 1666）：Bot 只支持 BYOK。没有可用凭证的所有者，任何 bot 都不能运行，模板也只能看不能用。新用户要先去 DeepSeek 官网注册、充值、建 key，再贴回 App，才能发出第一条消息。

ADR-0232 把 Sigla 定位成「聊天是主入口」的 Personal Trading Agent。第一次对话前就要用户去第三方站点注册并付费，会在首次体验之前直接挡掉大部分新用户，这和产品定位冲突。

现有代码已经提供了本方案所需的大部分接缝：

- **模型解析端口**：`ResolveModel(owner, slot)`。harness 在每次模型调用前（`beforeTurn`）现解析，见 `apps/bot/src/owner/thinkRuntime.ts`。
- **用量与花费**：`runUsageMiddleware` 在每次调用结束时取 `finish.usage`，由 `estimateModelCostUsd` 加 `catalogPricing` 算出花费，累加到 `runs.cost_estimate_usd`（十进制 TEXT、BigNumber 运算）。
- **DO 原子计数**：所有者 DO 单线程，`quota_counters` 的单条 upsert 判定与计数不可分。
- **权益下发**：`VerifiedSession.entitlement`（ADR-0236 决策 13），计数由执行方 DO 自己做。

## Decision

### 1. 模型接入二选一：Sigla 模型（默认）/ 自带 key

所有者级新增**模型接入方式**，二值：

- `hosted`：Sigla 托管模型，扣模型额度。新所有者的默认值。
- `byok`：现有的模型凭证，不扣额度、不限量，仍可选两个模型槽。

规则：

- 方式由用户**显式切换**。保存 BYOK 凭证即切到 `byok`。删除凭证，或在设置里选「Sigla 模型」，即回到 `hosted`。用户可以保留 key 但切回托管。
- **不做静默回落**：BYOK 失效（`invalid_key` / `out_of_credit`）时不自动改走托管额度，以免用户在不知情时消耗额度。失效提示里给两个按钮：「修好 key」和「改用 Sigla 模型」。
- 存量所有者迁移：已有凭证的记为 `byok`，其余为 `hosted`。所有者无感。

### 2. 托管模式不暴露模型：用途路由表

托管模式下，用户只看到「Sigla 模型」，看不到 provider 和模型 id。模型由平台按**用途**路由：

| 用途 | 说明 |
|---|---|
| `chat` | 用户来源的 Run |
| `routine` | Routine 来源的 Run，选便宜档 |

- **路由表**：每个用途配一组有序候选 `(provider, modelId)`。代码里有缺省值，KV `BOT_CONFIG.hostedModels` 可覆盖，改 KV 不发版。
- **故障切换**：首选候选返回 `model_unavailable` / `upstream_error`，或限流重试耗尽时，同一次调用换下一候选。候选必须都在 `MODEL_CATALOG` 白名单内（带静态价和上下文窗口），路由表校验不过即 fail-closed 用代码缺省。
- **按档位升级模型**：付费档可以路由到更强的候选（权益 flag `bot.hosted_premium_model`，见 §6）。
- **不撒谎**：内部仍照常落 `runs.provider` / `runs.model_id`，供运维与对账使用；客户端 wire 在托管模式下不下发这两项。system prompt 不让模型冒充 Sigla 自研。被问到时，只答「由 Sigla 托管的第三方模型提供」。具体模型提供方在隐私政策的子处理者列表里如实披露。
- 平台 key 放 Secrets Store，不进 KV、不进客户端，每个环境各一把。provider 侧用**预付余额**作为平台花费的物理硬上限，余额低于阈值时告警。

### 3. 计量：内部按美元花费，对外只显示比例

- **记账单位**：实际成本按 USD 计，用十进制 TEXT 存储、BigNumber 运算（遵守 CLAUDE.md 铁律 3 与 ADR-0236 决策 12）。
- **计费口径**：provider 返回的 usage（输入 / 缓存命中 / 输出 token）乘以白名单静态价。DeepSeek 取高峰价，宁高勿低。OpenRouter 响应自带 cost 时以响应为准。与现有 `estimateModelCostUsd` 是同一个公式，不另写一套。
- **记账时机**：每次模型调用结束即扣账（中间件 `onUsage`），不等 Run 结束。一个 Run 可含多次调用，逐次扣才能在 Run 中途就感知到额度耗尽。
- **对外显示**：客户端只拿到剩余比例（服务端算好的十进制串，由 domain calculator 计算）、重置时刻与起步额度到期时刻，**不下发美元数**。壳只做格式化。
- 托管 Run 的「用量」页只显示比例，不显示「约花费」；BYOK 维持现状。

### 4. 额度结构：额度桶 + 先到期先扣

**额度桶**（Allowance Bucket）的字段：种类、金额、已用、生效时刻、到期时刻、来源引用。一期有两种桶：

| 桶 | 金额来源 | 有效期 | 发放 |
|---|---|---|---|
| **每日额度**（daily） | 权益 `bot.model_allowance_daily`（按档位） | 当个 UTC 日 | DO 首次用到当日时惰性建桶 |
| **起步额度**（starter） | billing 配置（见 §7） | 发放起 7 天 | 一次性，每个 `user_id` 终身一次 |

规则：

- **扣费顺序 = 先到期先扣**（FEFO）。当日的每日额度先扣，因为它当天就作废；扣完再扣起步额度。将来新增桶种类（月度额度、购买的加油包、交易返额度）都按同一条规则扣，不再写特判。
- **透支有界**：调用开始前检查「可用余额 > 0」；调用结束后按实际花费扣，允许最后一次调用把余额扣成负数，负值由下一个桶承接，或在下次重置时清零。透支上限 = 一次模型调用的花费，再由下面两条约束：
  - 托管模式的上下文上限比 BYOK 低，超过即压缩，具体值实测后定。
  - 沿用现有的 tool 预算（12 次）与步数上限。
- **Run 中途耗尽**：在下一次模型调用前（`beforeTurn`）停下。已经流出的回答保留，Run 以失败原因 `allowance_exhausted` 收尾，线程里显示额度耗尽卡。不在流中途掐断。

### 5. Routine：允许使用，扣同一份额度，但设日内上限

- 托管模式下 Routine 照常可以开启和运行，按 `routine` 用途路由到便宜档。
- **Routine 日内上限**：Routine 来源的花费最多占「当日可用总额」的一个比例（缺省 50%，KV 可调）。目的是保证用户自己发消息时还有余额，不会被 Routine 吃光。超出后当日 Routine 的命中只记录、不发起 Run，并推送一次所有者级系统通知「今日 Routine 额度已用完，明天 X 点恢复」。该通知不计推送配额。
- **条件 Routine 的成本天然有界**：检查是确定性的、不调模型，只有命中才发起 Run；待命带回差，持续成立只命中一次。因此不改冷却语义，靠日内上限兜底。
- **「生效」的定义改为**：用户开着 ∧ 所有者的**模型接入可用** ∧ 所有者活跃 ∧ 平台未暂停。
  - 托管模式下，「模型接入可用」= 额度没有耗尽且托管没有熔断。
  - BYOK 模式下即「凭证可用」，与现状相同。

### 6. 与 billing 的关系：额度大小是权益，消耗在 DO

`features` 新增两个键（ADR-0236 留的位）：

| feature_key | kind | 单位 / 含义 |
|---|---|---|
| `bot.model_allowance_daily` | limit | 每 UTC 日托管额度，单位 **micro-USD 整数**（`plan_features.value` 是 INTEGER）；DO 读出后转 BigNumber |
| `bot.hosted_premium_model` | flag | 托管模式是否路由到高档候选 |

- `free` 档种子的额度值实测后定（见 §11）。`pro` / `max` 档跟随定价票，额度更高并开启高档模型，作为升级卖点。
- **权益快照缓存在 DO**：Routine 由 alarm 触发、身上没有会话，所以 DO 把最近一次会话带来的 `entitlement` 及其各项值缓存进 SQLite，按 `version` 失效。从未带过会话的所有者按 `free` 档处理。
- **消耗权威 = 所有者 DO**，与 ADR-0236 决策 13「计数由各 DO 自己做」一致。这是平台自己的成本账，不是用户的金融状态，与 ADR-0083 不冲突。

### 7. 起步额度：发放记录在 BILLING_DB，消耗在 DO

- 发放记录**不能放在 DO**：硬删（SIGLA-1624）会清空 DO，之后下一次访问就是一个全新的所有者。如果记录在 DO 里，用户删光数据就能重新领一次。
- BILLING_DB 新增 `allowance_grants` 表：`grant_id`(ULID)、`user_id`、`kind`(`starter`)、`amount_usd`(TEXT)、`currency`、`starts_at`、`expires_at`、`created_at`。`(user_id, kind='starter')` 部分唯一，保证终身一次。账本永久保留，与 `entitlement_grants` 同级。
- **领取流程**：DO 首次需要托管额度时，经 server 的 RPC 调用 `claimStarterAllowance(userId)`。server 侧 insert-if-absent 后回 `{ amount, startsAt, expiresAt }`；已领过则回原记录（幂等）。DO 据此建 starter 桶。server 不可达时不阻塞首次对话：先用每日额度，下次再领。
- 起步额度的金额由 billing 的 domain 常量给出，KV 可覆盖；运营活动可另发新的 kind，表结构不变。
- **反刷**：额度以 `user_id` 为锚。一地址一用户（ADR-0189），而钱包地址可以零成本批量生成，所以单用户额度本身不防女巫攻击，靠 §8 的总闸兜底。是否把起步额度与 HL 账户状态挂钩，见 §11 待裁决 2。

### 8. 平台级熔断：三层封顶

| 层 | 机制 | 性质 |
|---|---|---|
| 单所有者 | §4 / §5 的额度桶 | 实时、精确 |
| 平台软闸 | 每次扣账写 metrics（现有 `BotMetrics`）；cron 每 5 分钟聚合当日托管总花费，超过 KV `hosted.dailyBudgetUsd` 即写 `hosted.paused`；DO 现读 KV（≤ 60 s 生效，同全局暂停） | 准实时 |
| 平台硬闸 | provider 账户预付余额 | 物理上限 |

- 托管熔断期间，托管模式的聊天回 `hosted_unavailable`，提示「Sigla 模型暂时繁忙，可接入自己的 key 继续」。BYOK 不受影响。
- KV 读失败时，托管 fail-closed，与全局暂停同口径。

### 9. Onboarding：先给价值，门往后挪

- **去掉「先连模型」门**：新用户在 Bot 首页可以直接发消息，模板可以直接启用（`instantiateTemplate` 的凭证闸改成「模型接入可用」）。「连接你的模型」卡片从首页删除，BYOK 只出现在设置的「模型」页。
- **登录门仍在**（所有者 = `user_id`），但改成懒触发：未登录也能浏览 Bot 首页、示例对话和建议问题，点发送时才弹登录；登录成功后**自动发出草稿**。这条与 ADR-0006「补齐后不自动重发原单」不冲突：那里是因为价格漂移有资金风险，聊天消息不动钱。mobile 内置钱包可以即时建号（ADR-0177）。
- **示例对话**：每个模板配一段静态示例线程，用于未登录时预览。由 domain 常量加卡片组成，不调模型。
- **额度露出**：
  - 平时只在设置「模型」页显示进度条，起步额度旁标「新人加赠 · N 天后到期」。
  - 剩余 ≤ 20% 时，线程输入框上方出现一次轻提示。
  - 耗尽时显示阻断卡，按钮依次为：明天 HH:mm 恢复（文案）/ 升级 / 用自己的 key。升级入口跟随定价票上线，上线前不显示。
- 设置「模型」页改成二选一：「Sigla 模型（推荐）」显示额度条；「使用自己的 API key」展开现有 `ConnectModelForm`，两个模型槽只在这里出现。

### 10. 语言与协议变更

`contexts/bot/CONTEXT.md` 的词条变更：

- **新增**：
  - 模型接入（Model Access）：`hosted` / `byok`
  - Sigla 模型（Hosted Model）
  - 用途路由（Hosted Routing）
  - 模型额度（Model Allowance）
  - 额度桶（Allowance Bucket）
  - 每日额度（Daily Allowance）
  - 起步额度（Starter Allowance）
  - 托管熔断（Hosted Circuit Breaker）
- **改写**：
  - 「模型凭证」：限定为 BYOK 的那一份，删去「平台不提供、不代付模型」「模板只能看不能用」，`_Avoid_` 里移除「平台模型」「试用额度」。
  - 「配额」：明确模型额度不是配额，二者分开。配额是检索 / 推送 / Routine 数，模型额度是 token 成本。
  - 「用量」：托管 Run 计入模型额度。
  - 「Routine」：「生效」改为「模型接入可用」。

协议变更：

- `ChatRejectReason` 增加 `allowance_exhausted`（带 `resetsAt`）和 `hosted_unavailable`。
- 失败原因（Failure Reason）增加 `allowance_exhausted`。
- 新端点：
  - `GET /model-access`：返回方式、剩余比例、重置时刻、起步额度到期时刻。
  - `PUT /model-access`：切换方式。
- 现有 `/credential` 系列保持不变，只服务 BYOK。

### 11. 数额先实测，不凭印象定

staging 的 `runs` 表已有逐 Run 的 `cost_estimate_usd`。先拉一周数据，按来源（user / routine）、模板、是否调 tool 分组，取 P50 / P95，再定 `free` 每日额度和起步额度。

粗估仅供量级参考。假设一个用户 Run 有 4 次调用，每次约 25k 输入 token、缓存命中 80%，总输出 2k token。按白名单 DeepSeek 价（2026-10-24 查）：

- `deepseek-v4-pro` 约 $0.04 / Run
- `deepseek-flash` 约 $0.01 / Run

以此为基线的目标：起步额度能撑 20~30 个高档 Run（够跑完首周探索加建好一两个 Routine），每日额度能撑约 5~10 个日常问答。

## 待裁决

1. **数额**：§11 实测后连同成本预算一起给大佬拍。
2. **起步额度是否挂 HL 账户状态**。推荐「基础额度人人有；HL 账户有过入金的，起步额度翻倍」：
   - 不阻断还没入金的新用户；
   - 把多数额度留给真正会交易、会产生 builder fee 的用户；
   - 女巫攻击要刷到翻倍额度，就得逐个地址真金入金，成本陡增。
   
   查 HL 账户状态走 `apps/server` 已有的公开读，实现票按 HL 官方文档核实 info type 后附 URL。
3. **托管首选 provider 与数据驻留**：DeepSeek 直连最便宜，但用户的对话（含仓位信息）会进入第三方 provider 所在法域。备选是经 OpenRouter 路由到其他推理服务商托管的同款开源权重。实现票分别查两家官方的数据政策，结论附 URL，并写进隐私政策的子处理者列表。

## 考虑过的方案

- **按对话次数计额度**：用户最好理解，但单次 Run 成本相差几十倍（单问一句 vs 多步 tool 加长上下文）。为了防重度用法只能把次数定得很低，轻度用户吃亏。拒绝。内部按花费计、对外显示比例，才能同时准确和易懂。
- **向用户显示 token 数或美元数**：用户看不懂 token；不暴露模型以后，token 数也没有可比性。显示美元数会把「成本」变成用户的心理账，而且换模型或调价会改变对外口径。拒绝。
- **只给一次性起步额度**：用完即撞墙，用户又被推回 BYOK，绕回本问题。拒绝。
- **只给每日小额度**：新用户第一个会话最费 token（探索加建 Routine），首日就撞限。拒绝。
- **BYOK 失效时静默回落托管**：体验最顺，但会在用户不知情时消耗额度，而且模糊了「用自己的 key 不限量」的心智。拒绝，改为失效卡上给一键切换。
- **起步额度发放记录放 DO**：实现最简单，但硬删即可重领。拒绝。
- **平台总预算放单例 DO 实时计数**：精确，但所有托管调用都会串到一个热点 DO 上。拒绝。改用三层封顶：单所有者实时精确，平台软闸准实时，provider 预付余额做物理硬上限。
- **完全不登录即可聊天（匿名所有者）**：首次门槛最低，但所有者以 `user_id` 为键，匿名额度无从防刷，登录后的数据迁移也复杂。拒绝。登录门保留并改成懒触发；mobile 内置钱包让登录本身足够快。

## Consequences

- **平台开始承担模型成本**：成本上限由 §8 三层兜住，额度数额是可调的运营参数（KV 或权益），不用发版。
- **付费档有了核心卖点**：更高的额度加更强的模型。将来的加油包和交易返额度都只是新增一种额度桶，不改扣费规则。
- **BYOK 用户行为不变**：存量迁移为 `byok`，无感。
- **两壳的 Bot 首页与设置页要改**：签名活路径不受影响。这次不涉及 HL 写，testnet QA 只需验证对话与额度流程。
- **隐私政策**要补托管模型的子处理者披露。

## 实施切分（确认后建 Linear 票）

1. **ADR 落定与词条**：本 ADR 改 Accepted；改写 bot `CONTEXT.md`；回填 ADR-0236 Status。
2. **数额实测**：拉 staging `runs` 的花费分布，给出 §11 的数额提案。
3. **服务端 · 模型接入**：
   - 新增 `model_access` 的方式字段与存量迁移；
   - 托管实现 `ResolveModel`（用途路由加故障切换）；
   - 平台 key 进 Secrets Store；
   - 客户端 wire 在托管模式下隐藏模型字段。
4. **服务端 · 额度**：
   - 额度桶表与 FEFO 扣账（domain 纯函数加 DO 仓储）；
   - `beforeTurn` 预检与 Run 中途收尾；
   - 新增拒绝码和失败原因；
   - Routine 日内上限与系统通知；
   - 权益快照缓存。
5. **billing**：
   - `features` 新增两个键（迁移）；
   - `allowance_grants` 表；
   - `claimStarterAllowance` RPC；
   - 更新数据字典（`schema-docs` skill）。
6. **熔断**：metrics 聚合 cron、KV `hosted.dailyBudgetUsd` / `hosted.paused`、provider 余额告警。
7. **web 壳**：
   - 首页去掉连模型门；
   - 懒登录门并自动发出草稿；
   - 示例对话；
   - 设置「模型」页二选一与额度条；
   - 低额度提示与耗尽卡。
8. **mobile 壳**：与 7 同构。
9. **隐私政策**：子处理者披露（随待裁决 3）。
