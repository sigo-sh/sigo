---
status: accepted
date: 2026-11-09
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0256. 云电脑安全边界：出网白名单为唯一硬闸、输出一律污染、venue 写端点出网层拦截

Date: 2026-11-09

## Status

Accepted（2026-11-09，SIGLA-2161 设计会话；大佬确认全部推荐项）。所属 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。承 ADR-0216 §5、ADR-0217 §6、ADR-0218、ADR-0220、ADR-0254、ADR-0255，不改它们。术语见 `contexts/bot/CONTEXT.md`「云电脑」「出网白名单」「云电脑封禁」「污染」。 规格见 [`docs/bot/computer.md`](../bot/computer.md)。

终端 / 文件的规则（§1–§7）随云电脑第一版生效；浏览器的规则（§8–§11）在持久浏览器上线时生效。

依据：SIGLA-2156（开源架构：控制面持密钥、执行面可抛；无人做系统性 taint）、SIGLA-2158 spike ⑧（`interceptOutboundHttps("*")` + Worker 白名单可行，非 HTTP 与裸 IP 已断，凭据在容器外注入；`docs/spikes/bot-computer-sandbox/FINDINGS.md` §5）、SIGLA-2174（storageState 含长期会话凭据、底座改容器 headful Chromium；`docs/spikes/bot-computer-browser/FINDINGS.md`）、SIGLA-2160（第一版只给聊天 Run、终端 / 文件）。

## 修订（2026-11-09，接管页同站子域）

