/**
 * FundingCapability — 充值 / 提现「可用资金能力」读模型（SIGLA-294）。
 *
 * 官方弹窗的资产集合（观测日 Deposit 16 / Withdraw 15）**不是协议常量**：Unit 自己的
 * 文档资产表（13 项）、address-generation 支持枚举（14 项）与官方 UI 当日清单三者互不相等，
 * 且 Unit 明说「Guardians 可能调整 minimum」。所以本 context 不持有任何静态资产清单——
 * 能力一律由 {@link resolveFundingCapabilities} 从「授权 + 已批准 manifest + 实时 vendor 报价」
 * 三方交叉推导，任一项缺失 / 漂移即 fail closed（不发布该 capability）。
 *
 * 引证：
 * - https://docs.hyperunit.xyz/unit/about-unit/supported-assets （13 项 + minimum 可变）
 * - https://docs.hyperunit.xyz/developers/api/generate-address （14 项 asset 枚举）
 * - https://docs.hyperunit.xyz/developers/api/estimate-fees （逐 network 的 fee / ETA）
 */
import type { FundingRoute } from "../FundingRoute";

export type FundingDirection = "deposit" | "withdraw";

/** 执行族。同一弹窗壳按 kind 分叉，不是同一条 route 的参数。 */
export type FundingCapabilityKind =
  "usdc-cctp" | "usdc-legacy" | "usdc-hyperevm" | "usdt-swap" | "unit-deposit" | "unit-withdraw";

/** 壳形态：amount = 金额框 + 提交；address = 只给收款地址；swap = 换币入金。 */
export type FundingCapabilityForm = "amount" | "address" | "swap";

export interface FundingChain {
  readonly id: string;
  readonly label: string;
}

export interface FundingCapabilityFee {
  /** 十进制字符串，绝不落 number。 */
  readonly amount: string;
  readonly asset: string;
}

export interface FundingCapability {
  /** 稳定标识，壳用它做选择态 key。 */
  readonly id: string;
  readonly kind: FundingCapabilityKind;
  readonly direction: FundingDirection;
  readonly asset: string;
  readonly chain: FundingChain;
  readonly form: FundingCapabilityForm;
  /**
   * 资产计价最小额（十进制字符串）。
   * vendor capability 恒非 null（缺失即被拒）；first-party USDC 为 null 表示
   * 「随实时 Circle fee 派生」，由壳既有 fee reader 解析——它不可用时壳自会禁用提交。
   */
  readonly minimum: string | null;
  /** first-party 与 `usdt-swap`（LI.FI 费已含在按金额 quote 的到手额里）为 null。 */
  readonly fee: FundingCapabilityFee | null;
  /** vendor 原样 ETA 字符串（如 `"3m"`）；first-party 与 `usdt-swap`（随 quote 给出）为 null。 */
  readonly eta: string | null;
  /** first-party capability 绑定的既有 route；vendor capability 为 null。 */
  readonly route: FundingRoute | null;
  /**
   * vendor 侧的资产符号（如 Unit `/gen/:src/:dst/:asset/:addr` 的路径段），
   * 与用户可见的 `asset` 可能不同大小写 / 拼写（FARTCOIN → `fart`、SPX → `spxs`）。
   * first-party capability 恒 undefined。
   */
  readonly vendorAssetSymbol?: string;
  /**
   * `unit-withdraw` 必填：该资产在**当前网络** HyperCore Spot 上的 wrapped token（Unit 铸造），
   * 供壳按 `tokenId` 匹配实时 spot 元数据组出 `spotSend` 的 wire token 字段（SIGLA-876 AC3，
   * SIGLA-924）。与 `vendorAssetSymbol`（Unit `/gen` 路径段）是两个不同的值——不可混用。
   * 其余 kind 恒 undefined。
   */
  readonly coreToken?: UnitCoreToken;
}

/**
 * Unit 在 HyperCore Spot 上铸造的 wrapped token——`spotSend` 的 wire 身份是 `<name>:<tokenId>`。
 *
 * 🔒 身份是 `tokenId`，不是 `name`：同名 token 可以并存（testnet 上 `UZEC` / `UVIRT` 都是**另一枚**
 * token，Unit 的是 `XZEC` / `UUVIRT`），且两网命名不同（BTC 在 testnet 叫 `UNIT`）。按名字查 spotMeta
 * 会把别的 token 发给 Unit protocol address（SIGLA-924）。`name` 只作展示 / 交易页币名反查。
 */
export interface UnitCoreToken {
  readonly name: string;
  readonly tokenId: string;
}

export type FundingCapabilityRejectionReason =
  | "vendor-not-authorized"
  | "vendor-quotes-unavailable"
  | "chain-not-quoted"
  | "minimum-invalid"
  | "fee-invalid"
  | "eta-unavailable"
  | "execution-contract-unapproved"
  | "withdraw-network-disabled"
  | "network-unsupported"
  | "account-not-allowlisted"
  | "not-launched";

export interface FundingCapabilityRejection {
  readonly id: string;
  readonly kind: FundingCapabilityKind;
  readonly asset: string;
  readonly reason: FundingCapabilityRejectionReason;
}

export interface FundingCapabilityResolution {
  readonly published: readonly FundingCapability[];
  readonly rejected: readonly FundingCapabilityRejection[];
}

/**
 * 该能力是否由本前端自己执行（两条 USDC route）。
 * 判据只有 `kind` 一个——早先额外发过一个 `vendor` 字段，但 `usdt-swap` 的执行方在 owner
 * 批准前根本未知，硬填成某个 vendor 名就是撒谎；`kind` 已经把执行族说全了。
 */
export function isFirstPartyCapabilityKind(kind: FundingCapabilityKind): boolean {
  return kind === "usdc-cctp" || kind === "usdc-legacy" || kind === "usdc-hyperevm";
}

/** 弹窗 Asset 下拉的投影：按发布顺序去重后的资产符号。 */
export function fundingCapabilityAssets(
  capabilities: readonly FundingCapability[],
): readonly string[] {
  return [...new Set(capabilities.map((capability) => capability.asset))];
}

/** 某资产下可选的执行 route（Deposit Chain / Withdrawal Chain 下拉）。 */
export function fundingCapabilitiesForAsset(
  capabilities: readonly FundingCapability[],
  asset: string,
): readonly FundingCapability[] {
  return capabilities.filter((capability) => capability.asset === asset);
}
