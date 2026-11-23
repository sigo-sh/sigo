# Spike：provider 原生延迟加载（SIGLA-2389）

ADR-0294 §7 要求实现前两家各打一次真实请求，确认三件事：

1. 延迟定义的增减不让已缓存的前缀失效；
2. `tool_reference` 在后续轮次的历史里仍让该 tool 可调用；
3. 模型调用未加载的延迟 tool 时 provider 怎么报错。

任何一项不成立，该 provider 退回 `activeTools`。

日期：2026-11-14。脚本 [`anthropic.mjs`](./anthropic.mjs)、[`openai.mjs`](./openai.mjs)。key 只按变量名读（`BOT_TEST_OPEN_ROUTER_API_KEY`），不打印。

## 结论

| provider | 1 前缀 | 2 后续可调 | 3 未加载调用 | 落地 |
|---|---|---|---|---|
| Anthropic | 成立 | 成立 | provider 不拦，由 Sigla 拦 | **原生延迟** |
| OpenAI | 没测成 | 没测成 | 没测成 | **退回 `activeTools`** |

## Anthropic

本地没有 Anthropic 直连 key，请求走 OpenRouter 的 Anthropic 兼容端点 `POST https://openrouter.ai/api/v1/messages`。请求体原样转发给 Anthropic，用 `provider: { order: ["anthropic"], allow_fallbacks: false }` 钉上游，不让它回落到 Bedrock 或 Vertex。模型 `anthropic/claude-sonnet-4.5`。系统提示约 8k token，并带缓存断点，用来越过最小可缓存长度。`tool_search` 是我们自己的普通 tool，不是 Anthropic 的服务端搜索 tool。

官方文档：

- [Tool search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)：页面状态是 stable，没有 beta header，`claude-*-4-5` 及更新的模型都支持。文档写明可以自建搜索，做法是在普通 `tool_result` 的 content 里返回 `tool_reference` 块。还写了两条限制：「At least one tool must have defer_loading=false」，以及每次请求最多 10,000 个延迟 tool。
- [Tool use with prompt caching](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching)：延迟 tool 不进前缀，`tool_reference` 在对话历史里就地展开。延迟 tool 本身不能带 `cache_control`（会 400），断点要放在非延迟的 tool 上，或者用请求级断点。

实测跑了两次，结论一致。下表取第一次；第二次的预热请求直接命中了第一次写入的缓存，「延迟改普通」那一行也读到了第一次写下的 8117：

**1. 前缀**：缓存先预热（读 8062），之后每次只改 tools：

| tools 变化 | cache_read | cache_write |
|---|---|---|
| 不变 | 8062 | 0 |
| 加一个延迟定义 | 8062 | 0 |
| 删一个延迟定义 | 8062 | 0 |
| 把一个延迟定义改成普通 | 0 | 8117 |

延迟定义怎么增减都不动前缀，`input_tokens` 也不变（330），所以延迟定义不计入模型上下文。**把延迟改成普通会让整段前缀失效**，因此已加载的 tool 不能在 Run 中途从延迟段挪进普通段（实现见下文）。

**2. 后续可调**：第 1 轮模型调 `tool_search`。第 2 轮的 tool_result 只放了 `[{type:"tool_reference", tool_name:"get_weather"}]`，模型随即调 `get_weather`（Paris）。第 3 轮用户说「伦敦呢，别再搜」，模型直接调 `get_weather`（London），中间没有再搜。三轮的前缀都命中缓存（读 8062）。

**3. 未加载的调用与报错**：

| 场景 | 结果 |
|---|---|
| 用户让模型直接调未加载的 `get_stock_price` | 200，模型只回文字，不调用 |
| `tool_choice: {type:"tool", name:"get_stock_price"}` 强制 | **200，返回了 `tool_use: get_stock_price`**：provider 不拦 |
| 历史里伪造一次对它的调用及结果 | 200，模型照常作答 |
| `tool_reference` 指向 tools 里没有的名字 | 400 `Tool reference 'get_stock_price' not found in available tools` |
| tools 全部延迟 | 400 `At least one tool must have defer_loading=false. All tools cannot be deferred.` |

**4. 请求级自动缓存**：请求顶层带 `cache_control: {type:"ephemeral"}`，系统块上不打断点。step 1 读 8062、写 327；step 2 历史里多了 `tool_reference`，同时多一个延迟定义，读 8389（覆盖了 step 1 的全部内容）、写 143。