[接管页同站子域内嵌实测](https://linear.app/forsigner/issue/SIGLA-2180)（`docs/spikes/bot-computer-takeover/FINDINGS.md`）：§11「独立 origin」落为 App 同站子域 `computer.sigla.pro`，cookie 维持 Strict；补写三端承载方式与 CSP。其余条目不变。

## Context

- 云电脑是一台所有者级、多 bot 共用、跨 Run 长期留存的 Linux（ADR-0254）。bot 在里面任意执行命令，命令内容由模型决定，模型输入可能含第三方文本。
- 出网经 Worker 拦截：Worker 能看到每个 HTTP(S) 请求的 host / path / method / body，并可放行、拒绝或注入 header；非 HTTP 出网与裸 IP 已在容器侧断开（spike ⑧）。
- HL REST 限流按 IP 计，聚合 1200 weight / 分钟（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>）。CF 容器出网 IP 由多个所有者共用，Sigla 自己的 Worker 也走 CF 出网。
- 下单走 HL `POST /exchange`，需 L1 签名（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>）；只读走 `POST /info`（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint>）。

## Decision

### 威胁模型

| # | 威胁 | 处置 |
|---|---|---|
| T1 | 提示注入：网页、包 README、上传文件、脚本输出里夹带指令 | §4 输出一律污染，写意图走人审 |
| T2 | 用户滥用算力：挖矿、攻击第三方、拿 Sigla 出网 IP 爬站 / 发垃圾请求 | §2 白名单 + §7 限流与封禁 |
| T3 | 供应链：恶意 npm / pip 包在容器里执行 | 容器内无密钥（§6），出网受 §2 约束，能偷的只有工作区数据、送不出去 |
| T4 | 跨所有者逃逸 | 信任 Cloudflare 容器的 VM 隔离，不自建防线 |
| T5 | 同一所有者跨 bot 读写 | 不防：bot 不是隔离单位（ADR-0254 §1）；污染经 §4 传递 |

资金动作只有一个入口（ADR-0216 §5）。所有规则都服务于：云电脑里发生的任何事，都改变不了资金、拿不到 Sigla 凭据、送不出所有者数据。

### 终端 / 文件（第一版）

1. **出网默认拒绝，出网白名单按 (host, path, method) 放行。** 白名单存 KV `BOT_CONFIG.computer`，平台维护，改动不发版；用户与模型都不能加条目。第一版三类：
   - 包仓库：npm registry、PyPI（含 `files.pythonhosted.org`）、GitHub raw / codeload、Debian apt 源，只放 GET / HEAD。
   - venue 只读：HL `POST /info`；Polymarket gamma / data / CLOB 的只读路径（GET）。
   - 公开行情：CoinGecko、DefiLlama、Binance / OKX / Bybit / Coinbase 的公开行情接口，只放 GET / HEAD。
   
   白名单外一律拒绝，返回 403 和一条说明「该域名不在云电脑白名单」的正文。除了明确登记的 (host, path, POST) 条目（如 HL `/info`），所有 POST / PUT / PATCH / DELETE 都拒——这样就关掉了上传通道。读任意网页不走云电脑，走 Worker 里的轻量 web 工具（SIGLA-2160）。
2. **Sigla 自家 API 与公共链 RPC 不在白名单。** 云电脑没有用户会话，访问 Sigla API 没有意义，开放只会多出一个攻击面。公共 EVM / Solana RPC 第一版不放（`eth_sendRawTransaction` 一类方法就是写操作）；以后要放，只能按 JSON-RPC 方法放行只读方法。
3. **venue 写端点在出网层硬拦**，即使沙箱里没有 key 也拦：HL `/exchange`、Polymarket 下单 / 撤单路径，以及以后登记的每个 venue 的写端点，都列入拒绝清单，并且优先于白名单。场景：用户把私钥文件上传进工作区，bot 写个脚本直接签名提交，就绕过了写管线和策略闸。工作区里不扫描私钥（扫不全），由出网层兜底。
4. **云电脑输出一律算 untrusted。** 每个 `computer__*` 的 tool 结果（stdout / stderr / 文件内容 / 目录列表）都用 ADR-0220 的 nonce 信封包住，给 Run 打 `readUntrusted`。不按「是否出过网」细分：工作区由多个 bot、多个 Run 共享并长期留存，Linux 里追踪不了文件来源。跨 bot、跨 Run 的传递也由这条覆盖。代价：在「闸内自动」档下，用过云电脑的 Run 下单要转人审（默认档本来就是每笔确认）。
5. **所有者数据可以进云电脑。** 持仓、成交、画像等可以写进工作区，用来做分析；防泄露全靠 §1–§3（数据没有能被攻击者读到的出口）。会话 token、委托 key、KEK、attestation key 永不进入（ADR-0217 §6）。
6. **无密钥不变量机器化：**
   - 容器的启动参数（env、挂载、`envVars`）只能由 `contexts/bot` 里的一个函数构建，键名限定在一份类型化白名单里；单测断言实际键 ⊆ 白名单，并且不出现任何 Worker secret binding 的名字。
   - 第一版出网层**零凭据注入**（白名单全是公开接口）。以后要注入凭据（用户 Vault、付费数据源），必须另写 ADR。
   - 文件进入容器只有两条路：`computer__*` 写入，和用户上传。
7. **滥用防护与 kill switch：**
   - 出网 Worker 按 (所有者, host) 做令牌桶。HL `/info` 给单个所有者的预算远低于 1200 weight / 分钟，避免一个所有者把共享 IP 打进 HL 限流，连累所有人。具体数值进 KV。
   - 单条命令的超时与实例规格沿用 ADR-0255 §4–§5；Run 结束即杀掉它起的进程（ADR-0254 §5）。
   - 挖矿：stratum 与一切非 HTTP 出网都被断开，提交不了 share，再加上命令时长上限，挖矿无利可图，不做专门检测。
   - 平台级 kill switch 复用云电脑熔断的 KV `computerCircuit`（ADR-0255 §8）：运营手动写入即全平台停起新机，≤ 60 s 生效，fail-closed。
   - **云电脑封禁**：按所有者停用云电脑，由运营经 admin 端点写进 `BotComputer` 存储；生效时销毁实例，`computer__*` 返回 `computer_unavailable`，聊天不受影响。SIGLA-1666 定的「不设按用户 kill」只针对聊天访问；算力滥用按人发生，所以这里要按人封。

### 浏览器（持久浏览器上线时生效）

8. **浏览器单独一份出网配置：** 开放网页的 GET 放行；下面三类域名整域拒绝（页面都打不开）：Sigla 自家；各 venue 写端点；**托管型金融站**（CEX、券商、银行、钱包类 web app）。理由：在这类站点上，登录后的会话本身就能下单、提币，等于绕开了「资金只有一个入口」。拒绝清单存 KV、平台维护，**做不到穷尽，只是尽力而为**。
9. **对外可见的副作用走写管线：** 发帖、发消息、提交表单、上传、购买，执行前由 bot 产出一条云电脑副作用意图，进 ADR-0218 管线人审（确认卡写明站点与动作）。**登录只由用户在接管中完成，bot 永不输入密码或验证码。** 第一条靠模型申报，属于软约束；硬约束只有 §3 与 §8。
10. **登录态（storageState）：** 由 `BotComputer` 加密后存 R2，每个所有者一把 DEK，DEK 用 Worker secret 里的 KEK 包裹；模型与 tool 输出都读不到它的原文。重置云电脑或硬删时一并删除；设置里可以按站点「忘记登录」。容器盘和 snapshot 里的 cookie 接受存在：第三方站点的会话不在 ADR-0217 §6 的禁入清单里，禁入清单只管 Sigla 和资金类凭据。
11. **接管令牌：** apps/bot 先校验用户会话，再签发一次性 ticket，绑定所有者与当前实例，60 s 内必须兑换；客户端通过 URL 参数把 ticket 换成接管页 origin 上的 HttpOnly、Secure、SameSite=Strict cookie。接管页放在 App 同站下的独立子域 `computer.sigla.pro`（testnet 也挂在 `sigla.pro` 下），不和 App 共用 origin、也不另起可注册域名——否则 Strict cookie 在内嵌时带不上（SIGLA-2180 实测）。三端都在查看器内承载：web 用 iframe；desktop 由主进程 `WebContentsView` 叠放在查看器区域（渲染层 `app://` 的 iframe 被判为跨站，不可用）；mobile 由原生 WebView 顶层加载。App web 的 CSP `frame-src` 加入接管 origin，接管页的 `frame-ancestors` 只放行 App origin；查看器前端是 Worker 静态资源，容器只承载 websocket。会话在交回时结束，或空闲 15 分钟后结束。三端都可以接管（接管不是资金动作，ADR-0197「动钱确认只在手机」不适用）。用户在接管中亲手输入的内容不算污染；交回后 bot 看到的页面照 §4 处理。

## Consequences

- 出网白名单直接决定了「跑分析」能拿到哪些数据：要新的数据源就得改 KV，这是一项运营负担；收益是 T2 / T3 / 数据泄露三个面同时收口。
- 用过云电脑的 Run 恒为污染 Run，Routine 开放云电脑后，自动下单基本不会走自动执行（ADR-0218 污染规则）。这是有意为之。
- 浏览器的 §8 金融站黑名单与 §9 的申报都不是硬保证；持久浏览器上线前，需要评估是否给浏览器的非 GET 请求加额外的人审钩子。
- 出网 Worker 成为每个出网请求的必经之路，它的延迟和可用性就是云电脑网络的延迟和可用性；读 KV 失败按 fail-closed 拒绝出网。

## Rejected

- **出网全开 / 黑名单（终端）**：数据泄露和滥用面无法收口；金融与供应链风险没有边界。
- **只靠沙箱里没有 key、不拦写端点**：用户自己上传的 key 会让 bot 绕过写管线。
- **细粒度污染（只在出过网或读过上传文件时才算）**：多 bot、多 Run 共享的工作区里，文件来源追踪不了，细粒度判定只会漏判。
- **禁止所有者数据进云电脑**：「分析我的持仓」这个核心用例就做不了；出网闸已经堵住了出口。
- **扫描工作区里的私钥 / 助记词**：扫不全，还会误报，不如出网层兜底。
- **单设云电脑 kill 键**：ADR-0255 的 `computerCircuit` 已经是全平台停机的开关，再加一个只会多出一处要同步的状态。
- **浏览器里 bot 代填密码**：凭据要进模型或沙箱，违背「凭据不进电脑也不进模型」（SIGLA-2155 业界共识）。
