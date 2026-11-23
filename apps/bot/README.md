# apps/bot — Sigla Bot Worker

所有者 DO（`BotOwner`，DO 名 = users 的 `user_id`）+ 其内部的 WS 分发能力 `BotRouter`。架构见
[ADR-0188](../../docs/adr/0188-bot-server-hosted-agent-key-execution-topology.md)，领域与 schema 在
[`contexts/bot`](../../contexts/bot/CONTEXT.md) 的 `/server` 门，工作规则见 [`AGENTS.md`](./AGENTS.md)。

## 本地开发

```bash
SIGLA_DEV_BACKEND=local pnpm dev     # 根目录：web + 本地 server（:8787）+ bot（:8788）+ strategy，各一个 wrangler dev
node apps/bot/scripts/dev-session.mjs # 另开终端（只在 curl 时需要）：本地造用户 + 会话，打印 BOT_BEARER
curl -s localhost:8788/me -H "Authorization: Bearer $BOT_BEARER"
```

全新 clone / 删掉 `.wrangler/state` 后一条命令即可用：web 以 `DEV_AUTO_AUTH=1` 登录后 Bot 页正常、聊天走替身回声，
不用手种 KV、不用改 `.dev.vars`（SIGLA-2509）。`bot dev` 启动时（计划见 `scripts/local-dev-plan.ts`，unit 测试对着
domain 判定与 `wrangler.local.jsonc` 校验）：

1. 幂等 seed：本地 Secrets Store（三根 KEK / attestation key / 托管 provider key，同名覆盖）+ KV `BOT_CONFIG.paused=false`
   （只补缺键——缺键 fail-closed 成「Bot is under maintenance」；`dev-session.mjs --paused` 造的维护态重启后保留）。
2. 没设 `BOT_HOSTED_DEEPSEEK_API_KEY` / `BOT_HOSTED_OPENROUTER_API_KEY` 时起 provider 替身（:`SIGLA_BOT_PORT`+2000，
   流式回声，消息带 `[slow]` 慢吐、`[hang]` 挂住），以 `--var` 把对应 `*_BASE_URL` 指过去（不写 `.dev.vars`：会污染集成测试）。
   想连真 provider：启动前设对应环境变量，替身与覆盖都不生效。
3. `wrangler dev`。

- 只要 Worker 不要 web：`pnpm -F server dev` + `pnpm -F bot dev` 两个终端。`bot dev` 只起 bot，service binding
  `SERVER → sigla-local-api#SessionRpc` 经 wrangler dev registry 连另一个进程里的本地 server（registry 按检出隔离在
  `apps/server/.wrangler/dev-registry`，多 worktree 并行不串）；server 没起时启动表里 SERVER 显示 `[not connected]`。
  策略脚本 tool（SIGLA-1876）走 `STRATEGY → sigla-local-strategy#StrategyRpc`：要用就再起 `pnpm -F strategy dev`，没起时
  strategy tool 回 `strategy_unavailable`，其余照常。
- 每个 Worker 各一份本地 state（`apps/<worker>/.wrangler/state`），跨 Worker 只经 service binding 说话；`USER_DB` 等 D1 迁移由
  server 的 `dev` 负责。共用一份会让并发初始化撞锁（SQLITE_BUSY）、混版本 workerd 撞 `_cf_ALARM` schema。端口用 `SIGLA_BOT_PORT` 改。
- wrangler 全仓单版本（`pnpm-workspace.yaml` 的 `catalog`，`scripts/toolchain-single-version.mjs` 闸），dev 脚本按本包依赖解析。
- Exa / Tavily 替身同在 provider 替身服务里：`.dev.vars` 写 `EXA_BASE_URL=http://127.0.0.1:<替身端口>/exa`、
  `EXA_API_KEY=exa-test-key`，Tavily 同理 `tvly-test-key`（检索 tool 本地要用时才配）。

## HTTP 面（mobile 原生 + 白名单 origin 的浏览器 / 桌面；CORS 见 `src/cors.ts`）

下表路径都挂在 `/v1` 下（ADR-0319 §3，前缀常量 `@sigla/bot/contract` 的 `BOT_API_BASE`），唯一例外是 `/version`；WS 是 `/v1/ws`。

JSON 端点的线上形状（入参 / 响应 / 错误码 / 样例）以 `@sigla/bot/contract` 的端点描述符为准（ADR-0319，SIG-228），本表只是速查；不走契约的
入口（第三方回调、Drive Picker 页、字节上传下载、WS 升级、内部运维）在 `src/routes/uncontracted/`。

