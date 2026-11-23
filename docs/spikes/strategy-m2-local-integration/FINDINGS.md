# SIGLA-2046 本机联调记录

时间均为 UTC，账户为 HL testnet 的 `0xf41b2c70bFE513AaEd943134E69d604f8bC274Cc`。生产归档起初滞后，协调者随后批准用隔离的本地 R2 镜像继续交易验收。

## 本地栈

- Worktree HEAD `b3baf96195f623bbf78b750134212f84e39185ef`。检查时 `origin/develop` 多一个仅改 `docs/strategy/spec.md` 的提交 `84e648460`，Worker 代码一致。
- `PATH="$PWD/.scratch/sigla-2046-local/bin:$PATH" DEV_AUTO_AUTH=1 SIGLA_DEV_BACKEND=local node scripts/dev-slot.mjs web start --ticket SIGLA-2046 --max-age 100000`。已有主检出监听 7001，延长锁判活期限后原锁保留，本检出拿 7002。API 8788，Bot 8888，Strategy 8988，Bot 本地模型替身 10888。
- 启动器 `.scratch/sigla-2046-local/launch.mjs` 复用 `pnpm -C apps/server dev`、`pnpm -C apps/bot dev` 与 `pnpm -C apps/web dev`。Strategy 先 `pnpm -C apps/strategy sandbox:build`，再 `pnpm -C apps/strategy exec wrangler dev --config .wrangler/wrangler.2046.local.jsonc --persist-to .wrangler/state --port 8988 --inspector-port 9988 --var STRATEGY_LIVE_ENABLED:true`。三 Worker 共用本检出 dev registry `apps/server/.wrangler/dev-registry`。
- 临时配置 `apps/strategy/.wrangler/wrangler.2046.local.jsonc`。只有 `MARKET_ARCHIVE` 连远程 `sigla-strategy-market-archive`，Strategy 保持 `ARCHIVE_ROLE=reader`。其余资源本地，Bot 日志确认 `HL_NETWORK=testnet`，各 service binding 已连接。
- Web dev master 从原位置读取测试私钥，仅通过 Vite 进程环境注入。浏览器确认钱包为 `Local` 和指定地址。临时 QA 客户端复用本地 Users SIWE 正常签发的 mobile 会话，模拟批准侧。Web 点击 Allow bots to trade 后已签发真实 Bot 委托请求，但无手机可接收待签任务。QA 客户端随后签并提交原请求，Bot 于 07:33:34 返回 active，过期 2027-02-17。Web 自动登录的 SIWE 会话在服务端也归为 `mobile`，故 Web 点击的审计字段会显示 `client=mobile`。
- 原始记录在同目录 `evidence.jsonl`。Web 截图 `web-delegation.png`、`web-phone-required.png`、`web-kill-engaged.png`。

## 行情镜像与推送取证

07:46–07:47，通过临时 Wrangler 入口从 `SOURCE_ARCHIVE` 的生产绑定只读 `list/get`。复制 310 个对象到本地 `sigla-2046-archive-mirror-local`，包括 ADA、AAVE 的 15m / 1h / 4h / 1d 分块、资金费、市场配置、`coverage.json` 和 `revisions.json`。07:48 起从 Node 直接向 HL mainnet `/info` 读 `candleSnapshot`，用产品的 `createArchiveWriter` 写本地 R2。首次补 308 根/币，覆盖推进至 07:45 收盘。随后每根收盘后 10.5 秒拉取并校验连续性。生产绑定在复制后从临时配置移除，Strategy 一直为 reader。

交易阶段使用 `apps/strategy/.wrangler/wrangler.2046-mirror.local.jsonc` 和临时入口 `apps/strategy/.wrangler/qa-mirror.mjs`，端口及产品 HTTP、DO、Bot RPC 入口同上。两个临时本地 Queue 的 consumer 仅记消息种类并 ack。交易管线和 Strategy 的 outbox 生产逻辑沿用产品实现。Queue 证据在同目录 `queue.jsonl`。

## 联调清单

