/**
 * resolveFundingCapabilities — 唯一的 capability 发布口，**默认拒绝**（SIGLA-294 AC3）。
 *
 * 一条 vendor capability 要发布必须同时满足四道门：
 * 1. 该 vendor 族已获 owner 授权（`FundingVendorAuthorization`，生产默认全 false）；
 * 2. 已批准 manifest 里有对应条目；
 * 3. 实时 vendor 报价可读，且报价表里**仍有**该条目声明的 network key（链下线即漂移）；
 * 4. minimum / fee / ETA 三项逐项校验通过（正十进制字符串 / 非空 ETA）。
 *
 * 另有一道与上面四道独立的**首发资产范围**门（SIGLA-961）：资产不在当期对外范围内 ⇒ `not-launched`。
 * 它不替代签名活路径闸（如 `unitWithdrawEnabled`）——后者回答「路径验过没有」，前者回答「资产开不开」。
 *
 * `usdt-swap` 例外：它的实时报价（LI.FI quote）**按金额**给出，发布时无额可报，故不读 Unit 报价表；
 * 改由 {@link UsdtSwapRelease}（仅 mainnet + 放量前白名单）把门，报价读不到由表单阶段 fail closed
 * （不给提交，SIGLA-879）。
 *
 * 任一门不过 ⇒ 该 capability 不进 `published`，只进 `rejected`（诊断用，壳不得据此放行）。
 * 两条 USDC route 走 first-party 分支，不受 vendor 门约束——保持既有行为零回归。
 */
import BigNumber from "bignumber.js";

import type { Network } from "@sigla/shared-kernel";

import type { FundingRoute } from "../FundingRoute";
import type {
  FundingCapability,
  FundingCapabilityRejection,
  FundingCapabilityRejectionReason,
  FundingCapabilityResolution,
  FundingDirection,
} from "./FundingCapability";
import type {
  FundingCapabilityManifestEntry,
  FundingVendorCapabilityKind,
} from "./fundingCapabilityManifest";

/** owner 授权开关（每族一条，缺省关闭）。 */
export interface FundingVendorAuthorization {
  readonly unit: boolean;
  readonly usdtSwap: boolean;
}

/** ACL 归一化后的 vendor 报价（逐 network key）。金额一律字符串。 */
export interface FundingVendorQuote {
  readonly depositFee: string;
  readonly withdrawalFee: string;
  readonly depositEta: string;
  readonly withdrawalEta: string;
}

export interface FundingVendorQuotes {
  readonly quotes: ReadonlyMap<string, FundingVendorQuote>;
}

/**
 * USDT 兑换充值的发布门（ADR-0145「硬规则豁免」）：LI.FI 只支持 mainnet，且放量前只对白名单地址发布。
 */
export interface UsdtSwapRelease {
  /** 平台 runtime NetworkConfig 的 `isUsdtSwapEnabled()`。 */
  readonly networkEnabled: boolean;
  /** 平台 runtime NetworkConfig 的 `getUsdtSwapAllowlist()`；null = 已放量。 */
  readonly allowlist: readonly string[] | null;
  /** 当前 HL master 地址；未登录为 null（白名单期内即不发布）。 */
  readonly account: string | null;
}

/**
 * 发布门的唯一判定（网络 + 放量前白名单）：capability 投影与签名前的执行层复查共用这一个谓词，
 * 不各写一份（SIGLA-1398 包 B）。
 */
export function isUsdtSwapReleased(release: UsdtSwapRelease): boolean {
  if (!release.networkEnabled) return false;
  if (release.allowlist === null) return true;
  const account = release.account?.toLowerCase();
  return (
    account !== undefined && release.allowlist.some((address) => address.toLowerCase() === account)
  );
}

const USDT_SWAP_CLOSED: UsdtSwapRelease = { networkEnabled: false, allowlist: [], account: null };

