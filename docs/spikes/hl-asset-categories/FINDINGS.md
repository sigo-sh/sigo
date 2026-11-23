# HL 资产类别元数据能否驱动分类（SIGLA-837）

> 实测日期 2026-09-24，mainnet + testnet。父 map：SIGLA-836。

## 结论

1. **TradFi 五个二级类（Stocks / Indices / Commodities / FX / Pre-IPO）可以由 API 驱动，官方前端已经这么做了。** 当前 `app.hyperliquid.xyz` bundle 里 TradFi 已**没有任何硬编码名单**，判据是 `perpCategories` 的值 `toLowerCase()` 后 ∈ `["stocks","indices","commodities","fx","preipo"]`，且只作用于 HIP-3 perp（`perpDex !== ""`）。我们 `marketCategories.ts` 里的 `TRADFI_CATEGORIES`（2026-08-29 抄的）已经落后于官方做法，ADR-0107「HL 没有分类 API」这条前提已不成立。
2. **Crypto 子类（ai / defi / gaming / layer1 / layer2 / meme）API 驱动不了，仍需名单。** 类别只能由 HIP-3 deployer 通过 `setPerpAnnotation` 写入，validator 主 dex 的 178 个 live 币**全部没有类别**，`perpAnnotation` 对 BTC / HYPE 返回 `null`。官方前端的 crypto 子类也仍是硬编码名单。
3. **「Crypto」这个一级分类本身也不能靠 API**：`"crypto"` 值只出现在少数 HIP-3 币上（mainnet 5 个 live，都在 `para`）。Crypto 的判据只能是结构性的：validator dex perp（`perpDex === ""`），HIP-3 的 `crypto` 类别算补充。
4. **类别文本是 deployer 自填的脏数据**，只能做白名单投影：mainnet 有 `FX`（大写）、`stock`（单数，官方前端也漏掉了这个币）、`rates`、`crypto`。testnet 的值更乱，有 `Equities`、`BIG MEONG`、`RWA`、`test`、`""`、`all`、`ai`。语义也不能全信，例如 `mkts:USBOND` 标成 `stocks`，`xyz:URNM` 标成 `stocks`（我方名单放在 commodities），一批 ETF（EWJ / SMH / XBI / TLT / SOXL）也标成 `stocks`。
5. **覆盖率**：mainnet 的 live HIP-3 资产 148 个，其中 147 个有类别（99%，只有 `io` 缺 1 个）；按官方规则投影，139 个进 TradFi，8 个在 TradFi 之外。testnet 有 266 个 dex、636 个 live 资产，只有 47 个带类别，而且以测试值为主。testnet 做不了分类 QA 的基准。
6. **新 HIP-3 dex 的类别从哪来**：deployer（或拿到 `setPerpAnnotation` 授权的 sub-deployer）用 `perpDeploy.setPerpAnnotation` 自己写。协议只限长度（category ≤ 15 字符），**不限枚举**，也没有审核。新 dex 上线当天是否带类别、写成什么值，全看 deployer。
7. **我方名单已大面积过期**：mainnet 上 `flx` / `vntl` / `km` / `cash` / `hyna` 五个 dex 的资产**全部 delisted**。TradFi 名单 74 项里只有 33 项在 mainnet 还是 live；API 有、名单没有的 live TradFi 资产有 107 个。官方 HIP-3 子 tab 名单已经是 `xyz / para / mkts / io`，`hyna` 已移除。

**对分类方案的含义**：TradFi 及其五个二级类走 API 投影（lowercase 后按白名单匹配，大小写容错，未知值落到「无二级类」），不再维护名单；Crypto 一级按结构判（validator dex），Crypto 子类继续用名单兜底（抄官方 `ut`，要标注抄取日期）；HIP-3 上类别不在白名单内的资产（`crypto` / `rates` / `stock` / 缺失）需要在 SIGLA-838 / 839 里决定去向。

## 证据

### 1. 官方文档里能表达资产类别的字段