| 编号 | 结果 | 证据 |
| --- | --- | --- |
| A1–A2 | ✅ 本地替代 | 四进程连通，`GET /quota` 的 `liveEnabled=true`。 |
| A3–A4 | ✅ 本地替代 | HL unified account 的可用 USDC 999，开工无仓无单。Bot 委托 active。Web 自动登录，脚本走 SIWE mobile 会话。 |
| A5 | ✅ | 07:28:03 ADA mainnet 0.153565 / testnet 0.15378，价差 0.1400%。AAVE 109.175 / 109.45，价差 0.2519%。 |
| A6 | ✅ | 原联调脚本保存。ADA 回测 `806f309c-ff8b-4a13-a344-f723db1c6172` 2572 根、1107 笔。AAVE 回测 `9a424524-8733-40cb-bcf6-a21aacc1ce89` 2572 根、884 笔。两者请求 30 天，实际 26 天多。 |
| B1 | 未验 | 手机 UI。 |
| B2 | ✅ API 核对 | ADA 07:33:54 预检 11 项通过。余额 999，空仓无挂单，2×30=60 USDC 的单笔名义，单笔上限 100、日上限 1000，往返名义 120，活跃 0/10，委托有效。 |
| B3 | ✅ API 样本标记 | 预检 `backtestSample={days:26,tradeCount:1107,small:true}`。手机勾选项未验。 |
| B4 | 未验 | Bot 实盘确认卡。 |
| B5 | ✅ 启动与链上杠杆 | ADA 07:36:17 HTTP 201，部署 `4791e0ed-2b5b-4afe-8ec1-97e34a363ae1`。AAVE 07:36:52 HTTP 201，部署 `34e5146d-0f3f-4857-9c91-83a101cf1413`。07:37:23 HL testnet `activeAssetData` 均为 `isolated/2`。回撤上限 5%（产品允许 5–90%）。07:53 重跑请求 120 天，归档截成 6,751 根，1,231 笔，API 仍为 `days=70,small=true`。无 ≥90 天的 15m 样本，手机 UI 未验。 |
| C1 | ✅ | 08:00 收盘由补齐的真实 mainnet 15m 数据触发。AAVE 08:00:46.992 成交 0.18 @ 109.74，HL oid `65586052369`，费用 0.018764 USDC（含 builder 0.009876）。ADA 08:01:49.600 成交 129 @ 0.15403，oid `65586095048`，费用 0.018875。两个部署各有匹配的 `live_write` 和 `fill`。本地 Queue 捕获 `live_opened`。 |
| C2 | ✅ | AAVE mainnet 收盘 109.54，脚本止损 109.10184，实际回撤保底价 101.4066667，挂了更近的脚本止损 109.1（oid `65586053014`）以及止盈 109.97（`65586053013`）。ADA 止损 0.15324（`65586096361`），止盈 0.15447（`65586096360`）。HL `frontendOpenOrders` 四笔均为仓位级触发单，跟部署回执的 OID 一致。 |
| C3 | ✅ | 两轮均由 HL 自然触发止盈。AAVE 08:56:09.077 成交 0.18 @ 110.09（TP oid `65586627594`，gross PnL 0.063，fee 0.018825）；ADA 08:56:27.078 成交 130 @ 0.15398（TP oid `65587718202`，gross PnL 0.026，fee 0.019015）。HL 仓位和两腿归零，部署各记 `trade.exitTrigger=take_profit`，账本的净 PnL 为 AAVE 0.025411、ADA −0.012006。下一次分钟对账 08:57:05 后认领，08:57:06.705 / .704 两条 `live_closed` 入本地 Queue，距 HL 成交约 57.6 / 39.6 秒。ADA 当时为用户暂停，AAVE 仍运行。 |
| C4 | ✅ | AAVE cloid `0xe0d3a3356e3f82a48ddd5ff0749fd9a8` 在订单时间后 856ms 的响应首次可读。上一次请求在订单时间后 11ms 发出，返回 `unknownOid`。ADA cloid `0xc19c514128e27a8befee3ca73f41237b` 在订单时间后 363ms 的响应首次可读。差值按 HL 的订单时间与本机 HTTP 收包时间计算，轮询间隔约 0.75s。 |
| C5 | ✅ 已观察 | 最终核对全部五个部署的 15 条 `live_write`，6 `filled`、8 `applied`、1 `resting`，没有 `rejected`、`denied`、`unknown` 或 `live_skipped`。本次价差拒单数为 0。 |
| D1 | ✅ | 08:02:15.873 以测试 master 手动加 72 ADA @ 0.15402（oid `65586112029`），HL 变为 201 ADA、`entryPx=0.154026`。08:04:05.267 部署发出 `position_drift`，expected 129、actual 201、actualEntryPrice 0.154026。随后 `paused/drift`，Queue 收到 `paused_drift`。未选采纳实际仓位直接恢复时，08:04:38 回 409，recorded 129 @ 0.15403、actual 201 @ 0.154026。 |
| E1 | ✅ | Bot 每分钟上限为 1。08:00 收盘 AAVE 先发，ADA 在 08:00:48.935 排队至 08:01:48.157，08:01:49.600 成交。排队中的请求只读观测到 `{barOpenTime:1795074300000,seq:0}`，与最终写入 `live_write` 的键、cloid 一致。Queue 收到 `live_deferred`，Web 显示 “Entry queued”（`web-entry-queued.png`）。手机界面未验。 |
| E2 | 未验 | 未造同时竞争额度。 |
| F1 | ✅ 暂停保留离场单并恢复 | AAVE 08:01:18 暂停，08:01:19 HL 仍有 0.18 @ 109.74 和两笔原离场单 OID，08:01:19.300 mobile 恢复。原策略以 IOC 开仓。08:15 另用同脚本的限价版本，通过正常保存、回测、实盘启动链路创建 ADA GTC，再由 kill switch 触发同一暂停用例撤掉开仓单（见 G2）。 |
| F2 | ✅ | ADA 偏差暂停后 08:05:31.539 重试 `stop keep` 成功，`status=stopped`。HL 仍有 201 ADA @ 0.154026 和原 TP/SL OID 65586096360、65586096361。08:06:01.495 随后以测试 master 的 reduce-only 单平掉 201 ADA @ 0.15361（oid `65586260376`），两笔仓位级单随仓位清零。 |
| F3 | ✅ | 08:30 ADA 新部署 `e2d5f482-0979-4459-95fb-fad2d0688c68` 开 130 @ 0.15391，挂 TP/SL 65587169010/65587169011。08:32 拉闸期间 `stop close` HTTP 200，账本记 `reduceOnly:true` 和 `trade`。HL 08:32:51.477 全平 130 @ 0.15363（oid `65587246714`，费 0.018972）。随即 ADA 无仓无单，AAVE 仍有仓位和离场单。 |
| G1 | ✅ 两个部署暂停 | 07:37:23 Web 拉闸，ADA 和 AAVE 在 07:37:23.668 / .661 记录 `paused/kill_switch`。07:51:40 重测，临时本地 Queue 收到两条 `paused_kill_switch`（AAVE .397、ADA .400）。 |
| G2 | ✅ | 本地模型替身触发真实 Bot 用户 Run `01a1f2c0-47b4-7b09-95a3-077cbe07b25d`。07:40:53 `hl__place_order` 记 `ok=false,errorCode=kill_switch`。08:15:47 ADA 限价版本部署 `0c035a75-9ad6-44aa-a2c5-a0843fb44fbe` 真实挂单 132 @ 0.1505（oid `65586625630`）。08:16:02 拉闸后策略生命周期 `cancel` 回 `applied`，HL 08:16:03.292 记 `canceled`。同时 AAVE 仓位 0.18 与两笔离场单 65586627594/65586627595 仍在。08:32 拉闸后 ADA `stop close` 的只减仓 IOC 通过并全成（见 F3）。 |
| G3 | ✅ API | 拉闸期间 07:37:44 恢复回 409 `KILL_SWITCH`。07:41:08 mobile 解除，ADA 07:41:14、AAVE 07:41:20 恢复 `running`。 |
| H1 | 未验 | 90 天委托刚签发，未造临近到期的续期提醒。 |
| H2 | ✅ | 09:00:59 AAVE 为 `running`，0.18 @ 110.12，TP 65588260251、SL 65588260252。09:01:09.782 Bot 撤委托成功，HL `extraAgents` 证实原 `sigla-bot` 已被短效丢弃地址顶替。09:02:05.263 分钟对账记 `paused/delegation_revoked`，09:02:06.269 Queue 收到 `paused_delegation_revoked`。09:02:32 两笔原离场单仍在，AAVE 仍为 0.18，撤销前后该部署均为 6 条写回执；尝试恢复回 409 `DELEGATION_INACTIVE`。随后进入清理。 |

