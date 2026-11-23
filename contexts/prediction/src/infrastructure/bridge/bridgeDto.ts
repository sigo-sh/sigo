/**
 * bridgeDto — Bridge API 的**线上**响应形状（ACL 边界，ADR-0066）。
 *
 * 全部字段 optional：线上响应是我们不控制的外部契约，**缺字段是常态而非异常**——用非 optional
 * 类型去描述它等于对编译器撒谎。归一/兜底在 mapper 里一次做掉。
 *
 * React-free（infrastructure 层铁律）。
 */

/** `POST /deposit` 的响应。 */
export interface BridgeDepositDto {
  readonly address?: BridgeAddressSetDto | null;
  readonly note?: string | null;
  readonly warnings?: readonly BridgeWarningDto[] | null;
}

/**
 * 四个地址族。
 *
 * 🔴 **字段名是 `tron`，不是文档写的 `tvm`**（findings §7 偏差清单第 4 条，实测 2026-07-17 复验）
 * ——照文档写会拿到 `undefined`，然后把一个「没有 Tron 地址」的假象展示给用户。
 */
export interface BridgeAddressSetDto {
  readonly evm?: string | null;
  readonly svm?: string | null;
  readonly tron?: string | null;
  readonly btc?: string | null;
}

/**
 * `POST /withdraw` 的响应——**与 `/deposit` 同形**（官方原文：响应格式与 deposit 相同）。
 *
 * ⚠️ **刻意单列一个类型而不复用 `BridgeDepositDto`**：形状相同不等于语义相同。这里的 `address.evm`
 * 是「**把 pUSD 转到这里，钱就流向你填的目的地**」，而 deposit 的是「**别人往这里打钱，钱进你账户**」
 * ——两者混用 = 钱走错方向且全程零报错。类型分开，mapper 也分开（各铸各的 brand）。
 *
 * ⚠️ 文档示例只给 `evm` / `svm` / `btc` 三族（没有 `tron`）⇒ **提现 mapper 只认 `evm`**，
 * 缺其它族**不是错误**（充值那边缺任一族即整面报错，因为那四个地址都要展示给用户）。
 */
export interface BridgeWithdrawDto {
  readonly address?: BridgeAddressSetDto | null;
  readonly note?: string | null;
  readonly warnings?: readonly BridgeWarningDto[] | null;
}

/**
 * `POST /quote` 的响应（[api-reference/bridge/get-a-quote](https://docs.polymarket.com/api-reference/bridge/get-a-quote)）。
 *
 * ⚠️ `estToTokenBaseUnit` 是**目标币**的最小单位字符串——按目标币的 decimals 归一，**不是** pUSD 的 6 位。
 * ⚠️ `quoteId` 我们**刻意不映射**：`POST /withdraw` 不吃它 ⇒ 留着只会让人以为报价参与执行。
 */
export interface BridgeQuoteDto {
  readonly estToTokenBaseUnit?: string | null;
  readonly estInputUsd?: number | null;
  readonly estOutputUsd?: number | null;
  readonly estCheckoutTimeMs?: number | null;
  readonly estFeeBreakdown?: BridgeFeeBreakdownDto | null;
}

/** 上游还给 `appFeeLabel` / `appFeePercent` / `fillCost*` / `maxSlippage` / `minReceived` 等，此处只取用得上的。 */
export interface BridgeFeeBreakdownDto {
  readonly gasUsd?: number | null;
  readonly appFeeUsd?: number | null;
  readonly swapImpactUsd?: number | null;
  readonly totalImpactUsd?: number | null;
}

/** 实测已知 code：`missing_builder_code`（不挂 `X-Builder-Code` 时）。 */
export interface BridgeWarningDto {
  readonly code?: string | null;
  readonly message?: string | null;
}

/** `GET /supported-assets` 的响应（实测 2026-07-17：220 行 / 13 链）。 */
export interface SupportedAssetsDto {
  readonly supportedAssets?: readonly SupportedAssetDto[] | null;
  readonly note?: string | null;
}

export interface SupportedAssetDto {
  /** ⚠️ **线上是字符串**（`"1"` / `"1151111081099710"`）——永不转 number，见 `SupportedAsset`。 */
  readonly chainId?: string | null;
  readonly chainName?: string | null;
  readonly token?: SupportedTokenDto | null;
  /** 该链最小充值额（USD）。线上是 number。 */
  readonly minCheckoutUsd?: number | null;
}

/** `GET /status/{bridgeAddress}` 的响应。⚠️ **含该地址的全部历史转账**，不只是在途那笔。 */
export interface DepositStatusDto {
  readonly transactions?: readonly DepositLegDto[] | null;
}

/**
 * 一条「桥的腿」。
 *
 * ⚠️ 线上还有 `fromChainId` / `fromTokenAddress` / `toChainId` / `toTokenAddress` /
 * `fromAmountBaseUnit` —— **mapper 刻意不映射它们**，见 `mapDepositLeg` 的理由。
 */
export interface DepositLegDto {
  readonly status?: string | null;
  readonly createdTimeMs?: number | null;
  readonly txHash?: string | null;
}

export interface SupportedTokenDto {
  readonly name?: string | null;
  readonly symbol?: string | null;
  /** 格式随链而异（EVM `0x…` / Solana base58 / Tron `T…`）；原生币用 EVM 哨兵 `0xEeee…`。 */
  readonly address?: string | null;
  readonly decimals?: number | null;
}
