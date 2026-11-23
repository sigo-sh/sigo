---
status: accepted
date: 2026-11-05
supersedes: []
amends:
  - 0239-bot-hosted-model-and-model-allowance
superseded_by: []
amended_by:
  - 0287-bot-byok-subscription-plans-and-opencode-go
codified_in: []
---

# 0241. Bot 自带 key 改为多服务商，开放自定义端点并禁止其自动下单

Date: 2026-11-05

## Status

Accepted（2026-11-05 大佬确认）。推翻 SIGLA-1635 / `.scratch/sigla-bot/PRD.md` D8（不做 OpenAI 兼容端点，长尾经 OpenRouter）；修订 ADR-0239 中「模型凭证」的单份假设。ADR-0239 的托管默认、BYOK 进阶、显式切换与不静默回落都不变。新语言先落 `contexts/bot/CONTEXT.md`，代码随实现票跟上。

§7 部分 Superseded by [ADR-0287](./0287-bot-byok-subscription-plans-and-opencode-go.md)（2026-11-13，支持订阅套餐）。

2026-11-05 按 SIGLA-1987 实测修订第 3、4、6、7 条与 Consequences（预设收敛到规格的 6 家、取消 GLM 手选、取消前缀拦截、改写 SSRF 防线与验活形态）；本票授权按最佳实践直接定，未单独过会。

## 修订（2026-11-05，首批服务商范围）

SIGLA-1985 裁定，下文 §3 的八家收窄为六家：

- **Qwen、MiniMax 先不接入**：不进预设目录。需要的用户走自定义端点。下文涉及这两家的条款，等它们接入时再生效。
- **OpenAI、Anthropic 功能先做，实测以后做**：进预设目录，但实测通过前不进 `ENABLED_PROVIDERS`，不对用户开放。§3「逐模型实测后才开放」不变。
  - 2026-11-06 大佬改判：OpenAI、Anthropic **免实测直接开放**，在「Add provider」列表排最前。这两家是 §3「逐模型实测后才开放」的唯一例外；直连实测仍归 SIGLA-2001，补测发现问题再收回。

## Context

现状：每个所有者只能存一把 key，只开放 DeepSeek，模型只能从静态白名单选。想用别的模型的用户没有入口，而 D8 指定的长尾出口 OpenRouter 也没开放。

D8 否决任意端点有三条理由：SSRF、tool-use 质量、没有统一活性检查。现在活性检查可以靠真调 tool 的验活解决，内网地址 Workers 平台已经挡住，只有 tool-use 质量挡不完。更要紧的是 D8 没谈的一点：Bot 能下单，而端点完全控制模型输出。

## Decision

1. **凭证**：每个预设服务商最多一把 key，自定义端点可以有多个。两个模型槽可以跨服务商选。模型接入仍是所有者级二选一，托管与自带 key 不混用。
2. **失效范围按槽判定**：只有用到失效 key 的槽才暂停，其他槽照常。仍不静默回落。
3. **预设服务商**：Anthropic、OpenAI、OpenRouter、DeepSeek、Kimi、GLM。Qwen、MiniMax 先不接入，需要的用户走自定义端点。模型继续用静态白名单，每家 1–2 个，逐模型实测后才开放。Base URL 与协议由 Sigla 内置，不向用户露出。
4. **自定义端点**：只支持 OpenAI Chat Completions。只允许 HTTPS，禁内网地址，`apps/bot` 开 `global_fetch_strictly_public`。Workers 平台本身已挡住内网和公网 IP 字面量（Cloudflare 自己的 IP 除外）以及解析到内网的域名，服务端校验拒绝全部 IP 字面量并给出明确错误；这个 flag 管的是同 zone 路由，不是内网防线。出站不跟随重定向，3xx 按连接失败处理。保存前必须通过带 tool 的验活：不传 `tool_choice`，要求模型真的调一次 tool，没调就算不支持。长尾模型统一走这里，包括填 OpenRouter 地址。
5. **自定义端点不能自动下单**：其 Run 的交易写一律转人审，无视闸内自动档和 Routine 的「允许自动下单」。交易限额只能限制规模，挡不住端点直接生成的恶意 tool call。预设服务商不受影响。
   **跨 Run 同样适用**（SIGLA-1996）：线程的模型上下文里还留有自定义端点 Run 的输出时，后续 Run 即使跑在预设服务商上，交易写也转人审（理由码同为 `custom_endpoint`）。端点写进线程的内容能影响下一个 Run，只按单个 Run 判定，切回预设就绕过了每笔确认。判法同 `tainted_context` 跟着 transcript 走（ADR-0220 §4）：按本次模型调用实际看到的消息 id 判，端点 Run 的回复消息不在上下文里了就恢复原行为。目前线程不会被压缩（Think 只在 `classifyError` 判 `context-overflow` 时压缩，本仓不返回这个值，也没配压缩函数）；以后要启用压缩，摘要必须继承被压缩消息的来源，否则端点内容会借摘要绕过这条规则。Run 的来源按服务商记 `custom`，不按 Base URL 推断成预设服务商：用户可以把 OpenRouter 的地址填成自定义端点。
