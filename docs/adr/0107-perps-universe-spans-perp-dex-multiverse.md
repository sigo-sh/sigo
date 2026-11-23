---
status: accepted
date: 2026-08-29
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0152-all-dexs-asset-ctxs-via-ws-batch-subscription
codified_in: []
---

# ADR-0107: perps universe 扩到全 perp-dex multiverse

## 状态

Accepted（2026-08-29）；随 SIGLA-419（交易对选择器对齐 HL CoinSelector）落地，实施票 SIGLA-420。

> **2026-09-24 · Superseded in part by [ADR-0142](./0142-market-selector-package-and-asset-class-facets.md)**：「分类表」与「有界 ctx 集合」两节被取代。实测 HL `perpCategories` 已覆盖 mainnet 99% 的 live HIP-3 资产，官方前端的 TradFi 也已改为 API 驱动，手抄名单已大面积过期（SIGLA-837）。TradFi 改为按 annotation 归一化投影，ctx 取数集合改为数据驱动的「可发现 Perp Dex」。仍照抄官方的只剩 Crypto 子类名单。

> **2026-09-28 · Superseded in part by [ADR-0152](./0152-all-dexs-asset-ctxs-via-ws-batch-subscription.md)**：「批量 ctx 端点不存在」只对 HTTP 成立。WS `allDexsAssetCtxs` 一个订阅就能覆盖全部 dex 的 ctx（SIGLA-894 spike），ctx 取数从逐 dex 的 React Query 轮询改为该订阅。

## 背景

`contexts/perps` 的 universe 至今等价于 HL 主 DEX：`PerpsInfoRepository.getPerpMarkets()` 只调 `client.meta()`。
HIP-3 builder-deployed DEX（`xyz:NVDA`、`km:GOLD`、`vntl:SPACEX` 等）从未进过读模型，只有
`getPerpDexCollateralTokens()` 为抵押 token 映射调过一次 `allPerpMetas`。

官方 CoinSelector 的十个 tab 里，`tradfi` / `hip-3` / `preLaunch` 三个完全建立在 multiverse 之上：
反编译 `CoinSelector.provider` 可见其行模型直接遍历 `multiverse`，每行带 `perpDex`；
pre-launch 判据是 `coin !== "CASHCAT" && perpDex 为空 && universe[i].marginMode === "strictIsolated"`，
`marginMode` 只出现在逐 dex 的 universe item 上。因此不扩 universe 就做不出这三个 tab。

## 决策

`@sigla/perps` 的 universe 边界从「主 DEX」改为「全 perp-dex multiverse」。

- 取数分两级，**不对称**：universe 走一次 `allPerpMetas()`（单次调用即拿全部 DEX 的 universe，
  实测 testnet 257 个 DEX / 916 个资产）；asset ctx 走逐 dex 的 `metaAndAssetCtxs({ dex })`
  （实测该 endpoint 接受 `dex` 参数并返回 `marginMode` / `onlyIsolated` / `maxLeverage`），
  **且只对有界 DEX 集合发起**——见下「有界 ctx 集合」。
- 读模型：`PerpMarket` 新增 `perpDex: string | null`、`marginMode`、`isDelisted`；
  `coin` 保持 HL 线上真名（含 `xyz:` 前缀），不做剥离——前缀是 HL 的一等标识，
  下单、订阅、favorites key 全部沿用它。
- 派生：pre-launch 是 domain 谓词（镜像官方 `pre()`），不在壳里裸算。
- 主 DEX 仍是默认视图：既有消费点（下单、盘口、持仓）在未显式指定 dex 时行为不变。

## 取舍

被否决的选项是「壳层自己直连 `/info` 拿 HIP-3 市场」：能少动内核，但会让第二份 perp 读模型
长在 `apps/web` 里，与 ADR-0010「业务/内核不放壳里」和三层 React-free 铁律正面冲突，
且 mobile 壳要用时得再抄一遍。

代价是订阅面变宽：每个 DEX 一份 ctx。缓解按 ADR-0008 既有口径——WS 连接仍只有一条，
ctx 拉取走 React Query（`perpDexs` / `allPerpMetas` 官方 TTL 60s，我方对齐），
选择器关闭后不常驻订阅非活跃 dex。

## 分类表：抄官方硬编码，不自造判据

crypto 六分类（ai/defi/gaming/layer1/layer2/meme）与 tradfi 五分类
（stocks/indices/commodities/fx/preipo）在 HL 前端是硬编码名单，HL 没有对应 API。
我方照抄原文名单并标注抄取日期；`POST /info {"type":"perpCategories"}` 只按官方规则做增量扩充
（值精确等于已知分类 key、且该 coin 不在硬编码名单里才追加——该 endpoint 返回的是 builder 自填脏文本，
实测含 `"Equities"` / `"BIG MEONG"` 这类值）。

