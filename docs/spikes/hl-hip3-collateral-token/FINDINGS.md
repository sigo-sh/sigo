# HIP-3 dex `collateralToken` index 命名空间钉死（SIGLA-706）

关联：[SIGLA-706](https://linear.app/forsigner/issue/SIGLA-706) · 父票
[SIGLA-595](https://linear.app/forsigner/issue/SIGLA-595)（HIP-3 dex 抵押币符号解析，方案 2 壳内合成）

## 结论摘要

1. **`collateralToken` 命名空间 = `spotMeta.tokens[].index`**。把 `collateralToken` 数字拿去查
   `spotMeta.tokens` 表（`index` 匹配）取 `.name` 即得抵押币符号。testnet / mainnet 双网成立，
   官方前端 bundle 同一口径（`$o(e.collateralToken, spotMeta)?.name`）。
2. **符号（协议名）= `spotMeta.tokens[index].name`**。主 dex `collateralToken === 0` 恒 = USDC
   （`spotMeta.tokens[0].name === "USDC"`，双网验证）。
3. **官方前端另有一张「显示名翻译表」**（`zh(index, l1Name, displayName)` 注册，按网络分
   `Testnet` / `Mainnet` 两表），把部分 HIP-3 抵押币协议名显示成更友好的符号
   （如 `1204 TZERO → USDT`、`268 USDT0 → USDT`、`1279 USOL → SOL`）。**这是前端策展名单，
   不是协议事实**，会随官方 bundle 漂移。伯思要不要跟进这张表是产品决策，默认建议先只显示
   协议名（`spotMeta.tokens[index].name`），要跟进须自行维护一份映射并标注漂移风险。

## 协议事实与文档

- HIP-3 文档原文：「Any quote asset can be used as the collateral asset for a dex」——
  <https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals>。
  抵押币可以不是 USDC 的前提成立。
- `collateralToken` 字段出现在 perp meta（`allPerpMetas` 数组每项）：
  <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals>
  该页**未定义** `collateralToken` 字段语义（只有示例值 `0`）——本 spike 实测补全。

## 实验证据（2026-09-15）

### 1. `collateralToken` 分布（`/info allPerpMetas`）

**testnet**（266 个 perp meta，53 个抵押币非 0）：

| collateralToken | 频次 | spotMeta.tokens[index].name |
|---|---|---|
| 0 | 213 | USDC |
| 1452 | 29 | USDH |
| 1295 | 5 | USDEEE |
| 1435 | 5 | HORSE |
| 1204 | 4 | TZERO |
| 3032 | 2 | USDPR |
| 1328 / 1424 / 1434 / 1493 / 1508 / 1535 / 1576 / 1583 | 各 1 | USDZZ / NQ / DENIM / TUSDC / XAG / TGUSD / USDYP / EZSUSD |

**mainnet**（11 个 perp meta，5 个非 0）：

| collateralToken | 频次 | spotMeta.tokens[index].name |
|---|---|---|
| 235 | 1 | USDE |
| 268 | 1 | USDT0 |
| 360 | 3 | USDH |

**全部非 0 `collateralToken` index 都能在 `spotMeta.tokens` 表找到具名 token**（13 个 testnet index + 3 个 mainnet index，无缺失）。
⚠️ 踩坑记录：一开始查 `spotMeta.universe`（pair group 数组）导致 1452/3032 等「查不到」——**必须查 `spotMeta.tokens` 表，不是 universe**。`universe` 是 pair group（`tokens:[baseIdx, quoteIdx]`、name 多为 `@N` 占位），`tokens` 才是 token 全集。

### 2. 官方前端 bundle 口径（app.hyperliquid-testnet.xyz）

- `assets/index-*.js`：`$o(e.collateralToken, i)?.name ?? null` —— 把 `collateralToken` 喂进查 spot meta 的函数取 `.name`。
- `assets/config-*.js`：显示名翻译表 `zh(index, l1Name, displayName)`，`Bh.Testnet` / `Bh.Mainnet` 各一张。
  Testnet 表含 `zh(1204,'TZERO','USDT')`、`zh(1279,'USOL','SOL')`、`zh(268,'USDT0','USDT')` 等；
  Mainnet 表同构。`nonOutcomeTokenIndexToTokenNameForApiTranslation` 即此表驱动。

### 3. 官方前端交易面实测（agent-browser，testnet，未登录）

| 市场 | collateralToken | 官方显示 | 证据 |
|---|---|---|---|
| `parx:BTC` | 3032 → USDPR | 行情头 **BTC-USDPR**，余额 **0.00 USDPR** | `/trade/parx:BTC` |
| `flxn:TSLA` | 1452 → USDH | 行情头 **TSLA-USDH**，余额 **0.00 USDH** | `/trade/flxn:TSLA` |
| `wrld:DEUX` | 1204 → TZERO（displayName USDT） | 行情头 **DEUX-USDT** | `/trade/wrld:DEUX` |

行情头、余额等交易面以**抵押币符号**计价，非 USDC。`wrld:DEUX` 显示 USDT 是走了官方翻译表
（`TZERO → USDT`），印证第 3 条结论。

## 对 SIGLA-595 实现面的影响（方案 2 壳内合成）

1. **perps 侧**：`PerpDexMultiverse.collateralTokens`（`ReadonlyMap<dex, number>`，key `""` = 主 dex）
   已是「dex → collateralToken index」，从 `.` 门补发一个只读投影即可（该实体本身不导出，需新开出口）。
2. **壳侧 join**：`useSpotMarkets().tokens`（`. 门` 已发布 `SpotTokenMetadata { name, index }`）
   建 `Map<index, name>`，`index → name` 即抵押币符号。
3. **降级**：collateralToken index 在 spot tokens 查不到 → 不得臆造 USDC，降级只显示 base 单位
   （与 `OrderBookPanel` 现行口径一致）。
4. **主 dex**：`collateralToken === 0` → `tokens[0].name === "USDC"`，无需特判。
5. **displayName 翻译表**：本 spike 判定为官方前端策展，非协议。默认方案 = 只显示协议名
   （TZERO、USDT0 这类）；若要跟官方显示（USDT），须另维护映射表并接受漂移，属产品决策另议。
6. **`supportsQuoteUnit` 恢复**：真实非 USDC HIP-3 市场 testnet 大量存在（`parx:BTC` / `flxn:TSLA` /
   `wrld:DEUX` 等），恢复 quote 切换后有现成验收现场。

## 附注

- 现状约束：perps `accountMappers.ts:35` 已有 `USDC_SPOT_TOKEN_ID = 0` 常量做抵押币回退，
  与「collateralToken 0 = USDC」一致。
- 官方 bundle 证据文件：`assets/index-D5hE0owK.js`、`assets/config-ByI9HWNr.js`
  （app.hyperliquid-testnet.xyz，2026-09-15 抓取，文件已存 /tmp 供复查）。