6. **区域自动判断**：验活时先试国际区，401 再试中国区，记下通过的区域。Kimi 的 key 分区，能判断，界面显示识别结果。GLM 实测的那把 key 两区都通，判断不出归属，所以不做手选，也不显示区域；算法相同，只是这类 key 第一步就通过。只测过一把 key，控制台核对若发现跨区计费有问题，要重开这条。
7. **不支持编程套餐 key**：GLM 与 Qwen 的条款明确禁止这类服务端调用（[Z.ai](https://docs.z.ai/legal-agreement/subscription-terms)、[Model Studio](https://www.alibabacloud.com/help/en/model-studio/coding-plan-faq)）。Kimi 的[社区准则](https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html)写明订阅只用于交互式使用，商业服务走开放平台。MiniMax 的套餐页没有写这类限制，它不是预设服务商，这里不作判断。只有 Qwen 的 `sk-sp-` 前缀有官方说明，而 Qwen 不是预设服务商，所以预设服务商不做前缀拦截，靠验活的错误码和表单文案说明。

## Considered Options

- **订阅登录（OAuth）**：不做。把个人订阅额度用在第三方服务端，条款风险未核；以后要做先核条款，单独开票。
- **代理设置**：不做。模型请求由 Worker 发出，不走用户设备，用户侧网络受限不影响调用。
- **聊天内切模型与收藏模型**：不做。模型只在所有者级的两个槽上，与白名单规模相称。
- **预设拉取 `/models`**：不做。多数服务商的接口不标 tool 能力，而白名单的价值就在于实测过。

## Consequences

- 单行凭证表要迁移。无存量用户，不留兼容。
- 新增 `@ai-sdk/openai-compatible`：Kimi 文档要求 tool 轮次回传 `reasoning_content`（K3 系列实测不回传也返回 200，仍按文档回传），现有 `@ai-sdk/openai` 不回传，新 adapter 会回传。
- Kimi 的 `reasoning_effort` 固定为 `low`（SIGLA-1990，实测 tool 调用与缺省的 `max` 同样全对，输出少 39%）。GLM 同样缺省 `max`，档位在打开它之前定。
- 策略闸要能拿到本次 Run 的模型来源。
- Spike 结论见 [`docs/spikes/bot-china-connectivity/FINDINGS.md`](../spikes/bot-china-connectivity/FINDINGS.md)（SIGLA-1987）：Workers 到 Kimi、GLM 两个中国区 endpoint 都通，两区都上线；`max_tokens: 1` 探针在实测的 Kimi、GLM、DeepSeek、OpenRouter 模型上可用（Anthropic、OpenAI 直连待有 key 后测），但它只能证明请求没被拒，所以预设靠白名单实测，自定义端点用真调 tool 的验活。
- GLM 的跨区计费归属无法从 API 判断（没有余额接口），打开 GLM 前要在控制台核对一次，不符就重开第 6 条。
- 自定义端点有独立的开放开关（KV `BOT_CONFIG.features.customEndpoints`，缺省关，读不懂也按关）。关着时入口不显示，服务端拒绝加端点、探测、换 key 和把槽改到端点上；已在用的端点照常解析，不让 bot 突然停摆。
- CNAME 指向内网与 DNS rebinding 的防线结论见 FINDINGS §8（SIGLA-1996）。
- 服务商 logo 是设计系统单色规则的例外，只用于身份标识，写入 Sigla Design System README。