| 来源 | 字段 | 语义 | doc |
|---|---|---|---|
| info `perpCategories` | `[coin, category][]` | 全网 perp 的类别，示例值就含 `test_cat` / `all` / `ai`，文档自己也没给枚举 | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-categories> |
| info `perpConciseAnnotations` | `[coin, {category, displayName?, keywords?}][]` | 与 `perpCategories` 同源，多了展示名和搜索关键词 | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-concise-perp-annotations> |
| info `perpAnnotation` | `{category, description, displayName?, keywords?}`（单 coin） | 多一个长描述；没有注解时返回 `null` | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-annotation> |
| exchange `perpDeploy.setPerpAnnotation` | `{coin, category, description, displayName, keywords}` | **写入口**，属于 HIP-3 deployer action；限长 category ≤ 15、description ≤ 400、displayName ≤ 9、keywords ≤ 2 个且每个 ≤ 10 字符 | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-3-deployer-actions> |
| `setSubDeployers` | `variant` 可取任一 PerpDeployAction | deployer 可以把 `setPerpAnnotation` 授权给 sub-deployer | 同上 |
| `meta` / `allPerpMetas` / `metaAndAssetCtxs` | `universe[]` 只有 `name / szDecimals / maxLeverage / marginTableId / isDelisted / marginMode / growthMode …` | **不含类别** | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perpetuals-metadata-universe-and-margin-tables> |
| `perpDexs` | `name / fullName / deployer / …` | dex 级元数据，**不含类别** | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-all-perpetual-dexs> |
| `spotMeta` | tokens: `name / szDecimals / weiDecimals / index / tokenId / isCanonical / evmContract / fullName / deployerTradingFeeShare` | **不含类别** | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot> |
| info `tokenConciseAnnotations` / `tokenAnnotation` | `[tokenIndex, {category, displayName?, keywords?}][]` | **文档未收录**，是在官方 bundle 的缓存配置里发现的。mainnet 返回空数组；testnet 2 条，值为 `""` / `test`。目前不能用于 spot 分类 | 无 |

HIP-3 规范页 <https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals> 没有提到类别或注解。文档**没有**说明 validator 主 dex 的类别由谁写。实测结果是一个都没有，所以按「只有 HIP-3 deployer 能写」处理。

### 2. 实测：值域与覆盖率

`perpCategories` 与 `perpConciseAnnotations` 两个接口的 coin 集合和 category 值在两个网络上都完全一致（mismatch = 0），可以视为同一数据源。

**mainnet**：共 206 条，其中 59 条挂在 delisted 币上。

值域：`stocks` 135 · `indices` 26 · `commodities` 23 · `crypto` 8 · `preipo` 6 · `fx` 5 · `FX` 1 · `stock` 1 · `rates` 1

| dex | live | 含 delisted | 有 category | 有 displayName | 有 keywords | 值分布（live） |
|---|---|---|---|---|---|---|
| (validator) | 178 | 234 | **0** | 0 | 0 | — |
| xyz | 109 | 124 | 109 | 109 | 109 | stocks 93 · indices 4 · commodities 8 · fx 3 · preipo 1 |
| para | 27 | 36 | 27 | 4 | 27 | stocks 20 · crypto 5 · stock 1 · rates 1 |
| mkts | 4 | 24 | 4 | 3 | 2 | indices 3 · stocks 1 |
| io | 8 | 10 | 7 | 7 | 7 | stocks 5 · preipo 2 |
| flx / vntl / hyna / km / cash / abcd | **0** | 16/15/25/23/17/1 | 0 | — | — | 全部 delisted |

- 按官方规则投影（lowercase ∈ 五个 key，只看 HIP-3）：stocks 119 · indices 7 · commodities 8 · fx 3 · preipo 3，共 139 个；另有 8 个 HIP-3 live 资产落在 TradFi 之外：`para:ANSEM/BTCD/OTHERS/TOTAL2/TREAD`（crypto）、`para:10Y`（rates）、`para:AAOI`（`stock` 拼错）、io 缺类别的 1 个。
- 非规范值：`FX` 只出现在已下架的 `km:EUR`；`stock` 在 live 的 `para:AAOI`；`rates` 在 live 的 `para:10Y`。

**testnet**：共 53 条。266 个 dex、636 个 live 资产里只有 47 个有类别。

值域：`stocks` 26 · `preipo` 4 · `commodities` 4 · `test` 4 · `indices` 2 · `FX` 2 · `RWA` 2 · `""` 2 · `Equities` 1 · `Crypto` 1 · `all` 1 · `ai` 1 · `Test` 1 · `BIG MEONG` 1 · `funding` 1

`xyz` 37 个 live 中有 32 个带类别，其中 FX 是大写 `FX`，`xyz:VIX` 标成 `preipo`。其余带类别的都是个位数的测试 dex（nq / osrs / rbit / rsge / nova / rawr / idx / aura / vntls）。

**`perpAnnotation` 抽样**：mainnet `BTC` 和 `HYPE` 返回 `null`；`xyz:NVDA` 返回 `{category:"stocks", description, displayName:"NVDA", keywords:["nvidia","semis"]}`；`vntl:OPENAI` 仍返回 `preipo`（币已 delisted，注解还在）。testnet 对不存在的 coin 返回 HTTP 500。

