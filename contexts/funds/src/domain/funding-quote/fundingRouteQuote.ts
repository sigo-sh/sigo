/**
 * Funding Route 报价（CCTP / Legacy 两条 Arbitrum route）——表单的费用 / 最低额 / 净到账与「能不能提交」
 * 只在这里判一次，两壳只做格式化。
 *
 * 此前「CCTP 取 Circle 报价、否则取 route 自带费」与「最低额 / 净额算不出时当 nan」这几条规则在两壳
 * 的宿主与表单里各写了 5–6 份，已漂移：web 充值在钱包余额未到时放行提交（超余额拦截短暂失效）、
 * 两壳净额对非法金额的口径不一。
 *
 * 🔒 签名路径（DepositExecutor / WithdrawExecutor）仍直接调 `fundingRouteAmount` 的同一组函数；
 * 本模块是它们之上的**展示与门禁投影**，不改 executor 的判据。
 */
import BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import { validateDepositAmount, type DepositAmountIssue } from "../deposit/depositAmount";
import type { FundingDirection } from "../funding-capability/FundingCapability";
import type { CctpFundingRoute, FundingRoute, LegacyFundingRoute } from "../FundingRoute";
import {
  minimumDepositForRoute,
  minimumWithdrawForRoute,
  netDepositForRoute,
  netWithdrawForRoute,
} from "../fundingRouteAmount";
import { validateWithdrawAmount, type WithdrawAmountIssue } from "../withdraw/withdrawAmount";

/** 某条 route、某个方向上的一份已就绪报价（USDC 计）。 */
export interface FundingRouteQuote {
  /** route fee：充值 CCTP = Circle 报价、Legacy = 0；提现 CCTP = Circle 报价、Legacy = route 自带费。 */
  readonly fee: BigNumber;
  /** 本方向最低金额（低于它签出去要么被拒、要么净到账为 0）。 */
  readonly minimum: BigNumber;
  /** 按本报价扣费后的净到账（不为负）。 */
  readonly netFor: (amountUsdc: NumericInput) => BigNumber;
}

/**
 * 取报价；**算不出就是 null**，绝不猜默认费：
 * - HyperEVM route：金额 / gas 归 `CoreEvmTransferAsset`，本模块不报价；
 * - CCTP route 的 Circle 报价未到（`cctpFeeUsdc === null`）。
 */
export function fundingRouteQuote(
  route: FundingRoute,
  direction: FundingDirection,
  cctpFeeUsdc: string | null,
): FundingRouteQuote | null {
  if (route.id === "hyperevm") return null;
  if (route.id === "cctp" && cctpFeeUsdc === null) return null;
  return direction === "deposit"
    ? depositQuote(route, cctpFeeUsdc)
    : withdrawQuote(route, cctpFeeUsdc);
}

function depositQuote(
  route: CctpFundingRoute | LegacyFundingRoute,
  cctpFeeUsdc: string | null,
): FundingRouteQuote {
  return {
    // Legacy 充值免费（净额 = 金额）。
    fee: route.id === "cctp" ? safeBN(cctpFeeUsdc) : new BigNumber(0),
    minimum: minimumDepositForRoute(route, cctpFeeUsdc),
    netFor: (amountUsdc) => netDepositForRoute(route, amountUsdc, cctpFeeUsdc),
  };
}

function withdrawQuote(
  route: CctpFundingRoute | LegacyFundingRoute,
  cctpFeeUsdc: string | null,
): FundingRouteQuote {
  return {
    fee: route.id === "cctp" ? safeBN(cctpFeeUsdc) : safeBN(route.withdraw.feeUsdc),
    minimum: minimumWithdrawForRoute(route, cctpFeeUsdc),
    netFor: (amountUsdc) => netWithdrawForRoute(route, amountUsdc, cctpFeeUsdc),
  };
}

/** 表单对当前输入的裁决：字段错误、净到账（恒可显示）与提交门。 */
export interface FundingAmountVerdict<Issue extends string> {
  /** 报价未就绪时恒为 `"nan"`（没有最低额可比，解释由费用错误行承担）。 */
  readonly issue: Issue | null;
  /** summary 净到账：金额非法时按 0 算（四行表不因「还没填」消失）；报价未就绪为 null。 */
  readonly net: BigNumber | null;
  /** 仅金额 / 报价 / 余额层面可提交；pending、签名者、目的地等动作门由调用方另加。 */
  readonly canSubmit: boolean;
}

/**
 * 充值裁决。钱包余额未知（`null`）时**不可提交**：`validateDepositAmount` 对未知余额跳过超余额
 * 检查，放行就会在加载窗口内让超余额拦截失效——失败关闭优于失败打开。
 */
export function depositAmountVerdict(
  amountUsdc: string,
  quote: FundingRouteQuote | null,
  walletBalanceUsdc: NumericInput | null,
): FundingAmountVerdict<DepositAmountIssue> {
  const issue =
    quote === null ? "nan" : validateDepositAmount(amountUsdc, quote.minimum, walletBalanceUsdc);
  return {
    issue,
    net: quote?.netFor(issue === null ? amountUsdc : "0") ?? null,
    canSubmit: issue === null && walletBalanceUsdc !== null && walletBalanceUsdc !== undefined,
  };
}

/** 提现裁决。`maxUsdc` 须是已量化的 mode-aware 可提上限（{@link quantizeWithdrawMaximum}）。 */
export function withdrawAmountVerdict(
  amountUsdc: string,
  quote: FundingRouteQuote | null,
  maxUsdc: BigNumber,
): FundingAmountVerdict<WithdrawAmountIssue> {
  const issue = quote === null ? "nan" : validateWithdrawAmount(amountUsdc, maxUsdc, quote.minimum);
  return {
    issue,
    net: quote?.netFor(issue === null ? amountUsdc : "0") ?? null,
    canSubmit: issue === null,
  };
}