理由：自造判据会让我方与官方**列出不同的币**，比缺一个分类更糟，且无法对拍。
名单会随官方更新漂移，这是明知的代价。

## 有界 ctx 集合：HIP-3 / tradfi 的 DEX 名单也照抄

立项时曾打算不抄官方那份 `xyz/hyna/para/mkts/io`，改为从 `perpDexs()` 派生并按 24h 成交额降序，
理由是「官方名单按网络手工维护，跨网必错」。**该方案已被实测否决**：

- testnet `perpDexs()` 返回 **257 个 DEX**；按成交额排序需要每个 DEX 一次 ctx 请求。
- 批量 ctx 端点不存在——`{"type":"allPerpMetasAndAssetCtxs"}` 实测返回 `Failed to deserialize the JSON body`。
- 257 次请求会直接冲垮 HL 的 1200/min IP 预算，本仓已有前科（SIGLA-364：交易页 REST 轮询打穿预算导致全站 429）。

官方硬编码名单的真正作用是**框住 ctx 取数集合**，不是偷懒。因此我方同样抄名单，
ctx 只对「主 DEX + 名单内实际存在的 DEX」发起，约 9 次请求。

名单对缺席 DEX 必须静默跳过：实测 testnet 上 `para` / `mkts` / `io` 三个 HIP-3 子 tab 的 DEX 不存在，
tradfi 名单里的 `cash` / `km` / `vntl` 同样不存在——官方在 testnet 上就是这个表现，parity 成立。

## 权威来源

- https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals
- https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hip-3-builder-deployed-perpetuals
- 官方前端 bundle 实测（2026-08-29，testnet + mainnet）：`CoinSelector.provider-Cv08IMSO.js`、`series-ZdMlHHAC.js`（testnet）、`series-7xZtsa7N.js`（mainnet）

## Addendum（2026-08-30，SIGLA-438）：两个投影一次取数 + 两套完整性策略

本 ADR 落地后，`perpDexs` + `allPerpMetas` 这份载荷（testnet 实测 257 个 DEX / 916 个资产）
被**取了两遍**：`getPerpMarkets()` 与 `getPerpDexCollateralTokens()` 各走一条 React Query key，
启动时完整下载两份，markets 那份此后每 60s 再下一遍。`collateralToken` 本就挂在每份 meta 上，
两个投影完全可以从同一次取数派生。

**决策**：合成单个 `PerpsInfoRepository.getPerpDexMultiverse()`，返回内核内部读模型
`PerpDexMultiverse`（`markets` / `collateralTokens` / `dexRosterComplete`），
单一 React Query key `["perps","multiverse", info]`、staleTime 60s。旧两个方法删除、不留 wrapper。
`PerpDexMultiverse` **不进 `.` 门**——两个消费 hook 的对外形状不变，Published Language 不动。

**两套完整性策略**（合并的前提，不是可选项）：

- **markets 投影 fail-soft**：`perpDexs` 失败仍发布主 DEX 市场。行为不变——429 在 web 壳不重试，
  硬依赖会让交易页/图表/持仓/收藏条全空（SIGLA-364 前科）。
- **collateral 投影 fail-closed**：`dexRosterComplete` 为 false 时 `usePerpsAccountRisk`
  不发布数据（`data === undefined` 且 `isError === true`）。

裸合并会制造正确性 bug：`usePerpsAccountRisk` 的 `hasAllKnownDexes` 是拿 collateral map 的 keys
比对「已收到风险快照的 dex」，共享 fail-soft 后 map 会缩成只剩主 DEX，`every(...)` 在主 DEX 帧
一到就判 true ⇒ 把残缺聚合当完整发布，portfolio 少算全部 HIP-3 DEX。同一个洞的第二个入口是
**同序断裂**（`index > 0` 的 meta 非 null 但解析不出 dex 名）。因此 `dexRosterComplete` =
「`perpDexs` 调用成功」与「同序未断裂」两条与关系，`hasAllKnownDexes` 在既有 `every(...)`
之外再与上它。

**为什么映射到 `isError` 而不是 `isLoading`**：合并前 `getPerpDexCollateralTokens` 不 catch，
`perpDexs` 挂了就整条 query error；映射到 `isError` 让下游可观测行为逐字不变。映射成 loading
会因 429 不重试而变成永久转圈。

**为什么 staleTime 取 60s 而不是 collateral 原来的 `Infinity`**：`Infinity` 会把市场列表冻住，
新上市市场永不出现；collateral 跟着多刷只是复用同一份本来就要刷的载荷，零额外请求。

`dexRosterComplete` 本轮只落到读模型与风险闸，**不接 UI**——限流时选择器静默少列 HIP-3 DEX 是
既有行为，要不要提示用户是独立可发的能力。
