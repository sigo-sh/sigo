# OpenCode Go 接入实测（ADR-0287）

- 日期：2026-11-13。出站：本机直连（东京 NRT 出口），未经 Worker。约 40 次调用，按 `list_cost` 合计不到 $0.02。
- key：`apps/bot/.env.local` 的 `BOT_TEST_OPENCODE_GO_API_KEY`（大佬的 Go 订阅）。脚本把 key 读进内存，证据已扫描，不含 key；workspace id 只留前缀。
- 文档：<https://opencode.ai/docs/go>、<https://opencode.ai/docs/console/api/inference>、<https://opencode.ai/docs/console/harnesses>、<https://opencode.ai/docs/console/billing>、<https://opencode.ai/legal/terms-of-service>。
- 依赖版本：`@ai-sdk/openai-compatible` 3.0.77、`ai` 7.0.152。

## 结论

| 问题 | 结论 |
| --- | --- |
| 白名单候选能 tool 往返吗 | 能。glm-5.3、kimi-k3、deepseek-v4-pro、deepseek-v4.1-flash、minimax-m3.1-flash 不传 `tool_choice` 都真调了 tool，回送结果后第二轮 200 + stop；原始 fetch 与 AI SDK 两条路都过 |
| 现有 adapter 能用吗 | 能。`createOpenAICompatible`，baseURL `https://opencode.ai/inference/go/openai/v1`，`headers` 带 session 与 UA，`includeUsage: true` |
| session 头 | **必带**。缺 `x-opencode-session` 一律 `400 MissingSessionID`，与 UA 无关；验活也要带 |
| UA | 目前不校验（`node` / undici 默认都 200），文档要求用自家 UA |
| 额度占用拿得到吗 | 拿得到。每次响应 `usage.opencode.allowance`（美元，计入订阅额度），流式在 `[DONE]` 前最后一个带 usage 的 chunk |
| 剩余额度 / 重置时间拿得到吗 | 推理链路拿不到：无限额响应头，`/v1/models` 无用量字段 |
| 额度用完的错误形态 | **未测**。要测得耗光 5h 窗口（$12），会连带打满大佬本周额度（本周已用 68%），不做 |

## 1. tool 往返与推理字段

| 模型 | 调 tool | 推理字段 | 备注 |
| --- | --- | --- | --- |
| glm-5.3 | ✓ | `reasoning_content` | |
| kimi-k3 | ✓ | **`reasoning`**（它自己的 `/v1/models` 元数据写 `reasoning_content`） | AI SDK 两个字段都读，回传统一写 `reasoning_content`，网关接受 |
| deepseek-v4-pro | ✓ | `reasoning_content` | 流式有两个 chunk 带 usage |
| deepseek-v4.1-flash | ✓ | tool 调用时无，简单回答时有 | |
| minimax-m3.1-flash | ✓ | 无 | tool 调用的 message 连 `content` 键都没有 |

推理内容回传与否都是 200，网关不强制。

## 2. usage 形态（流式与非流式相同）

```json
{"prompt_tokens":92,"completion_tokens":97,"total_tokens":189,
 "prompt_tokens_details":{"cached_tokens":64},"completion_tokens_details":{"reasoning_tokens":80},
 "cost":0,
 "opencode":{"billing_source":"go","list_cost":0.0015582,"allowance":0.0062328,
   "tokens":{"input":28,"output":97,"reasoning":80,"cache_read":64,"cache_write_5m":0,"cache_write_1h":0}}}
```

- `cost` = 从余额实扣的美元，Go 额度内恒 0；开了 Extra Usage 且超额后才非 0。
- `allowance` = 本次计入订阅额度的美元。`allowance / list_cost` 按模型固定：glm-5.3、kimi-k3、deepseek-v4-pro = 4，minimax ≈ 3，deepseek-v4.1-flash = 0.6。
- AI SDK：`providerMetadata` 为空，allowance 在 `usage.raw.opencode.allowance`；多步 `totalUsage` 不带 raw，要逐步取。

## 3. 错误形态

所有响应（含 200）的头只有 `cf-ray`、`content-type`、`server`、`x-opencode-log-id`（UUID，排障用）；没有 `x-ratelimit-*` / `retry-after`。

| 场景 | 状态 | 响应体 |
| --- | --- | --- |
| 假 key | 401 | `{"error":{"type":"authentication_error","message":"Invalid credential"}}` |
| 不带 Authorization | 401 | `{"error":{"type":"authentication_error","message":"OpenCode Go requires an API key"}}` |
| 不带 session 头 | 400 | `{"type":"error","error":{"type":"MissingSessionID",...}}` |
| 未知模型 | 400 | `{"error":{"type":"server_error","message":"Upstream request failed: Model is unavailable."}}` |
| Go key 打按量付费地址 | 402 | `{"error":{"type":"invalid_request_error","message":"Insufficient balance. Top up at https://opencode.ai/console/wrk_…/billing?credits=1."}}`（消息含 workspace id，不上屏） |
| `beam-free` 走 Go | 200 | `billing_source: go`，allowance 0（文档的「免费模型对第三方 403」说的是按量付费的免费档） |

## 4. 模型元数据（`GET /inference/go/v1/models`，30 个模型）

字段：`id`、`capabilities`（tools、`reasoning.effort[]`、temperature）、`limit{context,output}`、`cost`（每百万 token）、`api.<protocol>{base_url, compatibility.reasoning_field, capabilities.tools.choice[]}`。

| 模型 | reasoning effort | 上下文 / 输出 | tool_choice |
| --- | --- | --- | --- |
| glm-5.3 | low / high / max | 1M / 131k | auto |
| kimi-k3 | **只有 max** | 1M / 131k | auto / none / required |
| deepseek-v4-pro | high / max | 1M / 384k | 含 tool |
| deepseek-v4.1-flash | low / high / max | 1M / 384k | 含 tool |
| minimax-m3.1-flash | low – max | 1M / 512k | auto |

kimi-k3 不支持 temperature。现行 `providerClient.ts` 按服务商给 Kimi 传 `reasoning_effort: "low"`，在 Go 上不适用 → 推理档改为按模型声明（ADR-0287 §5）。

## 5. 用量窗口（console）

ego-browser 在大佬已登录的 console 抓到 `GET https://opencode.ai/console/api/go/status`：返回 `access.meters.{fiveHour,week,month}.{startsAt,resetsAt,limitMicroCents,usedMicroCents}`（字符串，1 USD = 1e8）。5h 窗口从窗口内首个请求起滚动；周 = 周一 00:00 UTC 起；月 = 跟订阅续费日。

鉴权是 console 会话 cookie + `x-org-id`，CORS 只放 `https://opencode.ai`，文档未公开。用 API key 调它的实测被自动权限闸拦下，没做。**不依赖它**：未公开的第一方接口随时可变（ADR-0287 §8）。