export interface FundingCapabilityInput {
  readonly direction: FundingDirection;
  readonly authorization: FundingVendorAuthorization;
  /**
   * Unit 提现（`spotSend` 到 Unit `/gen` 返回的 protocol address）的签名活路径网络闸
   * （平台 runtime NetworkConfig 的 `isUnitWithdrawEnabled()`）——mainnet 在留证完成前恒 false（SIGLA-876 AC5）。
   * 与 `authorization.unit`（owner 是否批准接入 Unit）是两道独立门，都要过才发布。
   */
  readonly unitWithdrawEnabled: boolean;
  /** 当前 HL 网络——Unit wrapped token 两网不同（SIGLA-924），发布态只带当前网络那一枚。 */
  readonly network: Network;
  /** 缺省全关（调用方漏接线时 fail closed，同 `unitWithdrawEnabled`）。 */
  readonly usdtSwapRelease?: UsdtSwapRelease;
  /**
   * 首发资产范围（平台 runtime NetworkConfig 的 `getFundingLaunchAssets()`）：当期对外发布的 vendor 资产符号；
   * `null` = 全开。first-party USDC route 不受其约束（SIGLA-961）。
   */
  readonly launchAssets: readonly string[] | null;
  /** 既有 USDC route（`getFundingRoutes` 产物）。 */
  readonly routes: readonly FundingRoute[];
  readonly manifest: readonly FundingCapabilityManifestEntry[];
  /** null = 报价读不到（vendor 宕机 / 未授权时压根不查）。 */
  readonly quotes: FundingVendorQuotes | null;
}

const DIRECTION_KINDS: Record<FundingDirection, readonly FundingVendorCapabilityKind[]> = {
  deposit: ["unit-deposit", "usdt-swap"],
  withdraw: ["unit-withdraw"],
};

/** 正的有限十进制字符串才算有效金额；`""` / `"abc"` / `"-1"` / `"0"` 全部 fail closed。 */
function isPositiveDecimal(value: string): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;
  const parsed = BigNumber(value);
  return parsed.isFinite() && parsed.isGreaterThan(0);
}

/** fee 可以为 0（vendor 免费档），但必须是有限非负十进制字符串。 */
function isNonNegativeDecimal(value: string): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;
  const parsed = BigNumber(value);
  return parsed.isFinite() && parsed.isGreaterThanOrEqualTo(0);
}

function manifestEntryId(entry: FundingCapabilityManifestEntry): string {
  return `${entry.kind}:${entry.asset}:${entry.chain.id}`;
}

function isAuthorized(
  kind: FundingVendorCapabilityKind,
  authorization: FundingVendorAuthorization,
): boolean {
  return kind === "usdt-swap" ? authorization.usdtSwap : authorization.unit;
}

function firstPartyCapabilityKind(
  routeId: FundingRoute["id"],
): "usdc-cctp" | "usdc-legacy" | "usdc-hyperevm" {
  if (routeId === "cctp") return "usdc-cctp";
  if (routeId === "hyperevm") return "usdc-hyperevm";
  return "usdc-legacy";
}

function firstPartyCapability(route: FundingRoute, direction: FundingDirection): FundingCapability {
  return {
    id: route.id,
    kind: firstPartyCapabilityKind(route.id),
    direction,
    asset: route.asset,
    // label 用 route 的 labelKey：first-party 链名的用户可见文案由壳 i18n 负责，domain 不持有译文。
    chain: { id: String(route.chainId), label: route.labelKey },
    form: "amount",
    // minimum / fee / eta 随实时 Circle 报价派生，由壳既有 fee reader 解析（读不到即禁提交）。
    minimum: null,
    fee: null,
    eta: null,
    route,
  };
}

function rejectUsdtSwapEntry(
  entry: FundingCapabilityManifestEntry,
  input: FundingCapabilityInput,
): FundingCapabilityRejectionReason | null {
  const release = input.usdtSwapRelease ?? USDT_SWAP_CLOSED;
  if (!release.networkEnabled) return "network-unsupported";
  if (!isUsdtSwapReleased(release)) return "account-not-allowlisted";
  if ((entry.executionContractUrl ?? "").trim() === "") return "execution-contract-unapproved";
  if (!isPositiveDecimal(entry.minimum)) return "minimum-invalid";
  return null;
}