### 3. 与仓库硬编码名单的差异（`apps/web/src/pages/trade/market-selector/marketCategories.ts`）

**TradFi（mainnet）**

| 子类 | 名单 | mainnet live | 与 API 一致 | API 类别不同 | 名单项已下架 / 不存在 |
|---|---|---|---|---|---|
| stocks | 39 | 23 | 23 | — | 16（cash ×8、flx ×4、km ×4） |
| indices | 13 | 1 | 1 | — | 12（cash / km / vntl 全部） |
| commodities | 16 | 7 | 6 | `xyz:URNM` = stocks | 9（flx ×6、km ×3） |
| fx | 2 | 2 | 2 | — | 0 |
| preipo | 3 | 0 | 0 | — | 3（vntl 全部） |
| all（`km:USBOND`） | 1 | 0 | — | — | 1 |

API 有、名单没有的 live 项（mainnet）：stocks 95、indices 6（`mkts:SMALL2000/US500/USTECH`、`xyz:JP225/KR200/SP500`）、commodities 2（`xyz:BRENTOIL/PALLADIUM`）、fx 1（`xyz:GBP`）、preipo 3（`io:ANTH/OAI`、`xyz:OURA`）。原名单里 `km:USBOND` 的位置现在由 `mkts:USBOND` 顶上，API 标的是 `stocks`。

testnet 的名单差异：`xyz:CRWV/USAR/NATGAS/PLATINUM` 没有类别；`xyz:JPY/EUR` 是大写 `FX`，被我方的精确匹配规则丢掉了（官方规则 lowercase 后能收进来）。

**Crypto 子类**：名单共 168 个 coin，API 有类别的是 0 个。与 2026-09-24 官方 bundle 比，我方名单缺 `defi: PONS` 和 `meme: USELESS`，其余相同。

**HIP-3 子 tab**：官方现为 `xyz / para / mkts / io`，我方 `HIP3_DEXES` 还有 `hyna`（mainnet 已全部下架）。

### 4. 官方前端的分类来源（只读抓取 bundle）

抓取 `app.hyperliquid.xyz/trade` 入口的 448 个 JS chunk。分类逻辑在 `assets/series-DoSu52JX.js`，依赖 `assets/config-DWLPMyx3.js`（hash 会漂移，以日期为准）。

- **TradFi（API 驱动）**：

  ```js
  // series：只对 HIP-3 perp 生效，category 先 lowercase 再查白名单
  function Ct(e,t,n){if(!Q(e))return!1;let r=n.get(e.coin)?.toLowerCase();
    return r===void 0||!Ee(r)?!1:t===`all`||r===t}
  function Q(e){return!e.isSpot&&e.perpDex!==``}
  // config：Ee 即 HA
  var Wre=[`stocks`,`indices`,`commodities`,`fx`,`preipo`];function HA(e){return Wre.some(t=>t===e)}
  ```

  其中 `n` 是 `useQuery(["perpCategories"])` 得到的 Map，staleTime 为 5 分钟。整个 bundle 里已找不到 tradfi 的 coin 名单，`km:USBOND` 这个字符串也不存在。
- **Crypto 子类（硬编码）**：`ut = {trending:[], preLaunch:[], ai:[…], layer1:…, layer2:[…], defi:…, gaming:[…], meme:…}`。`crypto` tab 的判据是 `!Q(e) && (cryptoTab==="all" || ut[cryptoTab].includes(coin))`，也就是 validator dex 加名单。
- **HIP-3 子 tab（硬编码）**：`[all, xyz, para, mkts, io]`，判据是 `perpDex.toLowerCase() === hip3Tab`。
- `perpConciseAnnotations` 在选择器里只用来提供 `keywords`（搜索命中）和 `displayName`，不参与分类。
- 同一个 bundle 里还有 `coinStrictMode` 下的 spot 白名单 `pt`（按 `chain === "Mainnet"` 分支的 spotId 哈希列表），跟资产类别无关。

## 复现

```bash
cd docs/spikes/hl-asset-categories
node probe.mjs                     # 两网抓 perpDexs / perpCategories / perpConciseAnnotations / allPerpMetas / spotMeta / perpAnnotation 抽样 → raw.json（约 1.3MB，不入库）
node analyze.mjs ../../../apps/web/src/pages/trade/market-selector/marketCategories.ts   # 值域、按 dex 覆盖率、与名单逐项 diff
node bundle.mjs https://app.hyperliquid.xyz   # 只读爬官方 bundle，搜分类名单与 endpoint，命中文件落在 bundle_<host>/
```