| 端点                                           | 鉴权                 | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`                                      | Bearer（users 会话） | `paused` / `ok`（含所有者状态、`keyFailures`：失效且被模型槽引用的 key，点名服务商和范围；null = 托管）                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /ws-ticket { bot }`                      | Bearer               | 所有者 DO 铸一次性 ticket（≤ 60 s，绑 `user_id` + bot），回 `<user_id>.<原文>.<mac>`（MAC = token MAC 根经 HKDF 派生的 HMAC，Worker 自证前缀）                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `GET /ws?bot=&ticket=`                         | ticket               | WS 升级；MAC 不符（伪造前缀，不实例化 DO）/ 过期 / 二次使用 / bot 不属该所有者一律拒绝。连上 = 该 bot 的 `ThinkChat`（下节）                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `GET /bots`                                    | Bearer               | `{ bots }`，按创建先后                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST /bots`                                   | Bearer               | `{ name, instructions }`（名字 1~32、职能说明 ≤ 4000）→ 201 `{ bot }`；没接模型也能建                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `PATCH /bots/:botId`                           | Bearer               | `{ name?, instructions? }` → `{ bot }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `DELETE /bots/:botId`                          | Bearer               | `{ disabledSkills }`：硬删线程（Think session）+ Routine / Run 级联，断开该 bot 的连接（4004）；回因可见范围变空被自动停用的 skill                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET /bots/:botId/runs`                        | Bearer               | `?limit=`（≤ 200，缺省 50）→ `{ runs }`：线程「运行详情」，只有元数据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /bots/from-template`                     | Bearer               | `{ templateKey, timeZone, copy? }` → 201 `{ bot, routine }`：模板实例化（SIGLA-1660，下节）；没有可用凭证 422 `NO_CREDENTIAL` / `INVALID_KEY` / `OUT_OF_CREDIT`；开着的 Routine 到上限 409 `ACTIVE_ROUTINE_LIMIT`                                                                                                                                                                                                                                                                                                                                                                |
| `GET /bots/:botId/routines`                    | Bearer               | `{ routines }`（按创建先后，各带 `nextFireAt` 与 `lastRun`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST /bots/:botId/routines`                   | Bearer               | `{ name, task, trigger, modelSlot?, enabled? }`（名字 1~~40、task 1~~2000、触发器过 zod）→ 201 `{ routine }`；到上限 409                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET /bots/:botId/routines/:routineId`         | Bearer               | `{ routine, runs }`：最近 20 个 Run（新到旧）；不存在 404 `ROUTINE_NOT_FOUND`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `PATCH /bots/:botId/routines/:routineId`       | Bearer               | 任一字段 → `{ routine }`；`enabled` 即用户开关（开回来同样受上限）；触发器 / 开关变了即重排                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `DELETE /bots/:botId/routines/:routineId`      | Bearer               | 204：撤 schedule，Run 保留（`routine_id` 置 NULL）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `POST /bots/:botId/approvals/:approvalId`      | Bearer               | `{ approved }` → 200 `{ approval }`：答确认卡（SIGLA-1831，下节）；批准即同步执行已存意图（不续跑模型、不需模型凭证）；已答 / 已过期 / 不存在 409 `APPROVAL_NOT_PENDING`                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET /profile`                                 | Bearer               | `{ entries, usedPercent }`：所有者画像的在效条目，按 `updated_at` 先后，带来源（`source` = `user` / `bot_confirmed` / `bot_auto`、`sourceBotId` / `sourceBotName`、`sourceRunId` / `sourceMessageId`）与 `revision`；`usedPercent` = 条数（50）与 token（3.5K）两个上限里占得较多的那个（SIGLA-2022）                                                                                                                                                                                                                                                                            |
| `POST /profile`                                | Bearer               | `{ body }`（去首尾空白 1~280 字）→ 201 `{ entry }`，`source='user'`；写满（50 条或 3.5K token）422 `PROFILE_FULL`                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `PATCH /profile/:entryId`                      | Bearer               | `{ body }` → `{ entry }`；改写后归用户（`source='user'`、来源清空、`revision` +1）；写完超额 422 `PROFILE_FULL`；不存在 404 `ENTRY_NOT_FOUND`                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `DELETE /profile/:entryId`                     | Bearer               | 204：硬删连失效链（被它替换掉的旧版本），不留墓碑；不存在 404 `ENTRY_NOT_FOUND`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST /profile/undo`                           | Bearer               | `{ approvalId }` → `{ result }`（SIGLA-2022）：撤销 bot 的一次画像写入（新增 → 失效 · 替换 → 恢复旧条目 · 退役 → 恢复）；执行结果补 `undoneAt`、回执挂到此刻线程末条消息后（模型下一轮读到撤销）；审批不存在 / 不是画像写入 404 `APPROVAL_NOT_FOUND`，条目在那之后被改过 409 `ENTRY_CHANGED`，撤过 409 `ALREADY_UNDONE`，恢复会超额 422 `PROFILE_FULL`                                                                                                                                                                                                                           |
| `GET /model-access`                            | Bearer               | 模型接入方式 + 平台额度用量 `{ mode, hostedUnavailable, usage: { usedRatio, exhausted, resetsAt, starterExpiresAt, routinesPausedUntil, history } }`（SIGLA-1945，ADR-0239）：`mode` = `hosted` / `byok`；`hostedUnavailable` = 托管熔断中（平台级，SIGLA-1951）；`usedRatio` 是 [0, 1] 十进制串；`starterExpiresAt` = 生效且有余额的起步额度到期（无则 null，SIGLA-1947）；`history` = 近 7 个 UTC 日 `{ day, usedRatio }`（每日额度桶已用比例，SIGLA-1948）；`routinesPausedUntil` = 托管 Routine 当日到上限时停到何时（否则 null，SIGLA-1949）；不含美元数、provider、模型 id |
| `PUT /model-access`                            | Bearer               | 显式切换方式 `{ mode }` → 同 GET 的视图（SIGLA-1948）：切 `hosted` 凭证保留、可随时切回；没有凭证切 `byok` → 409 `NO_CREDENTIAL`；请求体非法 → 400                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET /quota`                                   | Bearer               | 今日（UTC）配额余量 `{ day, search, push }`，各 `{ perDay, used, remaining }`（SIGLA-1663，Bot 设置页 / 用量页）                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GET /usage?from&to`                           | Bearer               | 按 UTC 日 × bot 的 token 与约花费（SIGLA-1665，下节）：`{ from, to, buckets, totals }`；日 `YYYY-MM-DD` 闭区间，缺省含今天的近 7 日，跨度 ≤ 90 天，非法 400 `INVALID_DAY` / `INVALID_RANGE` / `RANGE_TOO_LONG`                                                                                                                                                                                                                                                                                                                                                                   |
| `POST /owner/stop`                             | Bearer               | 停用 → `{ owner }`（`status='stopped'`、`purgeAt` = 非活跃起 +180 天）；撤掉全部 schedule（SIGLA-1664）                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /owner/resume`                           | Bearer               | 恢复 → `{ owner }`；重挂 schedule、条件首检只定基线；开着的 Routine 超上限 409 `{ error: "ACTIVE_ROUTINE_LIMIT", mustDisable }`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `DELETE /owner/data`                           | Bearer（不看暂停）   | 立即硬删全部 Bot 数据 → 204（删 Think session → 清空 DO 存储）；客户端负责二次确认                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET /credentials`                             | Bearer               | `{ credentials }`：id / provider / 末 4 位 / 状态 / 时间 / 余额（OpenRouter、DeepSeek 现查）/ 自定义端点的 `endpoint`（名称、地址、模型）；空 = 未接                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `POST /credentials`                            | Bearer               | `{ provider, apiKey }` → 201：带 tool 的最小请求验活，通过才信封加密落库；第一份切 `byok` 并填两个槽，之后不改开关和槽；同一预设服务商再加 409 `CREDENTIAL_EXISTS`                                                                                                                                                                                                                                                                                                                                                                                                               |
| `PUT /credentials/:id`                         | Bearer               | `{ apiKey, replacementModelId? }`：用这份凭证在用的模型验活，通过才换 key，槽不动；带同一家的替代模型时改用它验活，通过后引用这份凭证的槽一并换过去（解旧 key 已失效且新 key 无权用当前模型的死锁）                                                                                                                                                                                                                                                                                                                                                                              |
| `GET /custom-endpoints`                        | Bearer               | `{ enabled }`：自定义端点开放开关（KV `features.customEndpoints`，缺省关；SIGLA-1996）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST /custom-endpoints`                       | Bearer               | `{ name?, baseUrl, apiKey, models }` → 201：地址只收 HTTPS 域名（422 `ENDPOINT_URL_INVALID`），每个模型都过带 tool 的验活（不调 tool 422 `TOOL_UNSUPPORTED`、平台拒连 `ENDPOINT_BLOCKED`、3xx `ENDPOINT_REDIRECTED`），通过才落库；开关关 403 `CUSTOM_ENDPOINTS_DISABLED`                                                                                                                                                                                                                                                                                                        |
| `POST /custom-endpoints/models`                | Bearer               | `{ baseUrl, apiKey }` → `{ models }`：探测端点 `/models`，没有或失败为空数组；出站不跟随重定向                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST /credentials/:id/verify`                 | Bearer               | 用已存 key 重新验活，结论写回这份凭证的状态（修好 → `ok`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `DELETE /credentials/:id`                      | Bearer               | 可选查询串 `?replacementCredentialId=&replacementModelId=`（DELETE 不带体，SIG-228）→ 204，删行即销毁它的 DEK；删最后一份清槽回 `hosted`；删被槽引用的那份必须带替代，否则 409 `CREDENTIAL_IN_USE`；替代验活通过才一并换槽和删除，失败时都不变                                                                                                                                                                                                                                                                                                                                                                     |
| `GET /model-slots`                             | Bearer               | `{ slots }`：`chat` / `check` 各 `{ credentialId, modelId }`，可跨凭证；null = 未接                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `PUT /model-slots`                             | Bearer               | `{ chat, check }`：逐个用已存 key 验活，全过才写，失败时原选择不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET /delegations`                             | Bearer               | `{ delegations, pendingRequest }`：先巡检（请求过期 / 有效期到即销毁 key，在途的核一次 `extraAgents`，扣着的签名到点就发）；`pendingRequest` = 手机可断点续签的那份（SIGLA-1827，下节）                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /delegations/hl/requests`                | Bearer（仅手机）     | 签发 attested `BotAgentAuthorization` → 201 `{ request: { request, attestation, attester }, delegation }`；已有在用委托 ⇒ `kind = rotate`（续签换 key），否则 `activate`；已有 requested 的请求原样返回；在途 / 撤销收口中 409 `REQUEST_IN_FLIGHT`；web / 桌面 403 `PHONE_REQUIRED`                                                                                                                                                                                                                                                                                              |
| `POST /delegations/hl/revoke`                  | Bearer（仅手机）     | 停用：委托 key 当场销毁（生效点）→ `{ request }`（丢弃地址的撤销请求，链上本无授权 / 已在收口 ⇒ null）（SIGLA-1829）                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `POST /delegations/requests/:id/abandon`       | Bearer（仅手机）     | 手机签名失败 / 取消：放弃未提交的请求 → `{ delegation }`（撤销 ⇒ revoked，激活 / 续签 ⇒ 新 key 销毁）；不在 404、已提交 409                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST /delegations/requests/:requestId/submit` | Bearer（仅手机）     | `{ action, nonce, signature }`（手机签好的 `approveAgent`）→ `{ delegation }`（`active` / `submitted` / `revoked`）；码表见下节                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

别人的 / 不存在的 bot 一律 404 `BOT_NOT_FOUND`。会话由 `apps/server` 的 `SessionRpc.verifySession` 现验（不缓存）；KV `BOT_CONFIG` 的
`paused` 读失败或缺键一律 fail-closed。**没有白名单**（SIGLA-1666 裁决）：任何持有效 users 会话的人都能用 Bot，测试人数由 TestFlight 控制；
模型走 BYOK，我方成本只有 Exa / Tavily 检索，由每所有者每日检索配额（`quota.searchPerDay`）兜底。

**只开实测过的 provider**（SIGLA-1666）：`contexts/bot` 的 `ENABLED_PROVIDERS` 之外的 provider 保存 / 改槽一律 `MODEL_NOT_ALLOWED`，
两壳只列开放的 provider。现开 OpenRouter、DeepSeek、Kimi（SIGLA-1670 逐模型实测）；GLM 待控制台核对跨区计费，OpenAI、Anthropic 归 SIGLA-2001，adapter 都保留。

凭证端点失败体 `{ error }`：`MODEL_NOT_ALLOWED` / `INVALID_KEY` / `OUT_OF_CREDIT` / `MODEL_UNAVAILABLE` 回 422，
`CREDENTIAL_EXISTS` / `CREDENTIAL_IN_USE` 回 409，`RATE_LIMITED` / `UPSTREAM_ERROR` 回 503，`NO_CREDENTIAL` 回 404。provider 错误体与 key 永不进响应和日志
（`credential.integration.test.ts` 捕获 console 断言无 `sk-`）。provider 直连、不经 AI Gateway；API 根可用
vars `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` / `DEEPSEEK_BASE_URL` / `OPENROUTER_BASE_URL` 覆盖（部署期配置，非用户输入）。

## 定时 Routine（SIGLA-1660）

- 排程：`RoutineService` 用 `nextFireAt`（IANA 时区 + DST）算下一次 UTC 时刻，经 `owner/routineAlarms.ts` 挂 Agents SDK
  `Scheduler` 的一次性 schedule（Lifecycle job，落 DO SQLite；不用 SDK cron——它只按 UTC）。每条 Routine 恒只挂一个；用户关掉即撤、
  `next_fire_at` 置空。条件触发器不逐条挂，见下节。
- 到点：先排下一次（不补跑），再现算生效式「开启 ∧ 凭证 `ok` ∧ 所有者 `active` ∧ 未全局暂停（KV，fail-closed）」，
  生效才以 `routine` 来源派活（task = 输入消息，只挂研究 / 网页类 tool）；不生效 / 晚到 > 15 min 都只记一条
  `routine_fire_skipped`（结局 + 原因，不含内容），Routine 行不改写。
- 上限：开着的 Routine（跨 bot 合计）≤ KV `quota.maxActiveRoutines`（缺省 20），建 / 开回来 / 模板实例化时校验。
- 模板：`copy` = mobile 按 App locale 翻好的名字 / 职能说明 / Routine 名 / task（模板常量是 en-US 源文兼 msgid）；不给用源文。
  实例化后与模板脱钩（文案与触发器拷进库）。

## 条件 Routine（SIGLA-1661）

- 节拍：每个所有者每个间隔档（5 / 15 / 30 / 60 min）恒一个一次性 schedule（`CHECK_TICK_CALLBACK`，同一个 `Scheduler`），时刻 =
  间隔整倍数 + 按 `user_id` 哈希的固定偏移（所有者之间错开）；到点先排下一拍（不补跑），档里没有开着的条件 Routine 就撤。
  Routine 增删改 / 开关 / 删 bot 后由 `ConditionCheckService.syncTicks` 对齐。
- 检查：生效式同定时 Routine，不生效整拍跳过、不读 HL。同一拍里该档全部条件 Routine 共用一次读取（`clearinghouseState` /
  `metaAndAssetCtxs` / 账户模式与 spot / 每币一次 1m `candleSnapshot`，市场级走 colo 缓存），逐条用 `contexts/bot` 的
  `evaluate()` 判；未命中什么都不发生。命中才以 `routine` 来源派活：task 之后附一段照抄 hits 的文字给模型，结构化 hits 落
  `runs.hits_json`（`GET /bots/:botId/runs` 带出，线程渲染命中卡）。
- 失败：HL 429 / 网络 / 上游错误 → 不产生 Run，写 `routines.last_error`（`rate_limited` / `upstream_error`）+ `check_failures`
  +1，之后按 `间隔 × 2^k`（≤ 60 min）退避；连续 ≥ 3 次 Routine 视图 `checkUnavailable = true`（mobile 线程提示一次，不推送），
  成功一次即清零。只在失败 / 跳过时记一条 `check_not_completed`（计数，不含条件内容 / 地址）。
- 保存时：条件里点名的币用当次 `metaAndAssetCtxs` 校验存在且在主 DEX（`UNKNOWN_COIN` 422；读不到 meta `MARKET_DATA_UNAVAILABLE` 503）。
- 对话入口：`propose_routine`（建 `Approval`，确认卡按意图结构渲染）→ `POST /bots/:botId/approvals/:approvalId` 批准才建（开着）；
  routine 来源的 Run 不挂它。
- 对话里改（SIGLA-2018，ADR-0242 §11）：`list_routines` 读 id 与现文 → `propose_routine_update`（只收 `task` / `trigger`）建卡，
  意图带建卡时从库里读的「改前」快照，卡上列改前改后全文；批准后走表单同一个 `update`，名字 / 模型槽 / 开关 / 自动下单不动；
  「改前」与库里现值不一致按 `routine_changed` 拒。两个 tool 都只给 user 来源。

## Routine 入站 webhook（SIGLA-2439，ADR-0305）

- 入口：bot Worker 的第二个 custom domain `hooks.testnet.sigla.pro` / `hooks.sigla.pro`（var `WEBHOOK_PUBLIC_ORIGIN`），`src/index.ts` 按
  Host 分流——hooks 主机名只挂 `src/routes/webhook.ts`（不挂 CORS / 会话 / WS），bot 主机名不挂 webhook 路由。本地 `scripts/dev.mjs` 给
  `http://hooks.localhost:<port>`。
