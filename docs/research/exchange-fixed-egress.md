# 调研：交易所 connector 的固定、非美国出口 IP

> 日期：2026-11-14 · 票：[SIGLA-2374](https://linear.app/forsigner/issue/SIGLA-2374) · 关联：ADR-0288 / ADR-0289 / ADR-0291 §3.7
>
> 标注约定：每条事实附一手来源；「**未证实**」= 官方文档没写明、或只有第三方来源；「推断」= 本文的推论，不是来源原话。

## 0. 结论先行

**推荐**：在 **AWS 东京（ap-northeast-1）自建一台带 Elastic IP 的出口中继（egress relay）**，`BotOwner` DO 经 Cloudflare Tunnel（Workers VPC binding）或 HTTPS + 服务令牌把**已在 DO 内签好名**的请求交给它，它再用自己的 TLS 发到 `api.binance.com` / `api.bybit.com`。同一台机器同时开一个 HTTP CONNECT 端口，等 workerd 修好 `startTls` 的 SNI 缺陷（§2.3）后切到「CONNECT + startTls 端到端 TLS」，中继从此只见密文。理由见 §6。

**最关键的三条事实**：

1. Cloudflare 没有能给 Worker/DO 出站 `fetch()` 提供「固定 + 可选国家」IP 的自助产品。唯一沾边的组合（Workers VPC `cf1:network` → Gateway → 专用出口 IP）要 Zero Trust Enterprise 加购，而且文档没写 Worker 流量会走专用出口 IP（§1）。
2. `connect()` + HTTP CONNECT + `startTls()` 在本地 `wrangler dev` 能拿到 200、代理只见密文（本次 spike 实测）。但**线上边缘不发 SNI**（workerd issue #6903，open），且 workerd 已合入「生产环境传 `expectedServerHostname` 直接抛错」的 autogate（§2.3）。今天不能靠它上线。
3. 出口所在国两家都允许的候选里，**日本最干净**：Binance 禁止名单只有美国、加拿大、荷兰和制裁地区；Bybit 排除名单含**新加坡、香港**、加拿大、法国、澳大利亚、美国、中国大陆。Bybit 撮合在 AWS 东京，Binance 很可能也在东京（未证实）（§3）。

---

## 1. Cloudflare 自家方案

### 1.1 DO `locationHint` / jurisdiction

- jurisdiction（`eu` / `us` / `fedramp`）约束 DO **运行和持久化**的位置；locationHint（`wnam`、`apac`、`apac-ne` 等）是 best-effort 的放置偏好，只在第一次 `get()` 时生效。<https://developers.cloudflare.com/durable-objects/reference/data-location/>
- 该页没提出站 IP。TCP Sockets 文档写的是出站 TCP「sourced from a prefix that is not part of list of IP ranges」，没说固定，也没说可选。<https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/>
- 结论：两者**只能约束 colo**。出口 IP 仍是共享池、不固定。比如 `apac-ne` 能把 DO 放到东京附近，从而降低到交易所的延迟，但交易所看到的仍是 Cloudflare 共享 IP。所以按 IP 限速被连累的问题、Bybit 90 天过期的问题都不解决。

### 1.2 专用出口 IP 类产品

| 产品 | 可用性 | 能选位置 | Worker 出站能否走 | 来源 |
|---|---|---|---|---|
| Zero Trust Gateway **dedicated egress IPs** | 只作为 **Zero Trust Enterprise 的加购**，找客户经理开；至少 2 个 IP、分在两个城市；每 IP 对每个目标 IP:端口 40,000 并发 | 按**城市**选（egress policy），IP 绑定某个数据中心；BYOIP 地址不支持 geolocation；第三方 geo 库更新要 ≥6 周 | 页面**没提 Workers** | <https://developers.cloudflare.com/cloudflare-one/policies/gateway/egress-policies/dedicated-egress-ips/> |
| Gateway **egress policies** | 「Only available on Enterprise plans」；默认出口是共享 IP 段、从最近的数据中心出 | 同上 | 页面没提 Workers | <https://developers.cloudflare.com/cloudflare-one/traffic-policies/egress-policies/> |
| **Workers VPC** `cf1:network` binding | Beta，Free/Paid 都可用，beta 期免费；账户要至少有一条活跃的 Tunnel / Mesh / WAN on-ramp | — | 2026-06-05 changelog：该 binding 的 `fetch()` 发往公网时**经 Gateway 出口**，Gateway 的 DNS/HTTP/Network/egress 策略和日志都适用。是否会用上专用出口 IP：**未证实**（文档没写）。DO 能否用该 binding：**未证实** | <https://developers.cloudflare.com/changelog/post/2026-06-05-gateway-egress/>；<https://developers.cloudflare.com/workers-vpc/>；<https://developers.cloudflare.com/workers-vpc/configuration/vpc-networks/> |
| Smart Shield / Aegis **Dedicated CDN Egress IPs** | 「Enterprise customers can leverage dedicated egress IPs」 | 页面没说能选 | 文档写的是 `fetch()`「access services on **your origin**」时使用；发往任意第三方主机是否使用**未写明**；`connect()` **明确不用** | <https://developers.cloudflare.com/smart-shield/configuration/dedicated-egress-ips/>；<https://developers.cloudflare.com/smart-shield/configuration/dedicated-egress-ips/other-products/> |
| **BYOIP** | Enterprise-only | — | 可与 Gateway 专用出口 IP 合用；页面没提 Workers | <https://developers.cloudflare.com/byoip/> |
| **Containers** | — | — | 出站文档只讲 `enableInternet` 与拦截；**没写**出口 IP 是否固定 | <https://developers.cloudflare.com/containers/platform-details/outbound-traffic/> |

推断：理论上唯一可行的组合是「Workers VPC `cf1:network` → Gateway egress policy → 东京专用出口 IP」。但它需要 Zero Trust Enterprise 加购（价格要谈），还有两处**未证实**：Worker 流量是否真走专用 IP、DO 是否可用这个 binding。这不适合作为 v1 的闸。如果以后已经是 Enterprise 客户，值得找客户经理确认。

---

## 2. Workers 前置固定 IP 出口代理

### 2.1 托管静态 IP 代理

| 服务 | 地区 | 价格 | 协议 | 坑 | 来源 |
|---|---|---|---|---|---|
| QuotaGuard Static | 12 个 AWS 区域，含 **Tokyo、Singapore**、Frankfurt、London、Ireland、Sydney、Mumbai、São Paulo；注册时选 | $19/月（2 万请求）、$49（10 万）、$89（25 万）、$219（100 万，**dedicated pair**） | HTTP / HTTPS / SOCKS5 | **$219 以下的档位是「shared pair」**，即和其他 QuotaGuard 客户共用 IP，Binance 按 IP 限速时会被连累，和 Workers 共享出口是同一类问题 | <https://www.quotaguard.com/pricing/> |
| Fixie / Fixie Socks | 官网定价页**没列地区**；Heroku 上架页说跟 Heroku 的 US / EU 区域同机房。东京：**未证实** | HTTP 版 $5–$1,999/月；SOCKS 版 $9–$1,999/月 | HTTP(S)；SOCKS（Heroku 文档写的是 SOCKS v5） | 竞品 QuotaGuard 称 Fixie 各档都是共享 IP（未证实） | <https://usefixie.com/pricing>；<https://elements.heroku.com/addons/fixie-socks> |

按请求数计费的问题：每次读一般要调 3–5 个端点。按 1,000 个只读用户、每人每天 20 次快照估算，一个月约 200 万请求，QuotaGuard 要上 Enterprise 档（$219，还超出 100 万的额度），比自建贵一个数量级。

### 2.2 自建

| 载体 | 成本量级 | 说明 | 来源 |
|---|---|---|---|
| **AWS EC2 + Elastic IP，东京** | 公网 IPv4（含 EIP）$0.005/小时，约 **$3.6/月/IP**；t4g.nano/micro 级实例每月几美元；另加出流量费 | 与 Bybit（AWS 东京 apne1-az2/az4）同区域，延迟最低。运维：AMI 补丁、健康检查、两台做主备 | <https://aws.amazon.com/vpc/pricing/> |
| Fly.io app-scoped static egress IP | $3.60/月/区域（2026-01-01 起计费），每个 IP 最多 64 台 Machine | 有东京 nrt 区域；托管程度更高 | <https://fly.io/docs/networking/egress-ips/>；<https://community.fly.io/t/billing-for-app-scoped-egress-ips-starts-jan-1-2026/26686> |
| Hetzner / GCP 等 | 未逐一核价 | 可行，不展开 | — |

运维量（推断）：一个几百行的中继服务（或 Envoy / tinyproxy 一类现成代理）、两台主备、监控 418/429/403、补丁。每月成本 < $30，人力主要花在上线那一次和告警。

### 2.3 凭据经过代理时能否保持「明文只在 ConnectorHttp 那次调用里」

**机制**：Workers 的 `fetch()` 不支持 HTTP proxy。可行路径是 `connect(proxy, { secureTransport: "starttls" })` → 写 `CONNECT host:443` → 读到 `200` → `startTls({ expectedServerHostname: host })` → 在 TLS 流上自己写一个最小的 HTTP/1.1 client。

文档事实：

- `startTls()` 只能在 `secureTransport: "starttls"` 的 socket 上调用，且只能调一次。文档页**没提** `expectedServerHostname`/SNI。不能连 Cloudflare IP、localhost 和私网。在 DO 里，打开的 socket 按时长计费，每条连接最多算 15 分钟。<https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/>
- 「每次调用最多 6 条连接同时在等响应头」，`connect()` 建连阶段也算在内。<https://developers.cloudflare.com/workers/platform/limits/>

**线上阻断（关键）**：

- workerd issue **#6903**（2026-07-28 提出，至今 open）：`startTls({ expectedServerHostname })` 在生产边缘**不发 `server_name` 扩展**，要求 SNI 的目标握手失败。评论里有人复现了「HTTP CONNECT 代理 + startTls」：线上 0/N 成功，`wrangler dev` N/N 成功。<https://github.com/cloudflare/workerd/issues/6903>
- workerd 源码：`startTls` 遇到 `expectedServerHostname` 时，autogate `STARTTLS_REJECT_EXPECTED_SERVER_HOSTNAME` 打开就**抛 TypeError**（「not currently supported」），关闭则只打一条日志。对应提交 `abaf47f02a`「Throw error when expectedServerHostname is passed to startTls in prod」（2026-06-01）。<https://github.com/cloudflare/workerd/blob/main/src/workerd/api/sockets.c%2B%2B>；<https://github.com/cloudflare/workerd/blob/main/src/workerd/util/autogate.h>
- 如果不传这个选项，TLS 校验的主机名就是 `connect()` 的主机名，也就是代理地址，与交易所证书不符，必定失败。所以今天线上**没有**原生的「CONNECT + 端到端 TLS」。
- 绕法：在用户态做 TLS。#6903 评论里有人称用 Rustls 的 WASM 构建线上可行（第三方说法，**未证实**）。纯 TS 的 subtls 自述「Not currently intended for production use」，且只支持 TLS 1.3、P-256、AES-128-GCM。<https://github.com/jawj/subtls>

**签名方案下实际暴露什么**（推断）：Binance Ed25519 私钥和 Bybit HMAC secret 都只在 DO 内用于签名，**不会离开 DO**。如果中继终结 TLS（§0 推荐的形态），中继能看到 API key 标识、单次签名（带 timestamp / recvWindow，过期即失效）和响应数据（余额、持仓）。它看不到能长期使用的 secret。这比 ADR-0289「明文只在那一次调用里」的原意宽了一层：API key 标识和响应数据会经过 Sigla 自有的基础设施。要么在 ADR-0289 / ADR-0291 里补一条修订，要么等 #6903 修好后切到端到端 TLS（中继同时提供 CONNECT 端口，切换只改 DO 侧）。

---

## 3. 交易所侧事实

### 3.1 IP 白名单与 key 过期

| | Binance | Bybit |
|---|---|---|
| 绑 IP 的方式 | 官方 API 文档和 FAQ 都没写上限与 CIDR。第三方称最多 30 个、只收单个 IP、不收 CIDR（**未证实**，<https://www.quotaguard.com/blog/binance-api-ip-whitelist-cloud-static-ip>） | `ips` 参数逗号分隔，例 `"192.168.0.1,192.168.0.2"`；上限**未写明** <https://bybit-exchange.github.io/docs/v5/user/create-subuid-apikey> |
| 不绑 IP 的后果 | 「Unrestricted-IP-Access HMAC API Key(s) won't have any permission other than reading」<https://developers.binance.com/docs/binance-spot-api-docs/faqs/api_key_types>（转引自 connector-candidates 调研）。只读 key 不绑 IP 是否过期：**未证实**（第三方称 90 天或 30 天不活跃即删） | 「No ip bound api key will be invalid after 90 days」；改密码后 7 天失效 <https://bybit-exchange.github.io/docs/v5/user/create-subuid-apikey> |
| 绑 IP 后是否永不过期 | 未写明 | `deadlineDay` / `expiredAt`「Only for those api key with no IP bound or the password has been changed」<https://bybit-exchange.github.io/docs/v5/user/apikey-info>。推断：绑 IP 且不改密码就不过期 |
| key 类型 | 推荐 Ed25519 <https://developers.binance.com/docs/binance-spot-api-docs/faqs/api_key_types> | 系统 key 用 HMAC，自建 key 用 RSA |

### 3.2 限速

- **Binance**：「The limits on the API are based on the IPs, not the API keys」。超限返回 429；继续请求会被自动封 IP（418），时长「from 2 minutes to 3 days」递增；两种响应都带 `Retry-After`。<https://developers.binance.com/docs/binance-spot-api-docs/rest-api/limits>；合约同样按 IP <https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info>
  - 本次实测 `exchangeInfo`：现货 `REQUEST_WEIGHT` **6000/分钟**；U 本位合约 **2400/分钟**。现货和合约是两个独立的池。
  - 权重：现货 `GET /api/v3/account` 20、`myTrades` 20、不带 symbol 的 `openOrders` 80（转引自 connector-candidates 调研，<https://developers.binance.com/docs/binance-spot-api-docs/rest-api/account-endpoints>）；合约 `GET /fapi/v3/account` 5 <https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api/Account-Information-V3>、`userTrades` 5（必须带 symbol）<https://developers.binance.com/docs/derivatives/usds-margined-futures/trade/rest-api/Account-Trade-List>；合约不带 symbol 的 `openOrders`、`positionRisk` 的权重本次没核到。
- **Bybit**：每 IP 每 5 秒 600 次，超限返回 403，至少封 10 分钟；`wallet-balance`、`position/list`、`order/realtime`、`execution/list` 每 UID 每秒 50 次。<https://bybit-exchange.github.io/docs/v5/rate-limit>

### 3.3 受限地区与服务器位置

- **Binance 禁止名单**（Updated: 5 January 2026）：(i) United States；(ii) Canada、Netherlands；(iii) Cuba、North Korea、Iran、Crimea、Donetsk / Luhansk「People's Republic」。<https://www.binance.com/en/about-legal/list-of-prohibited-countries>（客户端渲染，经浏览器读取）
- **Bybit 排除名单**（Bybit Platform T&C 第 11.3 条，Effective 16 October 2026）：「Australia, United States, the Chinese Mainland, Hong Kong, Singapore, Canada, France, North Korea, Cuba, Iran, Uzbekistan, Crimea…, Donetsk, Luhansk, Kherson and Zaporizhzhia…, Sudan, Syria」。<https://www.bybit.com/en/legal/terms-of-service/Bybit-BTL-Platform-Terms-and-Conditions>
  - API 层面：「IP addresses located in the US or Mainland China are restricted and will return a 403」<https://bybit-exchange.github.io/docs/v5/guide>
- **对照表**（✔ = 不在名单上）：

| 出口所在地 | Binance | Bybit | 可用 |
|---|---|---|---|
| 日本 | ✔ | ✔ | **是** |
| 新加坡 | ✔ | ✘ | 否 |
| 香港 | ✔ | ✘ | 否 |
| 英国 | ✔ | ✔ | 是 |
| 德国 / 爱尔兰 | ✔ | ✔ | 是 |
| 法国 | ✔ | ✘ | 否 |
| 荷兰 | ✘ | ✔ | 否 |
| 加拿大 / 美国 | ✘ | ✘ | 否 |

  注意：两份名单写的是**用户**所在地或居住地，不是 API 出口 IP 所在地。服务器 IP 落在名单内的国家会不会被 API 拦截，只有 Bybit 对美国 / 中国大陆有明文（403）。出口选在两份名单都不包含的国家，是最保守的做法。
- **服务器位置**：Bybit「AWS Tokyo, Availability Zone ID apne1-az2 & az4」<https://bybit-exchange.github.io/docs/faq>；rate-limit 页写「migrated its trading and matching engine service to AWS Tokyo (apne1-az4) on 12 Nov. 2026」<https://bybit-exchange.github.io/docs/v5/rate-limit>。Binance 官方**没写**；第三方测得东京延迟最低（<https://docs.ccxt.com/blog/how-far-is-your-exchange>），**未证实**是 AWS ap-northeast-1。

---

## 4. 竞品怎么做

| 产品 | 做法 | IP 所在地 | 来源 |
|---|---|---|---|
| Hummingbot / freqtrade / OctoBot | 用户自托管，出口就是用户自己的机器，没有统一的白名单 IP | — | （自托管，属性如此） |
| CCXT | `httpProxy` / `httpsProxy`（经代理隧道到交易所）、`socksProxy`（socks5/5h）、`proxyUrl`（URL 前缀式转发，只支持 REST）、`ws(s)Proxy` | — | <https://github.com/ccxt/ccxt/wiki/Manual#proxy> |
| **Kubera**（只读资产聚合） | 公布一组固定 IP。通用的 3 个在美国 Ashburn（us-east-1）；**Binance (Non US) / KuCoin / Bybit 专用 2 个在新加坡（ap-southeast-1）**，即按交易所分出非美国出口 | 美国 + 新加坡（ipinfo 反查） | <https://help.kubera.com/article/118-ip-address-to-whitelist> |
| Gainium | 所有用户共用同一组 IP（2026-06-04 换过一批，要求用户手动更新白名单） | 法国（Contabo）/ 保加利亚（ipinfo 反查） | <https://community.gainium.io/t/new-gainium-server-ips-update-your-exchange-api-whitelist/4843> |
| Altrady | 「its own set of IP addresses」；Bybit 在所有用户间共用 IP 池 | 未查到 | <https://help.altrady.com/en/article/how-to-add-an-ip-whitelist-to-your-api-keys-1jbbzbw>；<https://support.altrady.com/en/article/replace-bybit-ip-whitelist-spot-and-futures-11m3hdl/> |
| Cryptohopper | 在用户后台和 API（`/exchange/{exchange}/ipwhitelist`）里给出一组 IP | 未公开 | <https://docs.cryptohopper.com/docs/how-to-connect/bybit>；<https://www.cryptohopper.com/api-documentation/api-reference/exchanges/get-exchange-exchange-ipwhitelist> |
| Bitsgap | Binance 等**强制**绑 IP，不绑 IP 的 key 不收；IP 在 UI 里复制；Binance 也走 Fast Replace | 未公开 | <https://bitsgap.com/helpdesk/article/9948309520924-Updating-API-Key-Permissions-with-Trusted-IP-Addresses> |
| 3Commas | 文档说可以授权「official 3Commas IP addresses」；Bybit 走「Connect to third-party app」 | 未公开 | <https://www.3commas.io/security> |
| Koinly | 论坛工作人员称**不支持** IP 白名单，用户每 30–90 天重建 key；静态 IP 是一个开放的功能请求 | — | <https://discuss.koinly.io/t/binding-ips-for-exchange-apis/567>；<https://feedback.koinly.io/feature-requests/p/static-ip> |
| CoinTracker | 用户反馈板上有「Binance API Key Whitelisting」请求（推断：没有固定 IP） | — | <https://feedback.cointracker.com/features/p/binance-api-key-whitelisting> |

共性：做交易的 SaaS 都给出**一组全体用户共用的固定 IP**，没有看到每个用户一个 IP 的做法。读 key 的税务 / 记账工具多半不提供固定 IP，用户只能忍受 key 过期。Kubera 按交易所拆出非美国出口，这和 Sigla 的需求最接近。

---

## 5. 方案对比

容量估算（推断）：一次「快照」= 现货 account 20 + 现货 openOrders（不带 symbol）80 = **100 现货权重**，加上合约 account 5、positionRisk 和 openOrders 若干（合约池 2400/分钟另算）。单 IP 现货 6000/分钟，只用一半预算（3000）就是**每分钟约 30 次快照**。如果按需调用（对话 / Routine 触发，不轮询），每个活跃用户高峰期每分钟不到 1 次快照，单 IP 能撑**几十个同时活跃**的用户，日活大约在**几百级**。成交历史（`myTrades` 每个 symbol 20）是大头，必须在 DO 里缓存并增量拉取。不够时每加一个 IP 线性扩容，但用户白名单要同步多填一个 IP（Binance 上限约 30，未证实），所以一开始就**公布 2–3 个 IP**，后续扩容不用让用户重填。Bybit 每 IP 7200 次/分钟、每 UID 50 次/秒，不是瓶颈。

| 方案 | IP 固定 | 保证非美国 | 延迟（推断） | 月成本 | Bybit 绑 IP | Binance 限速隔离 | 凭据暴露 |
|---|---|---|---|---|---|---|---|
| DO locationHint / jurisdiction | ✘ | ✘ | 最低 | 0 | ✘ | ✘ | 最小 |
| CF Gateway 专用出口 + Workers VPC | ✔ | ✔（选城市） | 低 | Enterprise 加购（谈价） | ✔ | ✔ | 中（Gateway 是否解 TLS 取决于策略）。**Worker 流量是否走专用 IP 未证实** |
| QuotaGuard Static 东京 | ✔ | ✔ | 加一跳 | $19–$219；shared pair 档位与他人共用 IP | ✔ | 只有 $219 档隔离 | CONNECT 隧道今天走不通（§2.3），只能让它终结 TLS 或用用户态 TLS |
| **自建东京中继（推荐）** | ✔ | ✔ | DO → 东京再到交易所同区。DO 在欧美时加约 100–250ms RTT；可用 `apac-ne` hint 把 BotOwner 放近（但 hint 对整个 DO 生效，会影响其他 connector） | **约 $10–$30**（2 台 + 2 个 EIP + 流量） | ✔ | ✔（只有 Sigla 的流量） | 中继见 API key 标识、单次签名和响应；secret 不出 DO。#6903 修好后切 CONNECT，只见密文 |
| 自建 + 用户态 TLS（Rustls WASM） | ✔ | ✔ | 加 WASM 开销 | 同上 | ✔ | ✔ | 最小（中继只见密文） |

---

## 6. 推荐方案

**自建东京出口中继**：AWS ap-northeast-1，2 台主备，每台一个 Elastic IP，对用户公布 2–3 个 IP。

1. DO 内 `ConnectorHttp` 照旧签名（Binance Ed25519 / Bybit HMAC），secret 不离开 DO。把（method、path、query、headers）交给中继，中继用自己的 TLS 发给交易所，原样返回结果。
2. DO → 中继走 Cloudflare Tunnel（cloudflared 跑在中继上，不开公网入口）+ Workers VPC binding。如果 DO 不能用 VPC binding（未证实），退回到公网 HTTPS + Cloudflare Access 服务令牌 / mTLS。
3. 中继只做白名单转发：只允许 `api.binance.com`、`fapi.binance.com`、`api.bybit.com` 的 GET 只读路径，拒绝其他所有路径，不落日志里的 header 和响应体，按 IP 维护 Binance 的权重计数并在 429 时回退（`Retry-After`），从根上避免 418。
4. 同机开 CONNECT 端口。#6903 修好后（线上 `startTls({expectedServerHostname})` 能带 SNI），DO 侧切换到端到端 TLS，中继只见密文。中继形态不变，只改 DO 侧。
5. 文档影响：ADR-0291 §3.7 发布闸由本方案满足；ADR-0289 补一条「交易所 connector 经 Sigla 自有中继出网：secret 不出 DO，API key 标识和响应经过中继」，或者把「切到端到端 TLS」作为它的到期条件。

理由：唯一一个同时满足**固定、非美国、与其他租户隔离、成本低、今天能上线**的方案。东京同时满足 Binance 和 Bybit 的名单，且和 Bybit 撮合同区，Binance 也很可能在同区。竞品（Kubera、Gainium、Cryptohopper）也都是自有固定 IP 组。

**被否决的方案**：

- DO locationHint / jurisdiction：只管 DO 放在哪，出口 IP 仍共享、不固定。
- Cloudflare Gateway 专用出口 + Workers VPC：要 Enterprise 加购，且 Worker / DO 流量是否走专用 IP 文档没写。可以作为以后的替代，不能当 v1 的闸。
- QuotaGuard / Fixie 托管代理：便宜的档位是共享 IP，Binance 限速隔离不了；按请求计费，规模上去比自建贵；Fixie 不确定有没有东京。
- 原生 CONNECT + startTls 端到端：线上不发 SNI（#6903），且官方正要在生产环境禁用这个选项。
- 用户态 TLS（Rustls WASM / subtls）：subtls 自称不适合生产；Rustls-WASM 只有第三方说法，等于在 DO 里自维护一套 TLS 栈，风险大于收益。作为 #6903 长期不修时的备选。
- 新加坡 / 香港 / 法国出口：在 Bybit 排除名单里。荷兰出口：在 Binance 禁止名单里。

---

## 7. Spike：CONNECT + startTls（本地）

代码：`/private/tmp/claude-501/-Users-ziyi-repos-siglalab-sigla/b6aae861-6ce1-420e-80a4-75de7729d6d1/scratchpad/spike-starttls/`（`proxy.mjs` 是约 40 行的 Node CONNECT 代理，`src/index.ts` 是最小 Worker），wrangler 4.148.0 `wrangler dev`。只打公开端点，没部署。本机出口：Cloudflare WARP 新加坡。

| 用例 | 结果 |
|---|---|
| `api.binance.com/api/v3/time` 经 CONNECT + `startTls({expectedServerHostname})` | `HTTP/1.1 200 OK`，`{"serverTime":…}` |
| `api.bybit.com/v5/market/time` 同上 | `HTTP/1.1 200 OK`，`retCode:0` |
| 代理侧看到的内容 | 除 `CONNECT` 请求行以外全是 TLS 记录（首字节 `16 03 01` / `17 03 03`），`HTTP/1.1` 和路径都没出现。ClientHello 里**能看到 SNI** 主机名（正常，SNI 本来就是明文） |
| 负例：`expectedServerHostname: "example.com"` | 握手失败（`Network connection lost`），说明证书校验生效 |
| 运行时日志 | `NOSENTRY startTls called with unsupported expectedServerHostname option`，与 §2.3 的源码一致 |

**结论**：机制本身正确（本地 workerd 传 SNI、校验证书，代理只见密文）。但本地通过**不代表线上通过**：#6903 证明线上不发 SNI，且 autogate 会让这个选项直接抛错。线上验证要部署或 `wrangler dev --remote`，再加一个公网代理，本次按约束没做。

---

## 8. 未证实 / 需上线前实测

1. 东京 EIP 出口访问 `api.binance.com`、`fapi.binance.com`、`api.bybit.com` 是否都是 200（日本不在两份名单里，但两份名单都按用户居住地写，不针对 IP）。
2. Binance 白名单的 IP 上限（第三方说 30）和 CIDR 支持；只读 key 不绑 IP 是否过期。
3. Bybit 绑 IP 后 `deadlineDay` 是否真的消失（用一个测试 key 调 `/v5/user/query-api` 看）；IP 上限。
4. Binance 服务器是否在 AWS ap-northeast-1（从东京实测 RTT）。
5. DO 能否使用 Workers VPC `cf1:network` / service binding（决定 DO → 中继走 Tunnel 还是公网 HTTPS）。
6. Workers VPC → Gateway → 专用出口 IP 是否成立（只在考虑 Enterprise 路线时才需要问客户经理）。
7. workerd #6903 的修复进度，以及 `STARTTLS_REJECT_EXPECTED_SERVER_HOSTNAME` autogate 是否已在生产打开（决定何时能切端到端 TLS）。
8. Binance 合约不带 symbol 的 `openOrders`、`positionRisk` 的权重；真实用户的快照频率（用来校准 §5 的容量估算）。
9. Binance / Bybit API 条款对「第三方 SaaS 代持只读 key + 固定中继」有无额外要求（connector-candidates 调研里 API Terms 正文还没读到）。