## 阻塞与接缝

1. **归档阻断实盘信号**。本地 Strategy 的 `GET /archive/range?coin=ADA&interval=15m` 07:38:39 仍回 `to=1794797100000`。AAVE 同一终点。mainnet HL `candleSnapshot` 在 07:35:21 返回刚收盘根，ADA close 0.15351，AAVE close 109.14，收盘 11-19 07:30。远程归档比该根落后 76 小时 45 分钟。两部署 201 后已设杠杆，`cursor=1794796200000`。启动预热按 `deps.ts:114–117` 取归档覆盖上限。收盘在 `liveAdvance.ts:386–393` 发现缺下一根，每 30 秒重试。启动没有归档新鲜度检查，页面可显示运行中同时没有新信号。
2. **预检通过后启动可回 `account_unavailable`**。同一分钟内快速调用预检与启动，ADA 07:34:59 预检通过，07:35:00 启动 422，原文 `The master account could not be read; try again later`。07:35:01 AAVE 预检也报同码。稍后单独启动成功。代码上 reader 共享 100 权重/滚动分钟（`contexts/strategy/src/domain/archive/throttle.ts:63–72,101–119`），unified 账户一次预检依次消耗 20+2+20+2。预算不足前置抛 `hl_account_read_throttled`（`apps/strategy/src/platform/liveAccountReader.ts:268–271`），到 `contexts/strategy/src/application/deployment/livePreflight.ts:121–133` 统一变成 `account_unavailable`。当前复现与预算耗尽相符。08:04:38 在 ADA 两次分钟偏差探查后，紧接一次 409 `POSITION_DRIFT` 恢复请求发送 `stop keep`，还复现 500 `INTERNAL_ERROR`。Workerd 明确记录 `Uncaught Error: hl_account_read_throttled`（`liveAccountReader.ts:270:43`）。生命周期的读调用见 `liveLifecycle.ts` 的 `settleToExchangeShare`，路由见 `apps/strategy/src/routes/deployments.ts:266`。
3. **Web 待签触发与手机批准**。Web 发起后页面报 `Couldn’t send the request to your phone. Check your connection and try again.`。Worker 委托在 `requested`，本地 mobile SIWE 会话随后提交同一申请并成功。Web 设计明确只转发（`apps/web/src/pages/bot/settings/DelegationSection.tsx:1–4,70–71`）。
4. **回撤参数边界**。额外尝试 0.25% 想覆盖保底价更近的情况。产品按 5–90% 拒绝 `drawdown_out_of_range`。有效部署用 5%。未改变策略或产品代码。

