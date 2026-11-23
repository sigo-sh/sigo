# Model Access Context

模型接入（ADR-0327 §1）：所有者的 LLM 访问——托管模型（平台 key + 用途路由 + 不训练路由）与自带 key（BYOK 凭证信封、模型槽、provider 目录与白名单）、模型错误分类、托管熔断判定。拥有这些的领域、路由纯函数、provider 客户端与自有表。**平台额度（额度桶 / 起步额度 / 每日额度 / Routine 日内上限 / 用量视图 / 云电脑结算）是所有者级花费账本，留核心 `@sigla/bot`**；本 context 只回每次调用的 token 与成本，经 `HostedAllowancePort` 问额度、报扣账。

## 现状（SIG-141 起）

按 [ADR-0327](../../docs/adr/0327-bot-agent-layering-capability-contexts-and-composition-root.md)（SIG-136 逐文件清单，已随 SIG-148 删除）从 `@sigla/bot` 搬出，是 SIG-51 序列里继 `execution-target` 之后的第二个能力 context。

- 分层：`domain/`（provider 目录与白名单、托管路由表、`domain/routing/ModelRoute`（纯函数：用途 / 准入 / 候选 / 来源 / 不训练判定）、凭证实体、key 失效影响范围、托管熔断判定）、`application/`（`ModelAccessService` 托管 / BYOK 解析与扣账、`ModelCredentialService` 凭证验活与保存、key 失效文案与模型选择读模型）、`infrastructure/`（各家 provider 客户端 / 错误归一 / 用量中间件 / 故障切换、凭证信封加密、客户端 API、自有表的 repository 与迁移集）、`headless/`（凭证与槽的 React Query hook，经 `modelAccessRuntimeSlot` 取所有者会话）。
- 门：`.`（两壳：类型与 hook、runtime slot）/ `/shell`（两壳的纯函数：目录、失效范围、模型选择读模型）/ `/copy`（key 失效的 lingui 文案；单独成门，免得 lingui macro 进 Worker 图）/ `/server`（Worker 壳与 bot：`.` 的超集 + 服务类、路由纯函数、仓储与迁移集、凭证信封）/ `/testing`（provider HTTP 替身、摘要替身、请求探针）。
- 存储：自有迁移集 `MODEL_ACCESS_MIGRATIONS`（命名空间 `model_access`、表前缀 `model_`：`model_access` / `model_providers` / `model_credentials` / `model_slots`），物理上仍在所有者 DO（凭证与线程 / Run 同事务写），bot 的所有者库只组合（`createModelAccessRepositories`）。
- 端口：`HostedAllowancePort { ensureDailyBucket / preflight / debit }` 由核心 `PlatformAllowanceService` 实现（组合根 `apps/bot` 注入）；本包不 import bot。`RunUsageDelta`、`ChatKeyBlockInput`、「发送日期戳」正则本包自持，bot 侧结构化满足 / 对拍。
- 词表：provider / 槽 / 接入方式 / 凭证状态 / 模型来源 / `ModelErrorCode` 这组封闭词表在 `@sigla/agent-tooling` 的 `modelVocab`（核心与本包共用，免得互引）。

## Ownership

拥有：provider 目录与模型白名单、托管路由表与 `ModelRoute`、BYOK 凭证信封与模型槽、provider 错误归一与故障切换、用量 / 花费估算、托管熔断判定、`model_` 表。

不拥有：平台额度桶与起步额度领取 / 每日额度 / Routine 日内上限 / `GET /model-access` 用量视图 / 云电脑结算（bot 的 `PlatformAllowanceService`）、权益快照表（bot；经 `EntitlementSnapshot` 类型读）、Run 与压缩记录的落盘（bot）、Secrets Store 的平台 key 与 KV 配置读取（`apps/bot`）。

## Language

**模型接入（Model Access）**:
所有者级的接入方式，二值：**托管模型**（`hosted`，新所有者缺省，扣[[平台额度]]；对外不起名）/ **自带 key**（`byok`，用[[模型凭证]]，不扣额度、不限量）。由用户显式切换：保存第一份凭证即切 `byok`，删掉最后一份凭证或关掉「Use your own API key」即回 `hosted`，可留着 key 切回托管；之后再加凭证不改开关，也不改[[模型槽]]。托管与自带 key 不混用（ADR-0241）。**不静默回落**：BYOK 失效不自动改走托管额度，失效卡给「修好 key / 停用自带 key」（ADR-0239 §1）。「模型接入可用」是聊天、模板实例化与 Routine 生效的共同判据。
_Avoid_: 模型模式、免费模式、把托管当试用