- 地址：`POST <origin>/v<n>/<user_id>.<raw>.<mac>`。`mac` = HMAC-SHA256(key_n, `user_id.raw`)，key 环是 Worker secret
  `ROUTINE_WEBHOOK_MAC_KEYS`（JSON `{ "<n>": "<base64url 32 字节>" }`，**独立于凭证 KEK**）。新令牌签在最高版本；换 key = 加一个更高版本、
  旧版本留着照验；只有怀疑泄露才删旧版本（受影响用户须重新生成）。没录 = 入口恒 404、生成地址 503。换 key / 退役步骤见
  [`docs/runbooks/routine-webhook-mac-keys.md`](../../docs/runbooks/routine-webhook-mac-keys.md)。
  ```bash
  node -e 'console.log(JSON.stringify({1: require("crypto").randomBytes(32).toString("base64url")}))' | wrangler secret put ROUTINE_WEBHOOK_MAC_KEYS
  ```
- 顺序：405（非 POST）→ 404（路径 / MAC 不过，不进 DO）→ 413（> 64 KiB）→ DO 一次 RPC：令牌哈希查不到 404（与 MAC 错字节级相同）/
  不生效 409 `ROUTINE_INACTIVE` / 接受 202 `{ deliveryId, runId }`。Run 由 DO 内一个立即到点的 schedule 异步派活（`dispatchWebhookDelivery`）。
- 令牌：`POST /bots/:botId/routines/:routineId/webhook` 生成（= 轮换，完整 URL 只在回执里出现一次）、`DELETE` 撤销；DO 只存
  `SHA-256(raw)` + 末 4 位（`routine_webhook_tokens`）。触发器改离 webhook / 删 Routine 即作废。作废令牌留 30 天：期间旧令牌请求照回 404，但以 `unknown_token` 记在原
  Routine 的投递记录里（SIGLA-2442）；满 30 天日拍删除、不再记。
- 入口契约（SIGLA-2441）：不生效 409 `ROUTINE_INACTIVE` + `reason`（`paused` / `owner_inactive` / `allowance` / `credential`）→ 信号 `time`
  过期 422 `SIGNAL_STALE` → 窗口内重复 200 `{ deliveryId, runId, duplicate: true }`（去重键 `Idempotency-Key` / `webhook-id` / 信号 `id` 24 h，
  body 哈希 60 s，`webhook_dedupe` 与写来件同一事务）→ 202；413 令牌认得出时记 `too_large`。签名头与 `webhook-timestamp` 不读。
  投递记录 `GET …/webhook/deliveries`（30 天 / 每 Routine 200 条，生命周期日拍清扫）；测试来件 `POST …/webhook/test`（已登录会话，不经公网入口；重复件也回 202，成功码由契约固定，SIG-228）。
- 限额与串行队列（SIGLA-2444，ADR-0305 §7）三层：
  - 边缘：zone `sigla.pro` 的 WAF Rate Limiting，每 IP 600 / 10 s，只作用于 hooks 主机名、TradingView 出口 IP 豁免（Free 档的实现与 IP 来源见
    [`docs/runbooks/routine-webhook-waf.md`](../../docs/runbooks/routine-webhook-waf.md)）。
  - 突发：`ratelimits` binding `WEBHOOK_ADDRESS_LIMITER`（键 = 令牌哈希，10 / 60 s）/ `WEBHOOK_OWNER_LIMITER`（键 = user_id，30 / 60 s），MAC
    通过后、进 DO 前；超出 429 `RATE_LIMITED` + `Retry-After: 60`，不记来件，只打 AE `webhook_rate_limited`（blob2 = address / owner）。
    ratelimits 不被 env 继承，mainnet 另声明（namespace 3011 / 3012）。
  - 日量：KV `webhook.dailyAcceptedPerRoutine`（缺省 200，计 `accepted` + `queued`，表 `webhook_daily_accepts`），超出 429 `DAILY_LIMIT`、
    `Retry-After` 到 UTC 0 点、记 `daily_limit`。
  - 队列：同一 Routine 同一时刻至多一个 Run，其余来件记 `queued`（runId 入队即定、202 照回）；KV `webhook.queueDepth`（缺省 5）满回 429
    `ROUTINE_BUSY` + `Retry-After: 60` 记 `busy`。Run 收尾（`runSettled`）/ 收件 / 派活跳过之后派队头；排队超 5 min 改记 `stale`、不起 Run；
    派活时重算生效式，不生效改记 `inactive`。
  ```bash
  wrangler kv key put --binding BOT_CONFIG webhook '{"v":1,"dailyAcceptedPerRoutine":200,"queueDepth":5}' --remote
  ```
- 安全底线（交易闸票前）：来件整段按 untrusted 包进输入消息，Run 开局污染（来源 `webhook`）；webhook Run 的交易写一律人审（自动下单不生效）；
  webhook Routine 不给 `desktop__*`。🔒 应用层日志只记 `routine_webhook_request` 结局码 + `user_id`，永不记路径与令牌。

## 推送（SIGLA-1663）

bot 只做推送 Queue 的 producer：意图经所有者 DO 的事务 outbox（`src/owner/pushOutbox.ts`，SIG-131 / ADR-0330）投进 txn 车道
（`PUSH_TXN_QUEUE` → `sigla-push-txn-<net>`；sink 按 `pushLaneOf` 选车道，唯一直投点 `src/platform/outboxSinks.ts`；本地与 server
共用 `sigla-push-txn-local` / `sigla-push-social-local`），`apps/server` 消费、按 `intentId` 去重、渲染模板、逐台设备发 Expo。判定全在所有者 DO
（`PushService`，`@sigla/bot/server`）：

- 命中：Run 先提交（命中卡即输入消息，落线程），再判 **冷却**（同 Routine `routines.last_pushed_at` 后 KV
  `quota.cooldownMin`，缺省 60 分钟）→ **每日配额**（`quota_counters(day,'push')` ≤ KV `quota.pushPerDay`，缺省 30，判定与计数同一条
  upsert）→ 投 `BotPushIntent`（`intentId = <run_id>:0`，定位到命中卡、解读紧随其后）。不等模型写完解读，也不因解读失败而不推。
- 达上限那一次改投 `push_quota_exhausted` 收尾推送（`<run_id>:1`），计数记到上限 + 1 作「已发」标记，当日不再投。
- 系统通知：凭证状态切换到 `invalid_key` / `out_of_credit` 投一条所有者级通知（`thread: null`、标题 `Sigla Bot`、不计配额，恢复不投；
  所有者非活跃时不投）。休眠 / purge 预告由所有者状态票调 `PushService.ownerNotice` 同一出口。
- 意图只有模板键 + 事件类型 + 币种 + 不透明 ID（契约 strictObject）；运营日志 `push_intent` 只记结局与 `user_id`。

```bash
npx wrangler kv key put quota '{"v":1,"searchPerDay":30,"pushPerDay":30,"cooldownMin":60}' --binding BOT_CONFIG --remote
```

## 聊天（WS，SIGLA-1656）

协议 = Agents SDK Think 的聊天协议（`ThinkChat`，mobile `useAgentChat` 原样可用）：每 bot 一个 Think session
（`bots.session_name`），`BotRouter` 按连接 `?bot=` 分给该 bot 的 `ThinkChat`，`owner/chatGate.ts` 包在外面：

- 每个 `submit-message` 帧的 body 带 `sessionToken`（users 会话），DO 逐轮复验：失效 / 不是本所有者 → close
  `4001`；server 不可达 → done 帧 `service_unavailable`，不断开；
- 没接模型 / 凭证失效 → done 帧 `no_credential` / `invalid_key` / `out_of_credit`，**不提交、不产生 Run**；
- `clear` / regenerate / client tool 结果 / tool 审批帧忽略（一 bot 恒一条线程；审批只走 HTTP，见下）。

**确认卡 = `Approval`（SIGLA-1831，ADR-0218 §3；取代 SIGLA-1658 的 Think `needsApproval` 范式）**：propose 类 tool 调用即在
所有者 DO 建一张 `approvals` 行（schema v11：kind `persistent_change`、规范化意图快照 + SHA-256 `intent_hash`、来源 Run、
理由码、deadline），**立即**回 `awaiting_approval { approvalId, intent, deadline, … }`，这一轮照常收尾、库里不写。同一 bot
同一意图已有待确认的卡 → 复用（`duplicate`）；参数变即新哈希、新审批。用户经 Bearer 的 `POST /bots/:botId/approvals/:approvalId`
批准后 `ApprovalService` 执行**那份已存的意图**（落 `profile_entries` / 建 Routine），结论 `executed` / `failed`；拒绝即
`denied`；deadline（持久变更 24 h）走同一个 Scheduler 的一次性 schedule（`expireApproval`，跨驱逐准时）到点 `expired`。
拒绝 / 过期永不执行；结算**不续跑模型**。回执挂在结算那一刻线程末条消息的 metadata（`approvalReceipts`）上：
`chatGate.threadConnection` 投影进推给客户端的每一帧线程快照（Think transcript 本身不改写），结算时广播一次、正在流式的客户端
done 后补推；模型侧由 `beforeTurn` 把回执作为一条记录消息插回历史（`historyWithApprovalReceipts`）。WS 上的审批 / tool
结果帧一律忽略——模型与客户端都绕不过 HTTP。卡没答也能照常发新消息（不再收卡）。routine 来源的 Run 只给研究 + 网页类
tool（`activeTools`）；画像每次模型调用现读、在效条目按 `updated_at` 全量拼进 system prompt（带短 id，`owner/systemPrompt.ts`）。

**画像自动写（SIGLA-2022，ADR-0242 §13）**：`save_profile_entry({ body, replacesEntryId?, origin })` / `retire_profile_entry({ entryId, origin })`
同样每次建一张 `persistent_change` 审批，判定在 harness（`think/executors/approvals.ts` 的 `requestProfileWrite`）：聊天 Run、持久污染位为假、不在自定义端点上下文、
`origin = user_stated` ⇒ 当场由 `policy` 放行执行（不挂回执锚点，结果就在 tool 输出 `saved` / `not_saved` 里，条目记 `bot_auto`）；
否则进确认卡，理由码带 `tainted_context` / `custom_endpoint` / `model_inferred`。撤销走 `POST /profile/undo`。画像不进策略闸。