## 收尾

- 09:02:54 前两条剩余部署均以 `stop keep` 停止。全量账本核对 5 个部署全部 stopped。Bot 策略恢复为原来的 `per_trade`、每分钟 10 次，kill switch 解除。
- 09:02:57 测试主账户 reduce-only 平掉剩余 0.18 AAVE @ 110.13（oid `65588342236`）。ADA 此时已空仓。两笔 AAVE 离场单随仓位清零，无需额外发撤单。
- 09:03:03 HL testnet `clearinghouseState.assetPositions=[]`，`totalNtlPos=0.0`，`totalMarginUsed=0.0`，`openOrders=[]`，`frontendOpenOrders=[]`。09:03:41 unified 账户现货可用 USDC 为 998.791618，hold 为 0。原有 `sigla-agent` 地址未动，本次 Bot 委托的原签名地址已撤销，链上顶替地址按产品流程设置短有效期。
- 临时行情脚本、观察脚本、Web 和三 Worker 已停止。删除本地 QA 会话文件。测试私钥只从主检出读取到进程内存和 Web 启动环境。本检出 Git 无变更。
- 手机 UI 与真实推送送达不在本轮范围。推送证据为本地 Queue 收到的消息。E2、H1 和 Bot 实盘确认卡未覆盖。强平按清单留待后续。

[原始联调记录](./evidence.jsonl) · [本地 Queue 收件](./queue.jsonl) · [Worker 错误摘录](./relevant-worker-errors.txt) · [Web 排队截图](./web-entry-queued.png)

[HL API 环境](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api) · [HL Info 订单与成交](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) · [HL 永续账户和杠杆](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals) · [HL Exchange 写入](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) · [Cloudflare 本地开发与远程绑定](https://developers.cloudflare.com/workers/local-development/)