**托管模型（Hosted Model）**:
平台托管、平台付费的模型访问。**对外不起名**（不叫「Sigla 模型」，免得被读成 Sigla 自研）：设置里只有 Usage 与进阶开关「Use your own API key」，聊天里需要指代时说 bot（「Your bot is busy」），用户看不到 provider 与模型 id；平台按[[用途路由]]选模型，内部照常把 provider / 模型 id 落在 Run 上供运维对账，wire 不下发。不冒充自研：被问到即答「由 Sigla 托管的第三方模型提供」，子处理者在隐私政策披露。平台 key 只在 `apps/bot` 的 Secrets Store。
_Avoid_: 平台 key（实现词）、免费模型、Sigla 自研模型、对外用「Sigla model」「Included」「Auto」等名字

**用途路由（Hosted Routing）**:
托管模式按用途（`chat` = 用户来源 Run、`routine` = Routine 来源 Run，后者走便宜档）各配一组有序候选（provider, 模型 id），代码缺省 + KV `BOT_CONFIG.hostedModels` 覆盖；候选必须在[[模型白名单]]内，校验不过 fail-closed 用缺省。首选 `model_unavailable` / `upstream_error` / 限流重试耗尽时同一次调用换下一候选。候选表按档位分 `standard` / `premium` 两套：权益 `bot.hosted_premium_model` 开着的所有者走 `premium`（高档候选在前、`standard` 首选兜底），档位读 DO 缓存的[[权益快照]]。替代托管模式下的[[模型槽]]。
_Avoid_: 用户选模型（那是 BYOK 的模型槽）、per-bot 模型

**托管熔断（Hosted Circuit Breaker）**:
平台级托管花费的封顶：每次托管扣账写运营指标 `hosted_spend`，cron 每 5 分钟聚合当日（UTC）托管总花费，达到 KV `hosted.dailyBudgetUsd`（缺省 $30）即在 KV `hostedCircuit` 写熔断（cron 专写、与运营手改的 `hosted` 分键；次日 / 预算调高后下一次判定解除），DO 现读（≤ 60 s 生效；读失败 / 形状不对 fail-closed，缺键 = 还没判过、放行）；熔断期间托管聊天回 `hosted_unavailable`、托管 Routine 不生效，已在跑的 Run 跑完、模板仍可启用，BYOK 不受影响。物理硬上限是 provider 账户的预付余额，按币种比 KV `hosted.providerBalanceAlert`（币种 → 阈值，缺省 CNY 700 / USD 100，不做汇率换算），低于阈值每小时告警。对外叫「bot 忙」，不提预算。区别于[[全局暂停]]（那停整个 Bot）。
_Avoid_: 全局暂停、限流

**模型凭证（ModelCredential）**:
一份「用户自带的 LLM 访问」（[[模型接入]]的 `byok` 方式）= [[预设服务商]]或[[自定义端点]] + 用户的 API key。每个预设服务商至多一份，自定义端点可有多份（ADR-0241）；所有 bot 共用，切到另一个账户（另一个 `user_id`）即另一组。不扣[[平台额度]]、不限量。凭证只写不读，与[[交易执行环境]]生命周期互不牵连。
_Avoid_: API key（只是凭证的一部分）、per-bot key、把凭证当模型接入的唯一方式

**凭证状态（Credential Status）**:
模型凭证当前是否可用：可用 / `invalid_key` / `out_of_credit`；BYOK 模式下后两者使用到这份凭证的[[模型槽]]暂停，走其他槽的 Routine 照常，对话槽失效才锁聊天输入，直到用户修好、换模型或切回托管（ADR-0241），之后不用改写任何 Routine 即自动恢复。没被槽引用的凭证失效不影响任何东西，不告警、不推送。`GET /me` 的 `keyFailures` 下发每把失效且在用的 key 的服务商、受影响的槽与被暂停的 Routine；修复卡、暂停原因、通知都据此点名服务商，文案在内核 `headless/keyFailureCopy`，两壳逐字相同（ADR-0243）。`rate_limited` 是单次 Run 的失败原因，不是凭证状态。
_Avoid_: 余额、健康度、把限流当失效

**模型槽（Model Slot）**:
所有者在 BYOK 下两个具名的模型选择，可分别来自不同的[[模型凭证]]——**对话槽**（必填，聊天与多数 Routine 用）与**巡检槽**（缺省和对话槽选同一个，给命中频繁、要便宜的 Routine 用）。Routine 声明自己用哪个槽，用户自建的默认对话槽。不留指向已删凭证的槽：删被槽引用的凭证必须带**替代模型**（填进所有引用它的槽，验活通过才一并换槽和删除），删最后一份清槽回 `hosted`；换 key 时新 key 无权用当前模型，可带同一家的替代模型一并换过去。
_Avoid_: 主模型 / 小模型、per-bot 模型