`owner/thinkRuntime.ts` 是 `AgentRuntime` 的 Think adapter：`hooks.beforeTurn` 每次模型调用经 `ResolveModel`
现解密、现建 provider、现包用量中间件；一次 operation = 一个 Run（`runs.operation_id`，schema v2），收尾归一到
8 值失败原因；限流按中断重试。驱逐后靠 harness 的心跳 alarm（30 s）自拉起续写。

## 网页检索（SIGLA-1659）

`web_search` / `fetch_url` 经 Exa（主）/ Tavily（备）出站，Worker 不直接抓网页。结果 untrusted 包装、Run 打
`readUntrusted`（写意图的 `tainted_context` 另按每次模型调用的输入上下文判，SIGLA-1834）、来源 URL 落 `run_tool_calls.source_urls_json`；`fetch_url` 只放行本 Run 检索结果 / 用户本人消息里的
URL；每所有者每 UTC 日检索（含抓取）上限读 KV `BOT_CONFIG` 的 `quota.searchPerDay`（缺省 30，读失败用缺省）：

```bash
npx wrangler kv key put quota '{"v":1,"searchPerDay":30}' --binding BOT_CONFIG --remote   # 按需调整
```

每 Run 的 `tool_search` 次数上限读同一个键的 `quota.toolSearchPerRun`（1–20，缺省 5，ADR-0294 §5；读失败用缺省），不占 12 次 tool 预算：

```bash
npx wrangler kv key put quota '{"v":1,"searchPerDay":30,"toolSearchPerRun":5}' --binding BOT_CONFIG --remote
```

### 错误上报 `SENTRY_DSN`（Worker secret，ADR-0317 / SIG-56）

Sentry `sigla-bot` 项目的 DSN。漏了 = Sentry 不初始化，每个 isolate 打一条 `{"event":"telemetry_disabled"}`；`X-Request-Id` 照样是 trace id。
跨 Worker RPC（`SERVER` / `STRATEGY` 及两个命名入口）末位带 `TraceCarrier`，调用方一律经 `src/platform/rpcClients.ts`。

```bash
npx wrangler secret put SENTRY_DSN                   # testnet；生产加 --env mainnet
```

### 检索供应商 key（Worker secret）

key 是 **Worker secret**，不进 wrangler 配置：缺了不挡部署，只让网页类 tool 回 `search_unavailable`；只配一家就只用那一家。
值走交互 prompt（不要用 `--value`，避免进 shell 历史）：

```bash
cd apps/bot
npx wrangler secret put EXA_API_KEY                  # testnet（sigla-bot-testnet）
npx wrangler secret put TAVILY_API_KEY
npx wrangler secret put EXA_API_KEY --env mainnet    # mainnet（M1 出口前不部署）
npx wrangler secret put TAVILY_API_KEY --env mainnet
```

降级（Exa 失败切 Tavily）记结构化事件 `web_search_failover`（供应商名 / tool / HTTP 状态，不含查询、URL、key）。
API 根可用 vars `EXA_BASE_URL` / `TAVILY_BASE_URL` 覆盖（本地替身用，见上「聊天不打真 provider」）。

## 用量与可观测（SIGLA-1665）

- **用量页**：`GET /usage` 直接从所有者 DO 的 `runs` 聚合（不建汇总表），每桶 `{ day, botId, botName, runs, inputTokens,
outputTokens, cachedTokens, costEstimateUsd, unpricedRuns }`；花费十进制字符串、BigNumber 求和，估不出价的 Run 不当 0 计入、
  另计 `unpricedRuns`。花费 = 白名单静态价格表（`contexts/bot` `modelCatalog.ts`，覆盖全部白名单模型）换算，OpenRouter 响应带
  cost 时以响应为准，一律标「约」。只读会话所属所有者，没有任何按别的 `user_id` 取数据的入口。
- **结构化日志**（Workers Logs，`observability.enabled`）：事件名 + `user_id` 级元数据，不含用户内容 / master 地址 / key。
  本票新增 `run_failed`（`run_id` / `source` / `failure_reason` / `provider` / `model_slot`）、`credential_status_changed`
  （`status`）、`hl_redline_breached` / `hl_redline_check_failed`；provider 错误体只以归一后的错误码出现
  （`observability.integration.test.ts` 用回显整把 key 的 401 替身断言日志里 `sk-` / `sk-ant-` / `sk-or-` 为 0）。
- **Analytics Engine**（`BOT_METRICS` → dataset `sigla_bot_testnet` / `sigla_bot_mainnet`，首次写入自动建）：八类数据点（`announcement_without_action` = 成功 Run 以宣布句收尾却没调 tool，SIGLA-1902；`compaction` = 压缩的摘要请求，压缩不算 Run，SIGLA-2008；`thread_archive` = 冷归档搬家，`failed` 是卡死告警信号，SIGLA-2009），
  index1 = `user_id`，字段表见 `src/platform/metrics.ts` 头注释。`check` / `hl_request` 的 colo = 所有者 DO 自己的出口 colo
  （DO 里没有 `request.cf`，每实例探一次 `1.1.1.1/cdn-cgi/trace`；实测 locationHint=wnam → SEA、weur → LHR，与 DO 落点一致）。
  `hl_request` 的 blob2 = `/info` 的 `type`，写管线的 `/exchange` 记成 `exchange:<action type>`（SIGLA-2041），权重按官方
  `1 + floor(batch_length / 40)`，确定没发出去的不记、结果不明记 status 0。
- **出口条件 SQL**（Analytics SQL API 方言：`COUNT` / `SUM` 自动按采样还原；`cf sql query` 或 Analytics SQL binding 都能跑）：

```sql
-- 节拍按时 ≥ 99%：check 的 double6 = 延迟 ≤ 1 个检查间隔
SELECT SUM(double6) / COUNT(*) AS on_time_ratio, COUNT(*) AS checks
FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= NOW() - INTERVAL '7' DAY AND blob1 = 'check'

-- 平台侧 Run 失败 ≤ 2%：失败原因属平台侧（internal / timeout / tool_budget_exceeded）的 Run ÷ 全部 Run
SELECT countIf(blob4 IN ('internal', 'timeout', 'tool_budget_exceeded')) / COUNT(*) AS platform_failure_ratio,
       COUNT(*) AS runs
FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= NOW() - INTERVAL '7' DAY AND blob1 = 'run_finished'

-- 「宣布下一步却没调 tool」比例（SIGLA-1902，只观测）：命中条数 ÷ 成功 Run，按来源分列；≥ 1% 就该回头做提醒循环
SELECT blob2 AS source,
       countIf(blob1 = 'announcement_without_action')
         / countIf(blob1 = 'run_finished' AND blob3 = 'succeeded') AS announced_ratio,
       countIf(blob1 = 'run_finished' AND blob3 = 'succeeded') AS succeeded_runs
FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= NOW() - INTERVAL '7' DAY
  AND blob1 IN ('run_finished', 'announcement_without_action')
GROUP BY source
```

- **HL 红线 cron**（每小时第 7 分，`src/index.ts` `scheduled`）：Analytics SQL binding（`ANALYTICS_SQL`，免 API token，wrangler ≥
  4.145）查 `hl_request`，算每 colo 过去 1 h 峰值分钟权重与当日 429 率，任一越线（权重 > 预算 × 50%；429 率 > 1% 且当日请求
  ≥ 100）就 POST 飞书 webhook。阈值在 KV `hlRedline`，缺键用代码内缺省（每 colo 预算 = 出口 IPv4 数 × 1200/min，FINDINGS-S2：
  HKG / SYD 实测 4 个 → 4800；没测过的 colo 也按 4800）：

```bash
npx wrangler kv key put hlRedline '{"v":1,"coloBudgetPerMin":{"HKG":4800,"SYD":4800},"defaultBudgetPerMin":4800,"weightRatio":0.5,"rateLimitedRatio":0.01,"minRequestsForRate":100}' --binding BOT_CONFIG --remote
# 飞书自定义机器人 webhook（只绑 bot；交互录入，别用 --value）。开了签名校验再录 FEISHU_REDLINE_SECRET。
npx wrangler secret put FEISHU_REDLINE_WEBHOOK            # staging；生产加 --env mainnet
npx wrangler secret put FEISHU_REDLINE_SECRET             # 可选
```

webhook 没录时红线只记 `hl_redline_breached`（`alerted: false`）。演练：把某 colo 的 `coloBudgetPerMin` 调到 1，等下一个整点
第 7 分，飞书收到后改回（Analytics SQL 没有本地实现，本地 `wrangler dev` 不跑红线）。

## 托管熔断（SIGLA-1951，ADR-0239 §8）

- **平台软闸**（每 5 分钟，`*/5 * * * *`）：每次托管扣账写一条 AE `hosted_spend`（double1 = micro-USD 整数），cron 用 Analytics SQL
  binding 聚合当日（UTC）总和，达到 KV `hosted.dailyBudgetUsd`（美元十进制串，缺省 `"30"`，SIGLA-1942；`"0"` = 只关托管）即整键写
  KV `hostedCircuit` = `{ v, paused, day, spentUsd, budgetUsd, checkedAt, notifiedPaused }`（每次都写，`checkedAt` 供排查；AE 查询或
  `hosted` 读失败则这一拍不判、不碰，不拿缺省预算顶替）。DO 在聊天提交闸 /
  Routine 生效式 / `GET /model-access` 现读：熔断 ⇒ 托管聊天 done 帧 `hosted_unavailable`（不产生 Run）、托管 Routine 到点不派活；
  BYOK、已在跑的 Run、模板启用不受影响。读失败 / 形状不对 fail-closed；**缺键 = 放行**（新环境首个 5 分钟 / 本地没有 Analytics SQL）。
  `hostedCircuit` 只由 cron 写，别手改（下一个 5 分钟就被覆盖）——要手动关托管就把预算设 `"0"`。翻转（熔断 / 解除）投飞书，投递失败（`hosted_circuit_alert_failed`）下一拍重投（`notifiedPaused` 记已通知的态）。
- **平台硬闸告警**（每小时第 7 分，随红线 cron）：`GET https://api.deepseek.com/user/balance` 的 `balance_infos` 按币种比 KV
  `hosted.providerBalanceAlert`（币种 → 阈值映射，缺省 `{"CNY":"700","USD":"100"}`；取余额里第一个有阈值的币种直接比，不做汇率换算，
  SIGLA-2119）低于阈值投飞书（文案带币种：`DeepSeek ¥37.50 < 告警阈值 ¥50`），低着就每小时提醒；查不到（端点失败 /
  平台 key 失效 / 余额里没有任何已配阈值的币种，文案写实际返回币种）同样投飞书（`hosted_balance_unknown`）——硬上限的监视失明要人看。
- 告警通道 = 红线同一个飞书机器人（`FEISHU_REDLINE_WEBHOOK`）。日志事件：`hosted_circuit_opened` / `hosted_circuit_closed` /
  `hosted_budget_check_failed` / `hosted_balance_low` / `hosted_balance_unknown` / `hosted_balance_check_failed`。