/** 逐门判定；通过返回 null。 */
function rejectVendorEntry(
  entry: FundingCapabilityManifestEntry,
  input: FundingCapabilityInput,
): FundingCapabilityRejectionReason | null {
  if (!isAuthorized(entry.kind, input.authorization)) return "vendor-not-authorized";
  if (input.launchAssets !== null && !input.launchAssets.includes(entry.asset)) {
    return "not-launched";
  }
  if (entry.kind === "unit-withdraw" && !input.unitWithdrawEnabled) {
    return "withdraw-network-disabled";
  }
  if (entry.kind === "usdt-swap") return rejectUsdtSwapEntry(entry, input);
  if (input.quotes === null) return "vendor-quotes-unavailable";

  const quote = input.quotes.quotes.get(entry.quoteKey);
  if (quote === undefined) return "chain-not-quoted";
  if (!isPositiveDecimal(entry.minimum)) return "minimum-invalid";

  const fee = input.direction === "deposit" ? quote.depositFee : quote.withdrawalFee;
  if (!isNonNegativeDecimal(fee)) return "fee-invalid";

  const eta = input.direction === "deposit" ? quote.depositEta : quote.withdrawalEta;
  if (eta.trim() === "") return "eta-unavailable";

  return null;
}

/** fee / ETA 随按金额的 LI.FI quote 给出，发布时为 null（表单阶段展示）。 */
function usdtSwapCapability(
  entry: FundingCapabilityManifestEntry,
  direction: FundingDirection,
): FundingCapability {
  return {
    id: manifestEntryId(entry),
    kind: entry.kind,
    direction,
    asset: entry.asset,
    chain: entry.chain,
    form: "swap",
    minimum: entry.minimum,
    fee: null,
    eta: null,
    route: null,
  };
}

function vendorCapability(
  entry: FundingCapabilityManifestEntry,
  input: FundingCapabilityInput,
  quote: FundingVendorQuote,
): FundingCapability {
  const isDeposit = input.direction === "deposit";
  return {
    id: manifestEntryId(entry),
    kind: entry.kind,
    direction: input.direction,
    asset: entry.asset,
    chain: entry.chain,
    form: isDeposit ? "address" : "amount",
    minimum: entry.minimum,
    fee: { amount: isDeposit ? quote.depositFee : quote.withdrawalFee, asset: entry.feeAsset },
    eta: isDeposit ? quote.depositEta : quote.withdrawalEta,
    route: null,
    // exactOptionalPropertyTypes：省略键而非赋 undefined，否则与 `vendorAssetSymbol?: string` 冲突。
    ...(entry.vendorAssetSymbol !== undefined
      ? { vendorAssetSymbol: entry.vendorAssetSymbol }
      : {}),
    ...(entry.coreTokens !== undefined ? { coreToken: entry.coreTokens[input.network] } : {}),
  };
}

export function resolveFundingCapabilities(
  input: FundingCapabilityInput,
): FundingCapabilityResolution {
  const published: FundingCapability[] = [];
  const rejected: FundingCapabilityRejection[] = [];

  for (const route of input.routes) {
    published.push(firstPartyCapability(route, input.direction));
  }

  const kinds = DIRECTION_KINDS[input.direction];
  for (const entry of input.manifest) {
    // 方向不匹配的条目不是「被拒」，本轮压根不参与。
    if (!kinds.includes(entry.kind)) continue;

    const reason = rejectVendorEntry(entry, input);
    if (reason !== null) {
      rejected.push({ id: manifestEntryId(entry), kind: entry.kind, asset: entry.asset, reason });
      continue;
    }
    if (entry.kind === "usdt-swap") {
      published.push(usdtSwapCapability(entry, input.direction));
      continue;
    }
    const quote = input.quotes?.quotes.get(entry.quoteKey);
    // rejectVendorEntry 已证 quote 存在；这层守卫只为类型收窄，不该被触达。
    if (quote === undefined) continue;
    published.push(vendorCapability(entry, input, quote));
  }

  return { published, rejected };
}
