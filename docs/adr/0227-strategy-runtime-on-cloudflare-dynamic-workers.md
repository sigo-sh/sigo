---
status: accepted
date: 2026-10-31
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0337-strategy-observations-and-rules-compiled-to-script
codified_in: []
---

# 0227. 策略运行时全部放在 Cloudflare：独立 Worker + 所有者 DO + Dynamic Workers 沙箱 + R2 行情归档

Date: 2026-10-31

## Status

Accepted（2026-10-31，`/grill-with-docs` 会话 Q19 / Q21–Q27 / Q38–Q42，大佬确认，并特别要求兼顾成本、效率和「一个平台」的运维）。Dynamic Workers 还是 open beta，落地前的 spike 见 spec §13。spec 见 [`docs/strategy/spec.md`](../strategy/spec.md) §6–§9。本 ADR 取代此前讨论过的「Cloudflare + ECS + LEAN」方案，那个方案没有入库。

## Context

- **负载形态**：大量小而短的计算（K 线收盘时求值一次，15m 及以上周期）；按所有者隔离的状态；必须隔离的不可信脚本（AI 写、用户可改）；整点会集中触发。模拟运行的盘中止损按分钟用 1m K 线检查。M1 不需要常驻长连接。
- **团队现状**：Bot（`apps/bot`）和 server（`apps/server`）都跑在 Cloudflare 上，用 Hono、DO SQLite、Analytics Engine，HL 红线告警推飞书。
- **平台事实**（2026-10-31 核过）：
  - [Dynamic Workers](https://developers.cloudflare.com/changelog/post/2026-03-24-dynamic-workers-open-beta/)：2026-03-24 起 open beta，付费计划可用，没有 GA。可以用 `globalOutbound: null` 断网，用 `limits.cpuMs` 限 CPU。[计费](https://developers.cloudflare.com/dynamic-workers/pricing/)：每天用到的每个不同 Worker（ID + 代码）$0.002，另按请求和 CPU 计费。
  - [DO alarm](https://developers.cloudflare.com/durable-objects/api/alarms/)：每个 DO 同时只有一个，至少执行一次。
  - DO 主动建立的出站 WebSocket [不能休眠](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)。
  - [Containers](https://developers.cloudflare.com/containers/) 已在 2026-04 GA。
  - [Workers for Platforms](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/pricing/)：每个脚本 $0.02/月，每个版本都要通过 API 上传。
  - Node 跑不可信代码：官方明确 [`node:vm` 不是安全机制](https://nodejs.org/docs/latest/api/vm.html)；`isolated-vm` 已进入维护模式。
- **HL 限流**：每个 IP 每分钟 1200 权重，`candleSnapshot` 每次 20 权重起（[rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)）。

## Decision

1. **新建独立 Worker `apps/strategy`**：用 Hono；DO 用原生 Durable Object，不用 Agents SDK；用 zod、vitest + Workers 测试池。和 Bot、server 分开发版。
2. **每个所有者一个 StrategyOwner DO（SQLite）**：存版本、运行配置、回测摘要、部署、模拟账本；用 alarm 在下一根 K 线收盘时唤醒求值。DO 的 schema 迁移只增不改，用快照测试守住。
3. **脚本放进 Dynamic Workers 运行**：断网，限制 CPU；同一个所有者当天所有活跃版本打包进同一个 Worker；在模块层替换 `Date`、`Math.random` 等全局对象，作为第二道防线。
4. **Cron 负责采集行情和检查止损**：
   - 行情只从 HL 采、只用 mainnet，存入 R2 行情归档：按币种 / 周期 / 月分块，只追加，带数据修订号。
   - 采集只抓 15m，再聚合出 1h / 4h / 1d，并和 HL 每日对账。
   - 归档由 production 采集，staging 只读共用。
   - 部署和回测一律读归档，从不直接请求 HL。
5. **控制成本**：
   - 行情只抓一次；
   - 止损价按币种集中比对，只唤醒被触发的部署；
   - 回测的大块结果存 R2；
   - 回测结果按「版本 + 运行配置 + 数据段 + 修订号 + 引擎版本」复用；
   - 配额（spec §4、§5）。
6. **引擎核心和运行环境解耦**：引擎核心在 `contexts/strategy`，是纯计算。沙箱换成 Workers for Platforms 或 Containers 时，只换外壳。
7. **扩展路径仍在 Cloudflare**：有活跃部署的币超过约 50 个，或需要更低延迟时，采集改成由 Container 常驻维持 WebSocket；大规模参数寻优这类重批量计算，也交给 Containers。（2026-11-12 修订：15m 采集在开放实盘前就改走 WebSocket，由采集 DO 自己持有连接，不用 Container，见文末。）
8. **监控**：strategy 用自己的 Analytics Engine 数据集，告警推同一个飞书群。HL 权重要和 Bot 合并判定：把 Bot 的红线判定挪到共享包（spec §9、§12）。（2026-11-04 修订：改为往 Bot 的 dataset 写同格式记录，见文末。）

## Considered Options

- **自建 VM / ECS 跑 Node 服务**：否。裸算力确实更便宜（1 万个部署约 90 CPU 小时/月）。但是：
  - Node 没有可靠的进程内沙箱，只能上容器或 gVisor；
  - 补丁、监控、扩容、值班全要自己做；
  - 多出第二个平台，违背「一个平台」的运维要求。
- **之前的 Cloudflare + ECS + LEAN 方案**：否。要维护 Python 和 .NET 两种运行时、两个平台，对 K 线收盘求值这种负载来说太重。
- **一开始就用 Workers for Platforms**：暂不。它已经 GA，规模大了以后每个活跃版本更便宜。但每个版本都要通过 API 上传，还要管脚本的生命周期。留作规模化以后的切换路径。
- **用 Containers 自建引擎池**：否。容器里仍然要自己做隔离，常驻成本也更高。

## Consequences

- **Dynamic Workers 还是 open beta**：靠第 6 条（换实现只换外壳）兜底；能否屏蔽 `Date` / `Math.random`、内存上限是多少，要先 spike。
- **成本主要花在沙箱的按版本计费上**。估算（spec §7）：1,000 个部署约 $85/月，1 万个约 $830/月（按所有者打包后约 $400），10 万个约 $8,700/月；到 10 万这个量级，换成 Workers for Platforms。
- **HL 限额和 Bot 共用 Cloudflare 的出口**，需要合并监控；采集按限额分摊着抓。
- **M1 没有实时 WebSocket**：模拟运行的止损检查有最多 1 分钟的延迟，成交价按触发价算，和回测的规则一致。

## 修订（2026-11-02，SIGLA-1877）：沙箱按 CPU 上限分两档

经大佬确认。第 3 条「同一个所有者当天所有活跃版本打包进同一个 Worker」细化为**每档一个**：

- **为什么分档**：Dynamic Worker 的 `limits.cpuMs` 在装载时定死，同一个 id 必须同代码同配置（`LOADER.get(id)`）。模拟部署逐根求值要守 spec §2「单次求值 ≤ 100 ms」，整段回测和启动预热（最多 5000 根）要 5 s，一个 Worker 给不出两个上限。
- **怎么分**：`backtest` 档（5 s）跑整段回测和启动预热，`evaluate` 档（100 ms）跑逐根推进。包 id = 档位 + 构建产物 + 当天版本 id 的哈希；每档内仍按所有者当天打包。
- **代价**：同一天既回测又跑部署的所有者按两个 Worker 计费，每人每天多 $0.002。成本估算里「按所有者打包」那部分（spec §7）最坏翻倍；请求费和 CPU 费不变。
- **否决**：
  - 合成一档 5 s：逐根求值失去 100 ms 上限，一个死循环脚本每根都要烧到被掐（新 isolate 首次超限约 2 s + 2 × `cpuMs`）。
  - 合成一档 100 ms：回测和预热会被掐。
- **待实测**：100 ms 档在线上的实际开销（每根收发一份最多 5000 根的快照）还没量过，staging 部署后实测。

## 修订（2026-11-02，SIGLA-1878）：盘中止损检查的落地

经大佬确认。细化第 4、5 条（规则全文见 spec §5「盘中止损细则」）：

- **在采集 DO 的 alarm 里做，不是 Cron**：Cron 最细一分钟一次，allMids 要每 6 秒采样；采集 DO 本来就独占 HL 权重预算，盘中检查和 15m 采集记同一本账、共用一个 alarm。止损价按币集中比对（所有者 DO 报触发区间），只唤醒碰到区间的所有者 DO。
- **staging 也请求 HL**：staging 的采集 DO 只为本环境部署的盘中检查拉 1m / allMids（预算 100 / 分钟），不写归档；行情归档仍只由 production 写。代价：staging 与 production 可能共用 Cloudflare 出口，合并判定仍归 SIGLA-1867（2026-11-04 改归 SIGLA-1886，跨环境不合并，见文末修订）。
- **allMids 阈值按预算算**：采集只有 IP 额度的一半（600），盘中检查最多 300，每个币每分钟 20 权重 → 超过 15 个币改 allMids（spec 原写约 50 个，按的是 IP 全额）。
- **按 1m 即时成交**：有盘中成交的那根，部署可能和同一段回测对不上（回测只有整根高低价，同一根止损止盈都碰到按先止损）；没有盘中成交时仍逐字节相同。

## 修订（2026-11-04，SIGLA-1868）：HL 红线合并改为写进 Bot 的 dataset

第 8 条「把 Bot 的红线判定挪到共享包」不做（SIGLA-1867 作废），改由 [ADR-0231](./0231-strategy-tools-adapt-to-existing-bot-tool-framework.md) §3 决定：

- strategy Worker 绑定 Bot **同环境**的 Analytics Engine dataset，每次请求 HL 写一条和 Bot `hlRequest` 同列位的 `hl_request` 记录（`indexes` 固定为 `strategy`）。Bot 的红线 cron 按 colo × 分钟求和，两边自动合并，Bot 代码不动。
- strategy 的其他指标仍写自己的 dataset，飞书告警仍推同一个群。
- 跨环境不合并：staging 和 production 写各自的 dataset，和 Bot 现状一致。落地在 SIGLA-1886。

## 修订（2026-11-12，SIGLA-2268）：15m 采集改由采集 DO 自持的 HL WebSocket，提到开放实盘之前

第 7 条「有活跃部署的币超过约 50 个，或需要更低延迟时，采集改成由 Container 常驻维持 WebSocket」改为：**开放实盘前**就把 15m 采集改走 WebSocket，连接由**采集 DO 自己持有**，不用 Container（2026-11-12 大佬裁决）。

**为什么提前**：HL 每个 IP 每分钟 1200 权重（[rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)），production 采集只用一半（600）。原来 15m 采集一轮约 240 / 分钟、盘中检查 300，留给实盘账户读取的只有约 60，约 30 个有实盘部署的所有者就会挤占采集（spec §11.5）。账户读取没法合并、也没法改走 WebSocket（用户订阅每 IP 最多 10 个用户），能省的只有行情采集本身。

**两种方案的月成本**（2026-11-12 按 Cloudflare 官方价目估，常驻 30 天 = 2,592,000 秒）：

| | 采集 DO 自持出站 WebSocket（采纳） | Cloudflare Container 常驻 |
|---|---|---|
| 计费项 | DO 时长：128 MB × 常驻 = 324,000 GB-s；超出账户每月 400,000 GB-s 免费额度（与其他 DO 共用）的部分 $12.50 / 百万 GB-s。收到的 WebSocket 消息若按 20:1 计请求，实测约 10 条 / 秒（179 个币）≈ 每月 2,500 万条 ≈ 125 万请求，$0.15 / 百万 | lite 实例（1/16 vCPU、256 MiB、2 GB）：内存 648,000 GiB-s，扣 25 GiB-h 免费后 × $0.0000025；磁盘 5,184,000 GB-s，扣 200 GB-h 后 × $0.00000007；CPU 按实用（扣 375 vCPU-min 后 × $0.00002）；外加配套的一个 DO |
| 月成本 | 最坏约 **$4**（全部时长计费 + 消息计请求） | 约 **$2**（内存 $1.4 + 磁盘 $0.3 + CPU 不到 $0.1）+ 配套 DO |
| 运维 | 同一份代码、同一次部署；REST 回退就在同一个 DO 里 | 多一套 Docker 镜像、运行时和部署流水线（CI 目前挂着），与 DO 之间还要再接一层 |

价目：[DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)、[Containers pricing](https://developers.cloudflare.com/containers/pricing/)。差价每月几美元，换掉一整套运行时不值得。

**落地**：

- 采集 DO（只有 production 的 `collector` 角色）经共享 realtime（`createHyperliquidRealtime`，[ADR-0008](./0008-shared-ws-transport-per-context-decode.md)：单条连接 + refcount fan-out，SDK keepAlive 15 秒 ping、5 秒收不到 pong 判断线，自动重连与重订）常驻一条到 mainnet `/ws` 的连接，按币订阅 15m `candle`，解码留在 strategy context。ADR-0008「不每个 context 各开连接」在 Worker 里同样遵守：strategy Worker 只有采集 DO 这一条（同 apps/server 的通知数据源）。有流时 alarm 至少每分钟一次（同步币表，也让 DO 常驻）。DO 主动建立的出站 WebSocket [不能休眠](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)，按常驻计费。
- 订阅确认早于这根开盘、之后一直连着，这根就从流里取（收盘过 5 秒），不打 REST、不占权重。没推送的根要等后面有了推送才按「前收平推、量 0.0」补，与 REST「下一笔成交时才生成」一致，尾部没成交的根游标停住，每日对账不会误报；停住超过 2 根改用 REST 核对一次，订阅静默坏掉也能补上（实测见 [FINDINGS](../spikes/strategy-ws-candles/FINDINGS.md)）。刚连上、断线重连、新币、推送解码不了的币照旧走 REST。
- 流稳定（连接在线早于上一根 15m 开盘）时，15m 采集的 REST 份额从 300 / 600 降到 150（资金费、对账、偶发回退）；让出来的给实盘账户读取。这一小时里断开超过一根 15m 推飞书告警（`stream_down`，断了又恢复的也报）。
- 订阅数：一条连接 179 个币（2026-11-12），每 IP 上限 1000。盘中检查的 1m 不在本次范围，仍按需走 REST。

**仍要实测**：Cloudflare 出口 IP 是共用的，HL 每 IP 10 条连接 / 1000 个订阅的限额可能被同出口的别人挤占；DO 作为客户端收到的消息怎么计费文档没写。两项都在 mainnet 试跑（SIGLA-2057）期间看告警和账单。再往上扩容仍是 spec §11.5 升级路径 ②（自建非验证节点，需 spike）。