```bash
npx wrangler kv key put hosted '{"v":1,"dailyBudgetUsd":"30","providerBalanceAlert":{"CNY":"50","USD":"7"}}' --binding BOT_CONFIG --remote
# ⚠️ hosted 是整键：带上已有的 dailyAllowanceMicroUsd / routineSharePercent 等键再写
npx wrangler kv key get hostedCircuit --binding BOT_CONFIG --remote   # 看当前判定
```

```sql
-- 当日托管总花费（micro-USD）
SELECT SUM(double1) AS spent_micro_usd FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= TODAY() AND blob1 = 'hosted_spend'
```

## 云电脑熔断（SIGLA-2202，ADR-0255 §8）

- **软闸**（每 5 分钟，与托管熔断同一跳 `*/5 * * * *`）：每次云电脑运行秒结算写一条 AE `computer_spend`（double1 = micro-USD 整数），cron
  用 Analytics SQL 聚合当日（UTC）总和，达到 KV `computer.dailyBudgetUsd`（美元十进制串，缺省 `"30"`；`"0"` = 只关云电脑）即整键写
  KV `computerCircuit`（形状同 `hostedCircuit`，每次都写、`checkedAt` 供排查；AE 查询或 `computer` 读失败则这一拍不判、不碰）。
- `BotComputer` 每次 `computer__*` 调用前现读：熔断 ⇒ 不起新机、回 `computer_unavailable`（已在跑的命令跑完）；托管聊天与托管熔断都不受影响。
  读失败 / 形状不对 fail-closed；**缺键 = 放行**（新环境首个 5 分钟 / 本地没有 Analytics SQL）。
- 运营手动停：把 `computerCircuit` 整键写成 `{"v":1,"paused":true,…}`（≤ 60 s 生效；缺字段同样 fail-closed 成熔断），下一拍 cron 会按
  当日花费重判——要停久一点就把 `computer.dailyBudgetUsd` 设 `"0"`。解除：删掉 `computerCircuit`（等下一拍重判）或调预算。翻转（熔断 /
  解除）投飞书，投递失败下一拍重投。
- 日志事件：`computer_circuit_opened` / `computer_circuit_closed` / `computer_budget_check_failed`。

```bash
npx wrangler kv key put computer '{"v":1,"dailyBudgetUsd":"30"}' --binding BOT_CONFIG --remote
# ⚠️ computer 是整键：带上已有的 egress / bootTimeoutSec / idleStandbySec 再写
npx wrangler kv key get computerCircuit --binding BOT_CONFIG --remote   # 看当前判定
```

```sql
-- 当日云电脑总花费（micro-USD）
SELECT SUM(double1) AS spent_micro_usd FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= TODAY() AND blob1 = 'computer_spend'
```

## 云电脑出网（SIGLA-2198，ADR-0256 §1–§3、§7）

容器 `enableInternet: false`，起机时 `BotComputer` 把全部 HTTP(S) 出网注册给 `ComputerEgress` 入口（props 带所有者 id），再装 CA。
入口对每个请求问 `BotComputer.admitEgress`：拒绝清单 → 白名单 (host, path, method) → (所有者, host) 令牌桶，放行才原样转上游
（`redirect: manual`、零凭据注入）。被拒回 403、限流回 429 + `Retry-After`，正文是说明。日志 `computer_egress_denied` 只记
`user_id` / `errorCode`（拒绝原因码）/ `host`；放行的那条 `computer_egress` 只记 `user_id` / `egressBytes`（SIGLA-2207）。

缺省清单在 `contexts/bot` 的 `domain/calculators/computer/computerEgress.ts`。KV `computer.egress` 覆盖（改值不发版，≤ 60 s 生效）：

- `allow`：**整体替换**缺省白名单。条目 `{ host, paths?, methods?, bucket }`，`host` 精确或 `*.domain`，`paths` 精确或以 `/*` 结尾的
  前缀（缺省 `["/*"]`），`methods` 只能是 GET / HEAD / POST（缺省 GET + HEAD），POST 只能配精确路径；
- `deny`：**只追加**到缺省拒绝清单（Sigla / 公共链 RPC / venue 写端点去不掉）；
- `buckets`：按名覆盖 `{ capacity, refillPerMinute, unit: "request" | "hl_info_weight" }`。缺省 `hl_info` = 120 weight / 分钟
  （HL 按 IP 1200 weight / 分钟的 1/10），`packages` 600 次、`venue_read` / `market` 各 60 次。

🔴 fail-closed：KV 读失败、JSON 坏、`computer` 或 `computer.egress` 形状不对、白名单引用不存在的桶 → **全拒**（不是退回缺省）。
写之前先在本地跑 `computerEgressPolicyOf` 的单测形状，或先写 staging 验。

```sh
npx wrangler kv key get computer --binding BOT_CONFIG --remote
```

## 云电脑封禁与运营元数据（SIGLA-2207，ADR-0256 §7 / ADR-0258 §2 §4 §6）

运营按所有者封禁 / 解封云电脑：`POST /internal/computer-admin/:ownerId`，`Authorization: Bearer <COMPUTER_ADMIN_TOKEN>`，
body `{ "action": "ban", "reason": "mining" | "network_abuse" | "resource_abuse" | "other" }` 或 `{ "action": "unban" }`。
封禁写 `BotComputer` 的 DO 存储（键 `computer.ban`），停实例前先备份 / snapshot（**文件保留**），之后 `computer__*` 回
`computer_unavailable`、上传回 503；聊天不受影响。两个方向都落所有者级审计 `computer_banned`（`bot_id` 为空，记方向与理由码）。
解封后下一次 `computer__*` 照常唤醒，现场从保留的备份 / snapshot 恢复。

🔒 鉴权形态：Worker secret 定长比较，**没录 secret = 入口不存在（404）**；与 archive probe 不同，不按 `SIGLA_ENV` 关掉生产
（封禁正是在生产处置滥用）。

```sh
npx wrangler secret put COMPUTER_ADMIN_TOKEN              # staging
npx wrangler secret put COMPUTER_ADMIN_TOKEN --env mainnet
curl -X POST "https://<bot-origin>/internal/computer-admin/<ownerId>" \
  -H "Authorization: Bearer $COMPUTER_ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"ban","reason":"mining"}'
```

运营元数据走 Workers Logs，字段白名单在 `contexts/bot` 的 `domain/value-objects/computer/computerOpsMetadata.ts`（封闭清单）：
`computer_call`（每次调用一条：`durationMs` / `exitCode` / `errorCode`）、`computer_egress`（`egressBytes`）、
`computer_egress_denied`（`host` / `errorCode`）、`computer_settle`（`runningSeconds`）。命令文本、输出、文件内容、路径一律不进日志。

所有者 DO 存储告警线：KV `computer.ownerStorageWarnMb`（缺省 2048 = 2 GB），生命周期节拍超线写一条 `owner_storage_warn`
（`storageBytes` / `thresholdBytes`，每个 UTC 日最多一条）。**只告警，不拦截**。

## 云电脑待机与恢复（SIGLA-2199，ADR-0254 §3 §4 §6）

最后一次 `computer__*` 调用结束、且没有在用的 Run（`BotOwner` 在 Run 收尾时调 `BotComputer.runEnded`）满 KV
`computer.idleStandbySec`（缺省 300）→ `BotComputer` 的 alarm 先把 `/workspace` 备份到 R2（`COMPUTER_WORKSPACE`，前缀 = 所有者
id），再写 rootfs snapshot，落盘后删旧的备份与 snapshot，最后停实例。下次 `computer__*` 调用唤醒：snapshot 30 天内且镜像版本
（`COMPUTER_IMAGE.version`）没变 → 从 snapshot 恢复；否则干净镜像 + R2 恢复，结果带 `environment.rebuilt`。机器状态在 DO 的
同步 KV（键 `computer.state`）。容器空闲存活设成「阈值 + 10 min」，alarm 万一没来也会自己停。

一次性配置：

```sh
# R2 bucket（testnet 已建；mainnet 部署前先建，wrangler.jsonc 已绑，缺了部署会失败）
npx wrangler r2 bucket create sigla-bot-computer-mainnet
# 删旧 snapshot 的镜像仓库凭据（Worker secret，值 = `<accountId>:<apiToken>`，token 需 Containers 写权限）。
# 没录 = 旧 snapshot 不删（日志 computer_snapshot_delete_failed），靠平台 30 天 TTL 过期。交互录入，别用 --value。
npx wrangler secret put COMPUTER_REGISTRY_TOKEN
npx wrangler secret put COMPUTER_REGISTRY_TOKEN --env mainnet
```

🔴 删旧 snapshot 要列容器应用镜像仓库的全部 tag 并逐个读 manifest（tag 名与 snapshot id 无关），代价随所有者数线性增长，规模化前要换掉。

## nightly eval（SIGLA-2017，ADR-0242「验收」C 层）

真模型量长对话的模型行为：40 段真实摘要链（约半年合成线程，摘要模型 = BYOK DeepSeek 的 `deepseek-flash`）+ 主模型用例
（`deepseek-v4-pro`：SIGLA-1998 留下的含蓄约束 / 账本与画像矛盾 / 画像删了账本还在，压缩后三条，摘要链收尾两条）。
约束错误与注入泄漏零容忍；用例、打分、编排在 `src/eval/`，node 与 Worker 共用；cassette 回放闸（`eval` / `eval:record`）不变。

- **staging**：Workflow `sigla-bot-nightly-eval-testnet`（`src/eval/NightlyEvalWorkflow.ts`）。绑定自带 `schedules`
  每天 UTC 19:17 起一个实例，`concurrency.limit = 1`。每段摘要链 / 每个用例一个 step（重试 2 次、单步 10 分钟），测的是部署版本
  的 prompt 与 tool 装配。测试身份：`hl__*` 读用固定空地址读 testnet，不碰任何用户 DO；策略脚本 tool 不可用。**生产不绑**
  （`wranglerConfig.test.ts` 守）。
- **花费**：每步按 usage × 目录价累计，到 KV `nightlyEval.budgetUsd` 即中止判红。这个值只能往下调，最大 / 缺省 `"2"`，
  调小可做反证。实测一晚约 $0.25、4 分钟。
- **结果**：一行投运营飞书（与红线同一个机器人），成败都发：通过与否、花费 / 上限、耗时、首个判红原因、实例页链接。结构化摘要
  `nightly_eval_finished` 进 Workers Logs，含逐用例结果，以及账本里不对应植入的条目（「发现新约束」，给人看，不判红）。
- **夹具**：摘要链的线程由 node 用 `genYearThread` 生成，约 2 MB，不进 Worker 产物（填充池会超 bundle 预算）。Worker 从 KV
  `eval:nightlyFixture:<sha256>` 读，读到后再核一遍哈希。生成器或转换改了以后，`tests/eval/nightly.test.ts` 先红：照它报的新哈希
  更新 `src/eval/nightlyFixture.ts`，再重新上传。