**5. SDK 端到端复核**（[`sdk-e2e.mts`](./sdk-e2e.mts)，真 `@ai-sdk/anthropic` 4.0.87 + Sigla 的 `toolTransportModel`，同一端点）：

第一版把结果文本和 `tool_reference` 放进同一个 `tool_result`，真 API 回 400：`Tool definitions/code execution functions cannot be mixed with other content`。官方文档的例子里 content 只有引用，但没写明「不能混」。改成 `tool_result` 只放引用、JSON 文本放进紧随其后的一段 user 文字（与 `tool_result` 同在一条 user 消息里）之后：

| step | tools 段哈希 | 延迟段 | 历史引用 | 调用 | cache_read / write |
|---|---|---|---|---|---|
| 1 | `cf6d25c86a62` | get_weather, get_stock_price | — | tool_search | 8440 / 0 |
| 2 | `cf6d25c86a62` | 同上 | get_weather | get_weather | 8440 / 174 |
| 3 | `cf6d25c86a62` | 同上 | get_weather | —（作答「18°C, cloudy」） | 8614 / 72 |

加载新 tool 前后 tools 段逐字节不变，缓存逐 step 往后滚。

## OpenAI

本地没有 OpenAI 直连 key（`apps/bot/.env.local` 里没有 `BOT_TEST_OPENAI_API_KEY`）。OpenRouter 的 `POST /api/v1/responses` 会把 `type: "tool_search"` 从 tools 里丢掉：响应回显的 tools 只剩 namespace，模型看不到搜索 tool，只回了一句「没有实时天气」。所以三项都没测成。

官方文档 [Tool search](https://developers.openai.com/api/docs/guides/tools-tool-search) 写的是：

- 只有 `gpt-5.4` 及更新的模型支持；
- client 执行模式下，客户端用 `tool_search_output` 回传完整定义；
- 加载的 tool 注入在上下文末尾，以保住缓存；
- 回传的 tool 集合一旦变化，缓存从该点起失效。

文档没写的有：增减延迟定义是否动前缀、`store: false` 下的历史回放要求、调用未加载 tool 的报错形态。这几项正好是 ADR 要求实测的。按 ADR-0294 §7 的规则，没测成的 provider 退回 `activeTools`。要补测，先在 `apps/bot/.env.local` 配好 `BOT_TEST_OPENAI_API_KEY`，再把 `openai.mjs` 改成打 `https://api.openai.com/v1/responses`，按上面三项重做。

## 落地（Anthropic）

- **传输按候选定**：托管路由有故障切换，同一次调用的候选可能是不同 provider。所以 harness 的 `activeTools` 取各种传输的并集，每个候选的 `LanguageModel` 再按自己的协议裁剪（`toolTransportModel`）：`active_tools` 的候选只留可见集。
- **普通段 = 直出 + `tool_search` + Run 开始时的已加载集**。Run 中途新加载的 tool 留在延迟段，由 `tool_search` 结果里的 `tool_reference` 交给模型，这样 tools 段在整个 Run 内逐字节不变。到下一个 Run 再升进普通段，前缀在 Run 边界失效一次。快照里的 tool 如果在 Run 中途被 LRU 淘汰，本 Run 仍按普通 tool 发送，也仍可执行。
- **`tool_reference` 只指向本请求里带了延迟定义、并且仍在已加载集里的 tool**。原因是指向未知名字会让整个请求 400；授予下调后历史里还留着旧结果，按这条规则它们不会把请求打挂。有引用时，`tool_result` 里只放引用，结果的 JSON 文本（已发定义的加载项去掉 schema）放进紧随其后的 user 文字；没有引用时照旧是 JSON 结果。
- **请求级自动缓存**：Sigla 以前不给 Anthropic 打任何缓存断点（没有缓存可保），现在请求带 `cache_control`。
- **全延迟会 400**：`tool_search` 不在可见集时，延迟段为空。
- **未加载的调用由 Sigla 拒**：原生路径下 provider 不拦，`activeTools` 又是并集，所以由 `beforeToolCall` 拒，返回 `tool_not_loaded`，不执行，不落盘。自加 MCP 的污染因此只可能来自一次 `tool_search` 加载，登记发生在 Sigla 返回加载结果的那一刻（结果里的每个所有者 MCP tool 各记一条 `mcp` 来源），与传输方式无关。
