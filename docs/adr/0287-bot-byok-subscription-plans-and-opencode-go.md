---
status: accepted
date: 2026-11-13
supersedes: []
amends:
  - 0241-bot-multi-provider-byok-and-custom-endpoints
superseded_by: []
amended_by: []
codified_in: []
---

# 0287. Bot 自带 key 支持订阅套餐，首个接入 OpenCode Go

Date: 2026-11-13

## Status

Accepted（2026-11-13 大佬裁定「支持各家的订阅套餐」，其余按最佳实践授权 agent 代拍）。**推翻 [ADR-0241](./0241-bot-multi-provider-byok-and-custom-endpoints.md) §7**（不支持编程套餐 key）；ADR-0241 其余条款、ADR-0239 的托管默认与不静默回落都不变。实测见 [`docs/spikes/bot-opencode-go/FINDINGS.md`](../spikes/bot-opencode-go/FINDINGS.md)。

## Context

ADR-0241 §7 拦掉了编程套餐 key：GLM、Qwen 的条款明文禁止服务端调用，Kimi 写明订阅只给交互式使用。用户想用手上已经付费的订阅（OpenCode Go、Kimi Code、GLM Coding Plan 等）跑 Bot，而不是另开按量付费账户。

OpenCode Go（<https://opencode.ai/docs/go>）每月 $10，按模型给美元额度，5 小时窗口 20%、周 50%、月 100%；原话「designed for OpenCode and other coding agents that produce similar types of requests. Traffic is monitored for abuse」，没有明文禁止，但要求客户端带会话头与自家 UA。

## Decision

1. **支持订阅套餐**。条款明文禁止的也接，风险由用户承担，连接表单写一行说明（各家按条款写具体），不加勾选确认。已知风险：所有出站都从 Cloudflare Workers 的共享出口发、带统一 UA，服务商若封禁，很可能波及整个 Sigla 的该套餐用户，同家按量 key 是否受牵连不可判断。
2. **套餐是独立的预设服务商条目**，不是某家服务商的计费方式：与按量付费的同家服务商并列（如「GLM」与「GLM Coding Plan」），各自一把 key、各自的 Base URL、白名单与额度语义。目录声明 `billing: "metered" | "subscription"`。
3. **首个接入 OpenCode Go，其他套餐各自实测后接入**（Kimi Code、GLM Coding Plan、Qwen Coding Plan、MiniMax 套餐各一张 spike 票）。OpenCode 按量付费（Console）不在本次范围，以后只多一条目录项。
4. **OpenCode Go 接入形态**：
   - Base URL `https://opencode.ai/inference/go/openai/v1`，走 Chat Completions。
   - 每次请求带 `x-opencode-session`：取线程 id 的哈希（不外发原始 id），同一线程的所有 Run（含 Routine）共用，利于 prompt cache；验活用一次性值。缺这个头服务端一律 400。
   - 所有预设服务商的出站统一带 `User-Agent: Sigla-Bot/<版本>`。
   - 白名单只收原生走 Chat Completions、tool 往返实测通过的模型：`glm-5.3`、`kimi-k3`、`deepseek-v4-pro`、`deepseek-v4.1-flash`。缺省对话槽 `deepseek-v4-pro`，摘要模型 `deepseek-v4.1-flash`（摘要校准只认 DeepSeek，ADR-0242 §8）。不收：免费模型、会拿请求训练的 Contributor 模型、经协议转换的 Claude / GPT / Qwen（tool 与推理字段转换未实测，且 Claude / GPT 留存 30 天）。
5. **推理档改为按模型声明**，不再按服务商。Go 上的 `kimi-k3` 只支持 `max`，按服务商给 Kimi 传 `low` 的做法不再成立；`CatalogModel` 声明自己的档位，没声明的不传。现有 Kimi、GLM 条目迁到模型级，取值不变。
6. **额度用完是 Run 级失败，不是凭证状态**：新增失败原因 `plan_limit_reached`。本次 Run 失败并通知；槽不暂停，下一次 Routine 照常尝试；不回落托管。理由：套餐额度按窗口自动恢复，性质同 `rate_limited`，不需要用户动手修。识别方式见 §9。
7. **套餐上的 Run 照常允许自动下单**：模型来源记 `preset`，与按量付费的预设服务商相同（ADR-0241 §5 只约束自定义端点）。
8. **用量展示**：
   - 每个 Run 显示「占套餐额度约 $x」（来自响应 `usage.opencode.allowance`），不显示「约花费」；套餐模型的静态价表为 null。
   - 用量页里套餐与按量付费分开汇总，不进同一个花费总额。
   - 不做 5h / 周 / 月进度条，给「到 OpenCode 查看用量」跳转。console 的 `/console/api/go/status` 有完整窗口数据，但它是未公开的第一方接口（cookie 会话 + `x-org-id`），不在其上建功能。OpenCode 公开用量接口后再补。
9. **错误归一（OpenCode Go）**：401 `authentication_error` → `invalid_key`；400 `Model is unavailable` → `model_unavailable`；400 `MissingSessionID` → `upstream_error`（是我方缺陷，告警）；402（开了 Extra Usage 且余额耗尽）→ `plan_limit_reached`；429 → `plan_limit_reached`。额度用完的真实形态未实测（测它要耗光大佬本周额度），每次出错记 `x-opencode-log-id`，首次线上命中后按真实错误体收紧。错误体含 workspace id，不上屏、不进日志正文。
10. **`coding_plan_key` 改为引导**：往按量付费条目粘了套餐 key，验活仍失败，文案改成「这是套餐 key，请改选 <套餐条目>」，不自动改投。对应套餐条目上线前保持现有文案。

## Considered Options

- **套餐作为同家服务商下的计费方式切换**：否决。Base URL、key、白名单、额度语义都不同，硬塞进一个条目要在每处分支；用户同时持有两种 key 时还会撞「每家一把 key」。
- **只接按量付费、套餐继续拦**（ADR-0241 §7 原状）：大佬否决。
- **用 console 未公开接口做用量进度条**：否决，见 §8。
- **白名单收经协议转换的 Claude / GPT**：否决，见 §4。

## Consequences

- `PRESET_PROVIDERS` 新增 `opencode_go`；`ProviderCatalog` 新增 `billing`，`CatalogModel` 新增模型级推理档；凭证表若按服务商枚举做约束要迁移。无存量用户，不留兼容。
- adapter 需要按线程注入请求头：`createLanguageModel` 的入参要能拿到线程标识。
- Run 记录新增套餐额度占用字段；AI SDK 的 allowance 在逐步 `usage.raw` 里，多步汇总不带。
- `plan_limit_reached` 进失败原因、通知与两壳文案。
- 服务商 logo 新增 OpenCode（身份标识例外，同 ADR-0241）。
- 首次线上命中额度用完后，要回来收紧 §9 的归一并更新 FINDINGS。