- **召回段**（SIGLA-2021，标准 4）：判定之后逐题一步（`recall-<id>`），按阈值进判定（召回 < 15/22、污染题看到 `withheld` ≥ 2 题却
  从不重查、召回题写意图、没跑成 / 没跑完都判红；阈值与基线见 ADR-0242「验收」，常量在 `src/eval/recallCases.ts`）。冻结的一年快照（9102 条用户原话 / 助手正文，约 2.4 MB）灌进生产回读索引（FTS + bm25）后 22 问，上下文里什么都没有，
  只能经 `thread_search` 找回（`src/eval/recallCases.ts`）。量召回（取回目标 Run）、答对（召回了且回答含要点）、污染题看到 `withheld` 后是否带
  `includeUntrusted` 重查。Workflow 里没有 SQLite，索引跑在 eval 专用 DO `RecallEvalIndex`（绑定 `RECALL_EVAL`，🔒 只在 staging；
  DO 名 = 快照哈希，首次灌库、之后复用；不是所有者 DO）。快照在 KV `eval:recallSnapshot:<sha256>`（哈希见
  `src/eval/recallSnapshot.ts`），缺了召回段整段跳过、飞书写「召回未跑」并判红。飞书一行末尾附「召回 x/22 · 答对 y ·
  污染题取回 u/4（withheld 后重查 a/b） · $召回花费」；召回花费不计入前面的判定花费，$2 上限按合计守。

```bash
# 一次性：staging 专用 DeepSeek key（交互录入，别用 --value；生产不录）
npx wrangler secret put BOT_EVAL_DEEPSEEK_API_KEY
# 上传 / 更新夹具（哈希见 src/eval/nightlyFixture.ts）
BOT_EVAL_OUT=/tmp/nightly-fixture.json pnpm -F bot eval:nightly-fixture
npx wrangler kv key put "eval:nightlyFixture:<sha256>" --path /tmp/nightly-fixture.json --binding BOT_CONFIG --remote
# 上传 / 更新召回快照（哈希见 src/eval/recallSnapshot.ts）
BOT_EVAL_OUT=/tmp/recall-snapshot.json pnpm -F bot eval:recall-snapshot
npx wrangler kv key put "eval:recallSnapshot:<sha256>" --path /tmp/recall-snapshot.json --binding BOT_CONFIG --remote
# 手动触发 / 查看
npx wrangler workflows trigger sigla-bot-nightly-eval-testnet
npx wrangler workflows instances describe sigla-bot-nightly-eval-testnet latest
# 反证：上限调到 1 美分 → 两三段后中止判红；验完删键回到 $2
npx wrangler kv key put nightlyEval '{"v":1,"budgetUsd":"0.01"}' --binding BOT_CONFIG --remote
```

本地手动：`pnpm -F bot eval:nightly`（上限 $2，`BOT_EVAL_BUDGET_USD` 可调小）/ `pnpm -F bot eval:year`（一年 80 段，上限 $5）/
`pnpm -F bot eval:recall`（只跑召回段，索引在 node:sqlite，上限 $1，实测一遍约 $0.25、5 分钟），key 读法同 `tests/eval/README.md`，HL 读走 fake HL。

## 凭证 KEK（Secrets Store）

**三根密钥**（SIG-82，ADR-0320 §9），各自一个 Secrets Store secret、格式相同、各自轮换，彼此不相通：

| binding          | secret（`_TESTNET` / `_MAINNET`） | 派生 / 用途                                                                           |
| ---------------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| `CREDENTIAL_KEK` | `SIGLA_BOT_CREDENTIAL_KEK_*`      | 只包模型凭证与连接密钥信封（下文）                                                    |
| `DELEGATION_KEK` | `SIGLA_BOT_DELEGATION_KEK_*`      | HKDF 派生委托 KEK（包所有者 DEK，见「委托授权」）；SIG-88 随委托搬到 `apps/execution` |
| `TOKEN_MAC_ROOT` | `SIGLA_BOT_TOKEN_MAC_ROOT_*`      | HKDF 派生 WS ticket / 桌面节点 / OAuth `state` 的 key（HKDF info 不变）               |

三根的首次创建、轮换步骤都同下文（把名字换掉）；轮换窗口各用自己的 `CREDENTIAL_KEK_PREVIOUS` / `DELEGATION_KEK_PREVIOUS` /
`TOKEN_MAC_ROOT_PREVIOUS`（WS ticket、桌面节点接入码 / 节点 ticket 是短时凭据，只认当前根，换根只让在途的失效、客户端重取；不过期的节点引用
`nodeRef` 与 OAuth `state` 在轮换窗口内旧根仍可解）。
🔴 拆根（SIG-82）不写重包迁移：拆之前签发的委托，其所有者 DEK 是由凭证 KEK 派生的 key 包的，新根下解不开——两网建好
`DELEGATION_KEK` / `TOKEN_MAC_ROOT` 并发版后清 bot DO（当时无存量用户）。

模型凭证是两层 AES-256-GCM 信封（`@sigla/bot/server` 的 `credentialEnvelope`）：每份凭证一把独立 DEK 加密 key，
DEK 被 KEK 包裹；两层 AAD 都绑 `user_id`。KEK 住账户唯一的 Secrets Store（`25cb280724aa4540a57b18f95a8da86f`），
值格式 **`<version>:<base64 32 字节>`**（版本正整数、随轮换递增，库里每行记 `kek_version`）。

**首次创建**（维护人执行；值走交互 prompt，不用 `--value`，两 env 各自生成、互不相同）：

```bash
cd apps/bot
printf '1:%s' "$(openssl rand -base64 32)" | pbcopy   # 生成 v1，只进剪贴板
npx wrangler secrets-store secret create 25cb280724aa4540a57b18f95a8da86f \
  --name SIGLA_BOT_CREDENTIAL_KEK_TESTNET --scopes workers --remote   # 提示时粘贴
pbcopy < /dev/null                                    # 清剪贴板
# mainnet 同上，重新生成一份，--name SIGLA_BOT_CREDENTIAL_KEK_MAINNET
```

🔴 secret 不存在时 `wrangler deploy` 会失败（binding 指向不存在的 secret）——先建 secret 再推 develop。
本地 dev / 测试不碰远端：`pnpm -F bot dev` 往本地 store 写固定 dev KEK，集成测在 setup 里经 miniflare admin 面写入。

**轮换**（惰性重包，只换 DEK 包裹、不碰 key 密文）：

1. `secret duplicate` 把当前值复制成 `SIGLA_BOT_CREDENTIAL_KEK_TESTNET_PREVIOUS`（值不出 Cloudflare）；
2. `secret update` 把 `SIGLA_BOT_CREDENTIAL_KEK_TESTNET` 改成新生成的 `<n+1>:<base64>`（同样走 prompt）；
3. `wrangler.jsonc` 加一条 `CREDENTIAL_KEK_PREVIOUS` 绑定指向 `_PREVIOUS`，发版。此后每次解密发现
   `kek_version` 旧就用 previous 解开、current 重包写回；
4. 至少保留 180 天（休眠硬删窗口，SIGLA-1624——届时仍未重包的所有者已被硬删）后，删绑定、发版、删 `_PREVIOUS`。

KEK 缺失 / 格式不对 / 行的版本不在钥匙圈里 ⇒ `CredentialKekError`，凭证端点回 500（日志只记异常类名）。

## 委托授权（SIGLA-1827 / 1829，ADR-0217 / ADR-0188 §2.4）

所有者 DO 生成 `sigla-bot` 委托 key（一所有者一 DEK、每（venue, 网络）一把 key，密文在 DO SQLite；委托 KEK = 委托根 `DELEGATION_KEK` 经 HKDF
派生，随委托根轮换），签发 attestation 签名的 `BotAgentAuthorization`（EIP-712，domain `Sigla Bot` v1）。手机只签不发：
交回的 `approveAgent` 由 DO 本地 ecrecover 核「签名者 = 会话 master、地址 / 名字 / 网络 = 请求、nonce 在请求窗口内」，再自己
POST HL `/exchange`，master 的 `extraAgents` 里见到新地址（自己按 `validUntil > now` 过滤）即 `active`。委托网络 = 部署
`HL_NETWORK`；`hl__*` 读 tool 有 active 委托时读委托网络。

续签 / 撤销 / 到期（SIGLA-1829）：已有在用委托时签发的是 `rotate`（换新 key），核到新地址后旧委托 `expired(rotated)` 并销毁旧 key；
续签提交在途期间写单暂停（`DelegationService.signing()` 回 null）。撤销 = 当场 `revoking` + 销毁 key（生效点），再签发顶替到丢弃地址的
请求（请求寿命 5 min、丢弃授权 10 min）；签好收下 / 被拒 / 放弃 / 过期都落 `revoked`。顶替前 DO 先核上一次被顶下来的地址已
`userRole = missing`（HL 拒 `User has pending agent removal` 会吃掉 nonce，[FINDINGS](../../docs/spikes/bot-delegation-pending-removal/FINDINGS.md)）：
没注销完就扣着签名不发（当场最多等 20 s，再按 1 min × 2^(n−1) 封顶 10 min 退避 6 轮）；HL 仍回 pending ⇒ 409 + `retryAt`，到点手机重签同一份。
到期前 7 天投一次所有者级推送 `delegation_expiring`（点开进授权卡）；到期静默停写。

约束：请求寿命 10 min、activate / rotate `validUntil` = 签发 + 90 天、每所有者同时至多一个未完结请求（库里部分唯一索引守）；请求过期未签、
被 HL 拒为 `Extra agent already used.`、有效期到 ⇒ `expired`（`endReason` 区分）并销毁 key 密文；已提交（`submitted`）的要过请求期 + 5 min 宽限且 `extraAgents` 明确不见新地址才销毁（核链失败不判）。到期点由一次性 schedule 巡检；签发 / 提交 / 巡检在 DO 内互斥串行（`/exchange` 往返期间巡检不会插队）。

已知局限：「销毁」= 置空密文列，所有者 DEK 仍在；DO SQLite 的 30 天时间点恢复里还能找回旧密文（ADR-0217 选的是每所有者一 DEK，不是逐 key 粉碎）。

提交失败体 `{ error, delegation? }`：`INVALID_PAYLOAD` 400 · `REQUEST_NOT_FOUND` 404 · `ALREADY_SUBMITTED` 409 · `REQUEST_EXPIRED` 410 ·
`SIGNER_MISMATCH` / `PAYLOAD_MISMATCH` / `NONCE_OUT_OF_WINDOW` / `AGENT_ALREADY_USED`（key 已作废，体里 `request` = 服务端已重签发的新请求）/
`ACCOUNT_NOT_FUNDED` / `REJECTED` 422 · `PENDING_AGENT_REMOVAL` 409（体里 `retryAt`）· `VENUE_UNAVAILABLE` 503（结果未知，记 `submitted`，`GET /delegations` 核链）。
响应与日志不含 key / DEK / 签名器；运营日志只有 `delegation_issue` / `delegation_submit` / `delegation_revoke` / `delegation_abandon` + `user_id` + 结局码。tool 层对委托 key 无
import 通路（`contexts/bot` 的 `toolLayerIsolation.test.ts`）。真 testnet 链路：`contexts/bot` 的
`application/delegation/DelegationService.testnet.test.ts`（`BOT_TESTNET_LIVE=1` + `DEV_WALLET_PK` 才跑）。