**模型白名单（Model Catalog）**:
每个 provider 允许选入[[模型槽]]的模型 id 清单（`MODEL_CATALOG`，`.` 门零依赖常量，mobile 下拉与服务端保存共读一份）；只收支持 tool use 的模型，名单外的 id 保存即拒（`model_not_allowed`）。改名单 = 改这一处。provider 另有开放开关 `ENABLED_PROVIDERS`：未开放的 provider 不进客户端名单（`OFFERED_MODEL_CATALOG`），服务端保存 / 改槽同样回 `model_not_allowed`；目前开 OpenRouter、DeepSeek、Kimi（SIGLA-1666 / SIGLA-1670 逐模型实测），GLM、OpenAI、Anthropic 的 adapter 与名单保留，实测后再开（GLM 待核对跨区计费，后两家归 SIGLA-2001）。
_Avoid_: [[预设服务商]]下的任意模型 id

**预设服务商（Preset Provider）**:
Sigla 逐模型实测过、内置了接入信息与[[模型白名单]]的模型服务商：Anthropic、OpenAI、OpenRouter、DeepSeek、Kimi、GLM，以及[[订阅套餐]] OpenCode Go。用户只需选服务商并填 key。协议和 Base URL 由目录声明，界面不展示。
_Avoid_: provider 模板、内置 provider

**订阅套餐（Subscription Plan）**:
按订阅周期付费、额度按时间窗口给的[[预设服务商]]，与同家的按量付费条目并列、各有各的 key 与[[模型白名单]]（如「GLM」与「GLM Coding Plan」）。额度用完是 Run 的失败原因 `plan_limit_reached`，不是[[凭证状态]]；Run 记「占套餐额度」而非花费。在它上面跑的 Run 与按量付费的预设服务商一样可以自动下单。服务商条款可能限制非编程用途，风险由用户承担（ADR-0287）。
_Avoid_: 编程套餐 key（ADR-0241 时代的拦截口径）、计费方式切换、Go key

**区域（Region）**:
key 按区域分开的[[预设服务商]]（Kimi、GLM）的出站地址，`intl` 或 `cn`。保存和换 key 时自动判断：先试国际区，`invalid_key` 才试中国区，记下先通过的那个，之后的模型调用都发到那里；其余服务商不分区，记 null。只有 Kimi 向用户显示：GLM 的 key 实测两区都通，记下的不代表 key 的归属（ADR-0241 §6）。
_Avoid_: 让用户手选区域、把 GLM 记下的区域当成 key 的归属

**自定义端点（Custom Endpoint）**:
用户自填地址、key 与模型 id 的 OpenAI 兼容模型服务，未经 Sigla 实测；保存前每个选中的模型都必须通过带 tool 的验活。地址只收 HTTPS 域名（不收 IP 字面量和内网名），出站不跟随重定向。不属于任何[[预设服务商]]，也不受[[模型白名单]]约束；可有多个，每个可选多个模型，都能作为[[模型槽]]的选项。在它上面跑的 Run 不能自动下单，交易写一律人审；线程里还留有它的输出时，后续 Run 也一样（ADR-0241 §5）。功能有独立开放开关，缺省关。（SIGLA-1996）
_Avoid_: 自定义 provider、自定义模型

**模型错误码（Model Error Code）**:
一次模型调用失败经 provider 归一后的码：`invalid_key` / `out_of_credit` / `rate_limited` / `plan_limit_reached`（[[订阅套餐]]额度窗口用完）/ `model_unavailable` / `upstream_error` / `coding_plan_key`（往按量付费条目里粘了[[订阅套餐]]的 key，引导改选对应套餐条目）/ `ip_restricted`（key 所属组织开了 IP 白名单）；[[自定义端点]]另有 `tool_unsupported`（验活时模型没调 tool）/ `endpoint_blocked`（平台拒连：解析不了或解析到内网）/ `endpoint_redirected`（端点回了 3xx）；`context_overflow` = 输入超过模型上下文窗口，按各家错误体判（不按状态码），不故障切换、当次不重试，下一次 Run 首调前强制同步[[压缩]]。前两者改[[凭证状态]]；保存验活失败时只回给用户、不落库。落到 [[Run]] 上时映射进[[失败原因]]：前四者同名，其余记 `model_error`。
_Avoid_: 把 HTTP status 当错误码（OpenAI 余额耗尽是 429、Anthropic 消费上限是 400）、把 provider 错误体当错误信息上屏 / 进日志
