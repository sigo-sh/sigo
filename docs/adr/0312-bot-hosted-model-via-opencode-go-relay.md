---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0239-bot-hosted-model-and-model-allowance
superseded_by: []
amended_by: []
codified_in: []
---

# 0312. Bot 托管模型改走 OpenCode Go（经固定 IP 中转），DeepSeek 直连退为后备

Date: 2026-11-17

## Status

Accepted（2026-11-17 大佬确认，grill 一会话拍完）。修订 [ADR-0239](./0239-bot-hosted-model-and-model-allowance.md) §2 与其「修订（2026-11-04，托管 provider 与隐私披露）」中「第一阶段直连 DeepSeek」一条；ADR-0239 其余条款（额度桶、FEFO、Routine 日内上限、三层熔断、不静默回落）不变。复用 [ADR-0287](./0287-bot-byok-subscription-plans-and-opencode-go.md) §4 的出站头与 §9 的错误归一。实测见 [`docs/spikes/bot-opencode-go/FINDINGS.md`](../spikes/bot-opencode-go/FINDINGS.md)；中转部署见 Sigla Pages「OpenCode Go 中转手册」（`opencode-relay.sigla.pro`，2026-11-17 上线）。

## Context

托管模型（对外不起名，ADR-0239 修订段）现在 `standard` 档的 `chat` / `routine` / `compaction` 都直连 DeepSeek 官方 `deepseek-flash`，按量付费，由 provider 预付余额封顶。

OpenCode Go 订阅（<https://opencode.ai/docs/go>）按模型给美元额度：只用 DeepSeek V4.1 Flash 1017（id `deepseek-v4.1-flash`）时，Go 每月 $100、Go Plus（$40/月）每月 $200；计入额度的数 = 原价 × 0.6（FINDINGS §2）。同样的 flash 能力，单位成本远低于直连。

约束：

- **条款**（<https://opencode.ai/legal/terms-of-service>，2026-11-08 生效）：「You will only use the Services for your own internal use, and not on behalf of or for the benefit of any third party」，并禁止「creates, maintains, or uses multiple accounts to circumvent usage limits」；违约判定权在 OpenCode（「OpenCode has the sole right to decide」）。拿订阅服务 Sigla 的终端用户，按字面即违约。Go 文档另写「Traffic is monitored for abuse that degrades the experience for other users」，并要求客户端带自家 UA 与稳定的 `x-opencode-session`。
- **出口**：Workers 出站 IP 共享且多变，并带 `CF-Worker` 头，会暴露来源。团队已在腾讯云东京机器上起了 nginx 中转 `opencode-relay.sigla.pro`：每个调用方一枚 `ocr_` token，nginx 校验后换成真 `oc_sk_` key 转给 `opencode.ai/inference/go`，固定 IPv4 出口；不缓冲不缓存、支持 SSE、读超时 900s，每 token 限流 5 rps / burst 20。
- **区域**：DeepSeek V4.1 Flash 要在 Go console 的 Regions 里选 Global 才可用（默认只开 Europe & United States）。
- **额度口径**：托管扣账按白名单静态价算花费（`catalogPricing`）。Go 的套餐模型在目录里是 `pricing: null`；`hostedRoutesOf` 只校验「在白名单内」、不校验有价，所以现状下直接改 KV 把 Go 设为候选能过校验，但每次调用都估不出价（`hosted_cost_unpriced`）、不扣额度——等于免费用户不限量。
- **会话头**：托管解析现在不把线程 id 传给模型构造，Go 候选会退成每个模型实例一次性的 `x-opencode-session`，丢掉同线程 prompt cache。

## Decision

1. **路由**：`standard` 档的 `chat` / `routine` / `compaction` 三格改为 `[opencode_go/deepseek-v4.1-flash, deepseek/deepseek-flash]`——首选 Go，DeepSeek 直连排第二。`premium` 档跟定价票另议，不动；`no_training`（OpenRouter ZDR，ADR-0299 §5）不动，Go 没有零留存保证。
2. **明知条款风险仍上 Go**（大佬知情裁定，不先向 OpenCode 要书面许可）。后果由第 4 条的自动后备兜住：封号只让托管退回直连，不让免费用户断服。
3. **扣额度用影子静态价**：托管用途给 `opencode_go/deepseek-v4.1-flash` 配一份影子静态价，取 DeepSeek 官方 `deepseek-flash` 的白名单价（`inputPerMTok 0.3` / `cachedInputPerMTok 0.006` / `outputPerMTok 1.2`）。免费档 $0.10/日、起步 $0.5 的含义不变，扣费公式（`estimateModelCostUsd`）不另写。影子价只服务托管扣账；BYOK 目录项仍是 `pricing: null`，Run 显示「占套餐额度约 $x」（ADR-0287 §8）不变。省下的差额归平台，不放大用户额度。平台日预算熔断（ADR-0239 §8 软闸，`hosted_spend` → KV `hosted.dailyBudgetUsd`）只计按量实付的 provider：Go 是固定订阅，影子价不是平台实花的钱，不写 `hosted_spend`（2026-11-18 SIG-35 review 补，否则 Go 承担流量后熔断照旧时点误跳、全员暂停托管）。`hostedRoutesOf` 的候选校验收紧为「在白名单内且（静态价或影子价）有价」，堵住无价候选不扣账的口子。4. **同一次调用的后备**：首选候选出现下列任一情况，当场换 DeepSeek 直连并告警（`failoverLanguageModel`）：
   - 现有触发：`model_unavailable` / `upstream_error` / 限流重试耗尽；
   - Go 特有：429、402（`plan_limit_reached`）、401（被封或 key 失效）；
   - 中转特有：502、连接失败、超时。
   DeepSeek 直连的平台 key 与预付余额保留，作为平台花费的物理上限（ADR-0239 §8 第三层不变）。