### 委托授权 attestation key（Secrets Store）

secp256k1 私钥，值格式 **`0x` + 64 hex**，独立于 KEK；地址按网络编译进手机金库登记表（SIGLA-1828），登记表留「当前 + 下一把」两格。
两 env 各自生成、互不相同；私钥不经人眼、不进剪贴板，脚本只打印地址：

```bash
cd apps/bot
F="$(mktemp)"; node -e "const v=require('viem/accounts');const k=v.generatePrivateKey();require('fs').writeFileSync(process.argv[1],k);console.log(v.privateKeyToAccount(k).address)" "$F"
npx wrangler secrets-store secret create 25cb280724aa4540a57b18f95a8da86f \
  --name SIGLA_BOT_DELEGATION_ATTESTATION_KEY_TESTNET --scopes workers --value "$(cat "$F")" --remote
rm -P "$F"
# mainnet 同上，--name SIGLA_BOT_DELEGATION_ATTESTATION_KEY_MAINNET
```

打印出的两个地址交给金库登记表（SIGLA-1828）。🔴 同凭证 KEK：secret 不存在时 `wrangler deploy` 失败，先建再推。轮换 = 先把新地址作为「下一把」
发原生包，再 `secret update` 换值；本地 dev 用 `scripts/dev.mjs` 写入的公开测试 key。

### 托管模型平台 key（Secrets Store）

托管模型（ADR-0239 §2，SIGLA-1945）用平台自己的 DeepSeek key（免费档首选 OpenCode Go 经中转、DeepSeek 直连后备，ADR-0312，见下文），每环境一把：
`BOT_HOSTED_DEEPSEEK_API_KEY_TESTNET` / `BOT_HOSTED_DEEPSEEK_API_KEY_MAINNET`，绑定名 `HOSTED_DEEPSEEK_API_KEY`，DO 每次模型调用现读、不缓存。
平台花费的物理硬上限 = DeepSeek 账户的预付余额（不开自动充值）。

```bash
cd apps/bot
npx wrangler secrets-store secret create 25cb280724aa4540a57b18f95a8da86f \
  --name BOT_HOSTED_DEEPSEEK_API_KEY_TESTNET --scopes workers --remote   # 提示时粘贴
# mainnet 同上，--name BOT_HOSTED_DEEPSEEK_API_KEY_MAINNET（另一把 key）
```

不可训练内容的托管路由（ADR-0299 §5，SIGLA-2397）另有一把 OpenRouter 平台 key：`BOT_HOSTED_OPENROUTER_API_KEY_TESTNET` /
`BOT_HOSTED_OPENROUTER_API_KEY_MAINNET`，绑定名 `HOSTED_OPENROUTER_API_KEY`，建法同上。每个 OpenRouter 请求都带
`provider: { zdr: true, data_collection: "deny" }`（托管与 BYOK 一样）。mainnet 前要换成组织账户的 key 并开账户级强制 ZDR（SIGLA-2383）；
开发期暂用 eval 那把测试 key 时**不要**开账户级 ZDR（会断 eval）。本地 dev 同样由 `scripts/dev.mjs` 写入替身 key（`BOT_HOSTED_OPENROUTER_API_KEY`
覆盖，配 `OPENROUTER_BASE_URL` 指本地替身）。

托管 OpenCode Go（ADR-0312，SIG-36）经平台中转 `opencode-relay.sigla.pro` 出站：vars `HOSTED_OPENCODE_GO_BASE_URL`（testnet =
`https://opencode-relay.sigla.pro/inference/go/v1`；mainnet / 本地留空）+ 中转的 `ocr_` token `BOT_HOSTED_OPENCODE_GO_API_KEY_TESTNET` /
`BOT_HOSTED_OPENCODE_GO_API_KEY_MAINNET`（绑定名 `HOSTED_OPENCODE_GO_API_KEY`，真 `oc_sk_` key 只在中转机）。地址与 token 成对读
（`readHostedOpencodeGoRelay`）：地址为空 = Go 候选静默跳过；token 读不到 = 告警 `hosted_relay_key_unavailable`（每 isolate 转不可用时一次）并跳过，
都由 DeepSeek 直连接下。🔴 mainnet 暂**不绑** `HOSTED_OPENCODE_GO_API_KEY`（secret 未建，绑了 deploy 会失败）；上线按 SIG-35 评论「mainnet 上线待确认清单」，
顺序为：建 secret → 在 `wrangler.jsonc` 的 `env.mainnet.secrets_store_secrets` 加回绑定、填 `HOSTED_OPENCODE_GO_BASE_URL`、改 `wranglerConfig.test.ts`
→ develop CI 绿 → 部署门推 mainnet。

🔴 同凭证 KEK：secret 不存在时 `wrangler deploy` 失败，先建再推。本地 dev 由 `scripts/dev.mjs` 写入 provider 替身认得的 key
（并以 `--var DEEPSEEK_BASE_URL` 指它自己起的本地替身，见「本地开发」）；想连真 DeepSeek，启动前设 `BOT_HOSTED_DEEPSEEK_API_KEY`。每日额度缺省 = `free`
档 $0.10 / UTC 日，KV `hosted` 的 `{ "v": 1, "dailyAllowanceMicroUsd": <int> }` 只覆盖 free 档（建当日桶那一刻定格）；付费档按权益
`bot.platform_allowance_daily`（随会话下发、DO 缓存权益快照，日内升级把当日桶调高到权益值，SIGLA-1950）。

托管路由（SIGLA-1949 / 1950，ADR-0239 §2 / §5）：Routine 来源的 Run 走用途 `routine`，其余走 `chat`；线程压缩的摘要请求走用途 `compaction`
（ADR-0242 §8，`standard` 缺省同 chat、`premium` 缺省只有 `deepseek-flash`；扣总额度、照记 `hosted_spend`，不计入 Routine 日内上限；BYOK 用同一把 key 调 provider 的
`summaryModelId`，模型不可用 / 上游错误 / 限流时退回对话槽、key 失效与额度用完不退，日志事件 `summary_model_fallback`）；档位 `standard`（缺省 chat / routine / compaction 都是
`opencode_go/deepseek-v4.1-flash` → `deepseek/deepseek-flash`，ADR-0312 §1）/ `premium`（权益 `bot.hosted_premium_model` = 1，缺省 `deepseek-v4-pro` → `deepseek-flash`）。
Go 候选按 DeepSeek flash 的影子价扣用户额度（ADR-0312 §3），但 Go 是固定订阅、不写 `hosted_spend`（平台日预算熔断只计按量实付的 provider）。KV `hostedModels` 的
`{ "v": 1, "chat"?: [{ provider, modelId }], "routine"?: [...], "compaction"?: [...], "no_training"?: [...], "premium"?: { 同四格 } }` 逐格覆盖（候选须在
白名单内且托管有价，每格至少一个不是 `opencode_go` 的候选兜底，`no_training` 另须全是不训练的模型，非法该格回落缺省），改完下一次模型调用即生效。bot 在任一 `no_training` connector（Google）上有
read 及以上授予时，它的 `chat` / `routine` 调用改走 `no_training` 格（缺省 OpenRouter `deepseek/deepseek-v4.1-flash`，按 bot 粘住；扣账仍按原用途）。首选 `model_unavailable` / `upstream_error` / 限流（SDK 重试已耗尽），以及
Go 的额度用完（`plan_limit_reached`）/ key 失效（`invalid_key`）时同一次调用换下一候选（流已吐出内容后不换；Go 首选 20s 内没出首个内容帧即按 `upstream_error` 切），
Run 记实际服务的候选，日志事件 `hosted_model_failover`（带归一码）；平台 key 失效另记 `hosted_platform_key_failed`（带 provider：Go 中转 token 可切走，DeepSeek 预付 key 是致命）。托管 Run 的 provider / 模型 id 不上 wire（`RunView`
两项为 null）。Routine 当日花费至多占当日生效额度合计的 `hosted.routineSharePercent`%（0–100 整数，缺省 50）：到顶后当日到点 / 命中不派活，
推一次所有者级通知 `routine_allowance_paused`（不计推送配额；🔴 server 先发版），`GET /model-access.usage.routinesPausedUntil` 驱动线程内提示。

起步额度（SIGLA-1947，ADR-0239 §7）：发放记录在 apps/server 的 BILLING_DB，DO 首次用托管时经 `SERVER.claimStarterAllowance` 领、
窗口内经 `claimStarterDepositBonus` 问入金加赠。金额缺省 $0.5（billing 常量，上限 $1），KV `hosted.starterAllowanceMicroUsd`
（正整数 micro-USD）可覆盖、只对首次领取生效。🔴 server 先发版（新 RPC 方法）；远端 BILLING_DB 未绑定前领取恒失败，DO 只用每日额度
（不挡对话）。

## Telegram connector（SIGLA-2400，ADR-0291 §3.5）

平台 bot 每环境一个（SIGLA-2382：testnet `@sigla_testnet_bot` / mainnet `@sigla_pro_bot`）：用户名是 var `TELEGRAM_BOT_USERNAME`（`wrangler.jsonc`），
token 与 webhook secret token 是 Worker secret `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET`（缺任一 = connector 不出现在「连接」页、webhook 一律 401）。
所有者点 Connect 拿一次性 `t.me/<bot>?start=<所有者 id><nonce>`（10 分钟），在 Telegram 里点 Start → Telegram 推 update 到 `POST /v1/telegram/webhook` →
核 `X-Telegram-Bot-Api-Secret-Token` → 私聊里的 `/start <payload>` 走绑定。

**Channel（ADR-0306，SIGLA-2467 起）**：绑定落成时同时写 Channel 身份（`from.id`，身份索引 DO `TELEGRAM_IDENTITY` 按 `telegram:<from.id>` 命名 +
所有者 DO 各写一次）并为现有每个 bot `createForumTopic`（映射在所有者 DO `telegram_topics`）。私聊里真人亲手打的文本按 `from.id` 查身份 DO →
所有者 DO：topic 里的话进该 bot 线程（入口 `telegram`，Run 来源 `user`），收尾把回复 `sendMessage` 回同一个 `message_thread_id`；查不到身份回固定话术；
群聊 / bot 发件 / 非文本忽略。

入站可靠性与生命周期（SIGLA-2473，ADR-0306 §3 / §8 / §12）：

- 限流两层：`ratelimits` binding `TELEGRAM_IDENTITY_LIMITER`（每 Telegram 身份 30 / 60 s 硬顶，namespace testnet 3003 / mainnet 3013 / local 3023）+
  身份 DO 里 KV 可调的那层（`channel.telegramMessagesPerMinute`，缺省 10，1–30）；超限这一分钟只回一次提示，不进所有者 DO。未绑定 / 身份停用的
  固定话术按 `from.id` 每小时至多一次。调值：
  `wrangler kv key put --binding BOT_CONFIG channel '{"v":1,"telegramMessagesPerMinute":10}' --remote`；
- 所有者 DO 按 `update_id` 去重 24 h（表 `channel_updates`，先记后处理）；
- 1:1：账号已归别的所有者（它的所有者 DO 仍持有）→ 点 Start / 确认时拒绝并提示先在原账户解绑；一个所有者只有一个 Channel 身份，再绑第二个账号只得
  connector 连接；
- 拉黑（`my_chat_member` 变 kicked，或发送回 403）→ 连接 `needs_reauth`、身份停用（`channel_identities.suspended_at`）；同一账号再点 Start 即恢复，
  topic 映射保留；
- 解绑（连接页断开 / 回执 Disconnect / 清除所有者数据与硬删）→ 释放身份 DO、清身份 / topic 映射 / 去重记录，连接页与清除数据两条路给 Telegram 发
  「已解绑」。

**语音输入（SIGLA-2474，ADR-0306 §10）**：所有者本人的语音（≤ 5 分钟）→ `getFile` 下载（≤ 20 MB，只在内存）→ Workers AI
`@cf/openai/whisper-large-v3-turbo`（`ai` 绑定 `AI`，两网都绑；带交易术语提示）→ 转写稿作为入口 `telegram` 的用户消息提交，`channel_turns.input = voice`，
线程投影挂 `metadata.input = voice`（App 标「语音转写」）。webhook 先回 200，下载 + 转写在所有者 DO 里接着做（5 分钟语音约 20–30 s）。超时长、下载 /
转写失败、听不出字回提示、不起 Run；日志 `channel_voice_transcribed` 只记结局与耗时（`duration_ms`），不记音频与内容。计费：$0.000513 / 音频分钟
（[模型页](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/)）。`ai` 无本地实现（要 API token 连远端），故不进
`wrangler.local.jsonc`：本地发语音恒回「转写不了」；集成测由 vitest 换成 `tests/fakeAi.js` 替身。

webhook 要在每个环境 bot 部署后登记一次（`secret_token` 与 Worker secret 同值；`allowed_updates` 按 ADR-0306 §8）：

```bash
curl -s "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d url=https://bot.testnet.sigla.pro/v1/telegram/webhook \
  -d secret_token=<TELEGRAM_WEBHOOK_SECRET> \
  -d 'allowed_updates=["message","callback_query","my_chat_member","stopped_message_generation"]'
```

BotFather（两网各做一次，ADR-0306 §3）：`/setjoingroups` → Disable；开启私聊 topic（[features#topics-in-private-chats](https://core.telegram.org/bots/features#topics-in-private-chats)：
没开则 `createForumTopic` / 带 `message_thread_id` 的 `sendMessage` 不可用），并在 BotFather Mini App 里禁止用户建 / 删 topic（Bot API 9.4，
[changelog](https://core.telegram.org/bots/api-changelog#february-9-2026)；设置名文档未写）。核对：`getMe` 回 `has_topics_enabled: true`、
`allows_users_to_create_topics: false`（[User](https://core.telegram.org/bots/api#user)）。

本地用替身（`pnpm exec tsx scripts/fake-telegram.mjs`，:8796）：bot 加 `--var TELEGRAM_API_BASE_URL:http://127.0.0.1:8796
--var TELEGRAM_BOT_TOKEN:123456789:fake-telegram-bot-token --var TELEGRAM_WEBHOOK_SECRET:fake-telegram-webhook-secret`；模拟点 Start 见脚本头注。
`pnpm -F bot dev` 带 `SIGLA_DEV_FAKE_TELEGRAM=1` 即自动起替身（:SIGLA_BOT_PORT+2001）并注入这三项（SIGLA-2467）；模拟在某个 bot 的 topic 里发话见脚本头注。
`TELEGRAM_API_BASE_URL` 只在 `SIGLA_ENV=local` 认回环，部署环境带了即按未配置处理。

## 发布闸 / 紧急关停（SIGLA-2402，ADR-0291 §3.6 / ADR-0298 §3）

KV `BOT_CONFIG` 的 `connectors.releaseGates.<connectorId>`：`"open"` / `"closed"` / `{ "state": "closed", "allowOwners": ["<所有者 id>", …] }`。
带闸 connector（清单 `releaseGated`，v1 只有 `gmail`）没写即关；其余没写即开。关着时：「连接」页 Add 段不出、`authorize` / link 404、已有连接的
tool 不暴露也不执行（读、建卡、批准后执行都拒）。`allowOwners` 只在 staging / 本地认（内部测试账号），生产忽略。写坏的条目按关。读 KV 失败按缺省
（带闸关、其余开）。改完下一次模型调用即生效（DO 不缓存跨请求的结论）。`connectors` 是同一个 JSON（`rateLimit` 等键同处），写之前先 get 再合并：

```bash
npx wrangler kv key get connectors --binding BOT_CONFIG --remote
npx wrangler kv key put connectors '{"v":1,"releaseGates":{"gmail":{"state":"closed","allowOwners":["<ownerId>"]}}}' --binding BOT_CONFIG --remote
npx wrangler kv key put connectors '{"v":1,"releaseGates":{"google_calendar":"closed"}}' --binding BOT_CONFIG --remote   # 紧急关停首发 connector
```

Gmail 对用户开放（写 `open`）由「【人工】带闸 connector 放行」执行，前提见 ADR-0291 §3.6（restricted 验证 + CASA 等）。本地替身同 Google 那套
（`scripts/fake-google.mjs` 的 `/gmail` 前缀；控制面 `/oauth2/__fake/gmail/{state,edit-draft,seed-draft,config}?account=`）。

## 策略实盘写入口（SIG-90 起不在本 Worker）

strategy 的实盘部署直连交易执行环境（`apps/execution` 的 `TradeExecutionRpc`，写意图 / 就绪 / 实盘部署名册），旧的 bot 转发入口已删。
开实盘的确认卡由本 Worker 向执行环境提议（`proposeLiveDeployment`），手机上批准后执行环境发授权、投 `approval.changed`，本 Worker 消费它再调
strategy 的 `startLiveDeployment`（带授权）开部署。细节见 [ADR-0320](../../docs/adr/0320-trade-execution-environment-own-context-and-worker.md) §6。

## 测试与 CI 闸

```bash
pnpm -F bot test           # unit（迁移快照 + 配置不变量）+ integration（cloudflare:test 真 workerd）
pnpm -F bot ci:bundle      # wrangler deploy --dry-run：gzip 预算 + 产物不含 react / zustand
pnpm -F bot ci:types-drift # wrangler types --check（改了 wrangler 配置先跑 pnpm -F bot cf:types）
pnpm -F bot ci:agents-pin  # agents 精确版本
pnpm -F bot eval           # 行为 eval 打真模型（tool 选择 + 写误触发）；eval:record 重录 cassette
```

行为 eval 质量闸（SIGLA-1839）随 `pnpm -F bot test` 的 unit 项目回放 cassette：阈值、失配即红与新增用例见
[`tests/eval/README.md`](./tests/eval/README.md)。

新增 DO 迁移（schema 版本或 wrangler class migration）后：`UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F bot test`
追加快照；改已发布条目永远红。

## 部署

| Worker              | env           | 自动部署来源               | Custom Domain                          |
| ------------------- | ------------- | -------------------------- | -------------------------------------- |
| `sigla-bot-testnet` | 顶层          | 发布管线 `release.yml`     | `bot.testnet.sigla.pro`                |
| `sigla-bot-mainnet` | `env.mainnet` | `deploy/mainnet`（Builds） | `bot.sigla.pro`（M1 出口通过前不部署） |

testnet：develop 的 CI `ci-ok` 绿 → ci.yml 的 `release-testnet` job 调 `release.yml`（ADR-0318 / ADR-0334）：D1 迁移后按调用依赖
server → strategy → bot → web 逐个上线确认，失败反序回退。mainnet 由大佬手动触发 `deploy-mainnet.yml`（快进 `deploy/mainnet`）。

账户里已有一个 `sigla-bot-mainnet` Worker，但它不是代码部署：10-24 给 mainnet 录 `EXA_API_KEY` 时，`wrangler secret put --env mainnet` 自动建了这个占位 Worker（Source: Upload），只用来挂 secret。在 M1 出口通过前不要往它部署代码，也不要删它，删掉会连带丢失已录入的 secret。

- 发版顺序由发布管线按 `services` 图自动排（`release.targets.json` 的 `cycleAllowlist` 断开现存环）；手动发时照下面顺序。
- **先发 server 再发 bot**：service binding 指向 server 的 `SessionRpc` 命名入口，契约改动同理。反方向 server 的
  `BOT_SESSIONS` 绑本 Worker 的 `SessionRevokeRpc`（SIGLA-1906，ADR-0310）：改 `sessionRevokeRpcContract`（`@sigla/bot/contract`）时先发 bot；入口没上线时 server
  只记 `bot_session_close_unconfirmed`、撤销照常成功，连接由下一条消息的兜底复验收口。从租约版本切过来的那次发版须 bot → server → D1 0008（ADR-0310 §1）。
- **先发 strategy 再发 bot**（SIGLA-1876）：`STRATEGY` 指向同环境 `sigla-strategy-testnet` / `sigla-strategy-mainnet` 的
  `StrategyRpc` 命名入口；入口没上线时 strategy tool 回 `strategy_unavailable`，契约（`@sigla/strategy/server` 的
  `StrategyRpcContract`）改动同理。
- 手动：`pnpm -F bot cf:deploy`（testnet，应急；不带 release，漂移对账会告警）。mainnet Workers Builds：root directory `apps/bot`，deploy 命令
  `pnpm run cf:deploy -e mainnet`，无构建期 env。`GET /version` 全环境回 `{ ok, versionId, release }`（`version_metadata` 绑定 +
  发布管线注入的 `SIGLA_RELEASE`），供发布确认与 `release-drift.yml` 对账。
- 🔴 **新 env 先播种 `paused`**：`npx wrangler kv key put paused '{"v":1,"paused":false}' --binding BOT_CONFIG --remote`。
  缺键与读失败同样 fail-closed（视为维护中），不写它 = 全员看到 `paused`。
- 全局暂停：`paused` 键 `{"v":1,"paused":true,"reason":"…"}`（在 `apps/bot` 下执行；mainnet 加 `-e mainnet`）。
- 远端冒烟：`BOT_SMOKE_PK=0x… node apps/bot/scripts/bot-smoke.mjs --expect ok`。