5. **订阅形态**：Go 单份（2026-11-17 修订：原定 Go Plus，大佬改为先用 Go），Extra Usage 关闭——超额由第 4 条切直连，不从 OpenCode 余额扣。不买多份订阅轮换（条款明禁多账户绕限额）。容量不够时升 Go Plus 只是 console 操作，不改代码。
6. **出站头**：UA 沿用 `Sigla-Bot/<版本>`（`BOT_USER_AGENT`），不冒充 opencode 客户端；`x-opencode-session` 取线程 id 的哈希，同一线程的 Run 与压缩共用（ADR-0287 §4 原实现）；托管解析要把线程 id 传给模型构造，不再退成一次性值。
7. **经中转出站**：
   - 托管专用的 base URL 覆盖值指向 `https://opencode-relay.sigla.pro/inference/go/v1`，只有托管路径读它；中转是部署设施，不进模型目录、不进 `PRESET_PROVIDERS`，BYOK 的 `opencode_go` 仍连官方 URL。
   - bot Worker 持中转的 `ocr_` token，不持真 key；testnet / mainnet 各一枚，放 Secrets Store（同 ADR-0239 §2 平台 key 的存法），吊销互不影响。真 `oc_sk_` key 只在中转机上。
   - 中转 nginx 剥掉 Cloudflare 痕迹头（`CF-Worker` / `CF-Connecting-IP` / `CDN-Loop` 等）再转发；server token 限流放宽到约 20 rps / burst 60。上线前从 Worker 实打一次，在中转侧核对实收头。
   - 不另起中转机：它与 Multica、CI runner、另一项目的 prod 库同机，机器故障由第 4 条兜底。
8. **数据驻留**：Go workspace 的 Regions 选 Global，请求可能在美欧以外处理。隐私政策第 5 节只按类别披露「第三方 AI 模型提供方」、不写国家（ADR-0239 修订段），本次不改。
9. **上线顺序**：先 testnet 跑通；mainnet 的 secret / KV 变更另行请大佬确认。

## Considered Options

- **维持 DeepSeek 直连**：零条款风险，但单位成本高。大佬否决。
- **OpenCode 按量付费（Console / Zen）key**：有静态价、无订阅窗口，但条款的「own internal use」同样覆盖全部 Services，换不来合规；成本优势也没了。否决。
- **先发邮件向 OpenCode 要书面许可，拿到前只上 testnet**：最稳，大佬选择不等。
- **托管按响应 `usage.opencode.allowance` 扣额度**：同额度能多聊约 1.7 倍，但要另开一条扣费路径，且用户额度口径随平台采购方式漂移。否决，用影子价。
- **目录新增 `opencode_go_relay` 服务商**：会把部署设施暴露成用户可选的服务商。否决，用托管专用 base URL 覆盖。
- **Workers 直连 opencode.ai**：出口 IP 共享多变、带 `CF-Worker` 头，风控更易命中。否决，走固定 IP 中转。
- **多份订阅轮换扩容**：条款明禁。否决。

## Consequences

- **条款风险是明知接受的**：OpenCode 可随时以「for the benefit of any third party」为由终止账户，判定权在对方。终止后托管全部落到 DeepSeek 直连，平台单位成本回到本 ADR 之前；Go 剩余订阅费损失。终止发生时须回来改路由缺省值（去掉 Go 候选），避免每次调用先撞一次 401。
- **容量有界**：Go 只用 flash 时每月 $100 的 Go 额度，约合原价 $167/月；按免费档 $0.10/日用满算约 55 个日活（升 Go Plus 翻倍到 $200、约 110 个日活）。5h 窗口（20%）与周窗口（50%）先到先撞，撞上即第 4 条切直连，用户无感但平台成本回升。
- **新单点**：东京中转机故障、证书过期、IPv6 解析回归（手册已用 `resolver ipv6=off` 规避）都会让托管退回直连；中转 access log 只记设备名、状态、路径、时长，不记 token 与正文。只读查日志用 `node scripts/relay-log.mjs [--since <ISO>] [--grep <正则>]`（凭据读 `.env.local` 的 `SERVER_*`，远端只 tail / grep 该 vhost 日志，输出脱敏；宿主同机有他项目生产库，别碰别的 vhost）。
- **代码改动**：路由缺省值、托管影子价表、托管 base URL 覆盖、`failoverLanguageModel` 的触发集合、托管 Go 调用接 `x-opencode-session`；`hostedRouting.integration.test.ts` 与 `fakeProviders` 的 `opencode_go` 补「首选 Go → 失败切直连 → 按影子价扣额度」。
- **熔断口径**：平台日预算熔断看不到 Go 的用量（第 3 条）；Go 的消耗只在 OpenCode console 看，直连花费仍受熔断与预付余额两层约束。
- **运维改动**：中转 nginx 剥头 + 限流；Go console 开 Global、关 Extra Usage（订阅保持 Go）；两网各一枚 `ocr_` token 进 Secrets Store。
