/**
 * 提现核实与到账匹配（funds CONTEXT.md「提现流程」「提现到账检测」；ADR-0156 决策 3）。
 *
 * 两侧判据职责不混：
 * - HL 账本只回答「HyperCore 是否已接受这一笔」并提供回执的 HL 交易 hash。CCTP 与 HyperEVM 出站**完全同形**：
 *   master → 系统地址 `0x2000…0000` 的 USDC `send`，`amount` 为扣费前的提交额，`nonce` = 签名 nonce——
 *   唯一能区分两条路线的就是签名 nonce，所以它是必要条件（hl-hyperevm-withdraw-shape FINDINGS 结论 1）；
 *   Legacy 的账本条目要等 Arbitrum finalize 后才出现、hash 就是 Arbitrum tx，不作 HL 交易展示（FINDINGS §4 A、§6）。
 * - 到账只看目标链上对**目的地址**的实际 USDC 入账（ADR-0160：目的地址可以不是 master）：Arbitrum 路线是 USDC mint / bridge 入账（FINDINGS §4 B / C），
 *   HyperEVM 路线是 HyperCore 发起的 system tx `transfer(master, amount)`（ADR-0159 决策 3）。
 *
 * 结果未知（`confirming`）时由账本判定是否已发出（`verifyWithdrawalSubmission`），判据同上并按路线分支。
 *
 * 签名 nonce 已是精确关联键；时间下限与金额核对照样做，作为关联键之外的独立防线。HyperEVM 的 system tx 不带
 * HL nonce，到账按「金额 + 收款人 + 时间 + 单名额 + 去重」关联。
 * 实测依据：docs/spikes/hl-withdraw-shape/FINDINGS.md（SIGLA-935）、docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md。
 */
import { safeBNNullable } from "@sigla/shared-kernel";

import type { FundsLedgerEntry } from "../ledger/FundsLedgerEntry";
import {
  withdrawalConfirmingDeadline,
  type WithdrawalFlow,
  type WithdrawalFlowArrival,
  type WithdrawalFlowFee,
} from "./WithdrawalFlow";

/**
 * USDC 在 HyperCore ↔ HyperEVM 之间的系统地址：CCTP / HyperEVM 提现出账的 `send.destination`（FINDINGS §1.1），
 * 也是 HyperEVM 到账 system tx 的 `from`。
 */
export const USDC_SYSTEM_ADDRESS = "0x2000000000000000000000000000000000000000";

/** 时间下限的时钟偏差容差：客户端 `submittedAt` 与 HL 账本 / 区块时间不同源（FINDINGS §4 B）。 */
export const WITHDRAWAL_CLOCK_SKEW_MS = 60_000;

/** Legacy 账本 / `FinalizedWithdrawal` 的 nonce = 签名 nonce × 1000（FINDINGS §2.1、§2.3）。 */
const LEGACY_NONCE_SCALE = 1000n;

/** HyperCore 账本 `nativeTokenFee` 的币种：HyperCore 原生代币（ADR-0159 决策 5，spike 实测 `0.00002`）。 */
const HYPERCORE_NATIVE_TOKEN = "HYPE";

interface WithdrawalArrivalRecordBase {
  readonly txHash: `0x${string}`;
  /** 去重键（小写）：Arbitrum 为 `<txHash>:<logIndex>`，HyperEVM 为 system tx hash。 */
  readonly claimKey: string;
  /** 收款地址。 */
  readonly recipient: string;
  /** 入账额（human 单位字符串）。 */
  readonly amount: string;
  /** 区块时间（ms）。 */
  readonly time: number;
}

/**
 * 目标链上解码出的一笔对目的地址的提现入账（infrastructure 读源产出）。
 * - Arbitrum 路线：`nonce` 是链上携带的关联键，CCTP 为 hookData 末 8 字节，Legacy 为 `FinalizedWithdrawal.nonce`。
 * - HyperEVM 路线：system tx 不带 HL nonce；读源在解码后复查了提交前闸（ADR-0159 决策 9），
 *   `targetCheck` = `clear`（三个值全为 false）/ `blocked`（有一个翻转）。读不到复查结果的记录读源不产出。
 */
export type WithdrawalArrivalRecord =
  | (WithdrawalArrivalRecordBase & {
      readonly routeId: "cctp" | "legacy-bridge";
      readonly nonce: string;
    })
  | (WithdrawalArrivalRecordBase & {
      readonly routeId: "hyperevm";
      readonly targetCheck: "clear" | "blocked";
    });

/** Arbitrum 路线在链上携带的 nonce。 */
function expectedArbitrumNonce(routeId: "cctp" | "legacy-bridge", signedNonce: string): string {
  return routeId === "cctp" ? signedNonce : (BigInt(signedNonce) * LEGACY_NONCE_SCALE).toString();
}

type SubmittedWithdrawalFlow = Exclude<WithdrawalFlow, { stage: "signing" }>;

/**
 * CCTP / HyperEVM：master → 0x2000…0000 的 USDC `send`，nonce = 签名 nonce，`amount` = 扣费前的提交额
 * （FINDINGS §1.1；hl-hyperevm-withdraw-shape 结论 1：两条路线字段完全同形，只靠 nonce 区分）。
 */
function findSystemAddressOutflow(
  flow: SubmittedWithdrawalFlow,
  entries: readonly FundsLedgerEntry[],
): FundsLedgerEntry | undefined {
  const submitted = safeBNNullable(flow.amount);
  if (submitted === null) return undefined;
  return entries.find((entry) => {
    const { delta } = entry;
    if (delta.type !== "send") return false;
    if (delta.user.toLowerCase() !== flow.master.toLowerCase()) return false;
    if (delta.destination.toLowerCase() !== USDC_SYSTEM_ADDRESS) return false;
    if (delta.token !== "USDC") return false;
    if (delta.nonce !== flow.signedNonce) return false;
    if (entry.time < flow.submittedAt - WITHDRAWAL_CLOCK_SKEW_MS) return false;
    return safeBNNullable(delta.amount)?.eq(submitted) ?? false;
  });
}

/** Legacy：`withdraw` 条目，nonce = 签名 nonce × 1000，`usdc + fee` = 提交额（FINDINGS §2.1、§4 A）。 */
function findLegacyWithdraw(
  flow: SubmittedWithdrawalFlow,
  entries: readonly FundsLedgerEntry[],
): FundsLedgerEntry | undefined {
  const submitted = safeBNNullable(flow.amount);
  if (submitted === null) return undefined;
  const nonce = expectedArbitrumNonce("legacy-bridge", flow.signedNonce);
  return entries.find((entry) => {
    const { delta } = entry;
    if (delta.type !== "withdraw") return false;
    if (delta.nonce !== nonce) return false;
    if (entry.time < flow.submittedAt - WITHDRAWAL_CLOCK_SKEW_MS) return false;
    const received = safeBNNullable(delta.usdc);
    const fee = safeBNNullable(delta.fee);
    return received !== null && fee !== null && received.plus(fee).eq(submitted);
  });
}

/** 账本出账条目上的回执数据：HL 交易 hash（小写）与 HyperCore 费用（只有 HyperEVM 回执用）。 */
export interface WithdrawalLedgerReceipt {
  readonly ledgerHash: string;
  readonly ledgerFee: WithdrawalFlowFee | null;
}

function ledgerReceipt(
  flow: SubmittedWithdrawalFlow,
  entry: FundsLedgerEntry,
): WithdrawalLedgerReceipt {
  const nativeTokenFee =
    entry.delta.type === "send" ? safeBNNullable(entry.delta.nativeTokenFee) : null;
  return {
    ledgerHash: entry.hash.toLowerCase(),
    ledgerFee:
      flow.routeId === "hyperevm" && nativeTokenFee !== null
        ? { amount: nativeTokenFee.toFixed(), asset: HYPERCORE_NATIVE_TOKEN }
        : null,
  };
}

/**
 * 在账本条目里找本次 CCTP / HyperEVM 提现的出账，命中返回回执数据；只对已接受（`processing` / `arrived`）、
 * 尚未记下 hash 的 Flow 有意义（`confirming` 的账本命中走 `verifyWithdrawalSubmission`）。
 * 提交前的旧出账、金额不吻合、nonce 不等（含同窗口同额的另一条路线出账）、其他类型的 delta（含入站 `send`）一律不算。
 */
export function matchWithdrawalLedgerReceipt(
  flow: WithdrawalFlow,
  entries: readonly FundsLedgerEntry[],
): WithdrawalLedgerReceipt | null {
  if (flow.stage === "signing" || flow.stage === "confirming") return null;
  if (flow.ledgerHash !== null || flow.routeId === "legacy-bridge") return null;
  const outflow = findSystemAddressOutflow(flow, entries);
  return outflow === undefined ? null : ledgerReceipt(flow, outflow);
}

/** 结果未知时的核实结论。 */
export type WithdrawalSubmissionVerdict =
  /**
   * 账本上有本次出账：已发出。`ledgerHash` 为回执用的 HL 交易 hash（Legacy 的 hash 即 Arbitrum tx，不单列，恒 `null`），
   * `ledgerFee` 为 HyperEVM 回执的 HyperCore 费用。
   */
  | {
      readonly kind: "sent";
      readonly ledgerHash: string | null;
      readonly ledgerFee: WithdrawalFlowFee | null;
    }
  /** 核实窗口结束后的账本读取确认没有：没发出，可安全重试。 */
  | { readonly kind: "notSent" }
  /** 还不能下结论。 */
  | { readonly kind: "pending" };

/**
 * 用一批账本条目核实 `confirming` Flow 是否已发出（ADR-0156 决策 4；FINDINGS §4 A）。
 *
 * `readStartedAt` 是这批条目的**完整**账本读取（info 补查）发起的时刻；WS 增量推送不是完整快照，传 `null`，
 * 只能判「已发出」，不能判「没发出」。只有读取发起于核实窗口结束之后仍没命中，才算「确认没发出」——
 * 窗口内没查到只说明还没入账本。非 `confirming` 的 Flow 一律 `pending`。
 */
export function verifyWithdrawalSubmission(
  flow: WithdrawalFlow,
  entries: readonly FundsLedgerEntry[],
  readStartedAt: number | null,
): WithdrawalSubmissionVerdict {
  if (flow.stage !== "confirming") return { kind: "pending" };
  if (flow.routeId === "legacy-bridge") {
    if (findLegacyWithdraw(flow, entries) !== undefined) {
      return { kind: "sent", ledgerHash: null, ledgerFee: null };
    }
  } else {
    const outflow = findSystemAddressOutflow(flow, entries);
    if (outflow !== undefined) return { kind: "sent", ...ledgerReceipt(flow, outflow) };
  }
  return readStartedAt !== null && readStartedAt >= withdrawalConfirmingDeadline(flow)
    ? { kind: "notSent" }
    : { kind: "pending" };
}

/**
 * 目标链到账的匹配结论：`arrived` = 已到账；`held` = HyperEVM 匹配到了 system tx，但到账后复查提交前闸翻转，
 * 不能宣称已到账（ADR-0159 决策 9）。
 */
export interface WithdrawalArrivalMatch {
  readonly kind: "arrived" | "held";
  readonly arrival: WithdrawalFlowArrival;
}

/** 关联键：Arbitrum 路线按链上携带的 nonce；HyperEVM 的 system tx 不带 nonce，靠金额 / 收款人 / 时间 / 单名额。 */
function arrivalNonceFits(flow: SubmittedWithdrawalFlow, record: WithdrawalArrivalRecord): boolean {
  if (record.routeId === "hyperevm") return true;
  return (
    flow.routeId !== "hyperevm" &&
    record.nonce === expectedArbitrumNonce(flow.routeId, flow.signedNonce)
  );
}

/**
 * 在目标链入账里找本次提现的到账；只对 `processing`（尚未复查翻转）/ `confirming` 的 Flow 有意义
 * （结果未知时钱到了同样证明已发出），找不到返回 `null`。
 * 提交前的旧入账、金额不吻合、收款人不对、已被之前的 Flow 认领过的入账一律不算。
 */
export function matchWithdrawalArrival(
  flow: WithdrawalFlow,
  records: readonly WithdrawalArrivalRecord[],
  claimedKeys: readonly string[],
): WithdrawalArrivalMatch | null {
  if (flow.stage !== "processing" && flow.stage !== "confirming") return null;
  if (flow.stage === "processing" && flow.heldArrival !== null) return null;
  const matched = records
    .filter(
      (record) =>
        record.routeId === flow.routeId &&
        record.recipient.toLowerCase() === flow.destination.toLowerCase() &&
        arrivalNonceFits(flow, record) &&
        record.time >= flow.submittedAt - WITHDRAWAL_CLOCK_SKEW_MS &&
        !claimedKeys.includes(record.claimKey.toLowerCase()) &&
        arrivalAmountFits(flow, record.amount),
    )
    .sort((a, b) => a.time - b.time)[0];
  if (matched === undefined) return null;
  return {
    kind: matched.routeId === "hyperevm" && matched.targetCheck === "blocked" ? "held" : "arrived",
    arrival: {
      txHash: matched.txHash,
      amount: matched.amount,
      time: matched.time,
      claimKey: matched.claimKey.toLowerCase(),
    },
  };
}

/**
 * 金额核对（BigNumber）：
 * - CCTP：Circle 实扣 `feeExecuted ≤ maxFee` ⇒ 实到额落在 [提交额 − maxFee, 提交额]（FINDINGS §1.4）。
 * - Legacy：实到额 === 提交额 − 固定 fee（FINDINGS §2.1）。
 * - HyperEVM：路线不扣 USDC（`maxFeeUsdc` = 0），实到额 === 提交额（hl-hyperevm-withdraw-shape 结论 4）。
 */
function arrivalAmountFits(flow: WithdrawalFlow, amount: string): boolean {
  const arrived = safeBNNullable(amount);
  const submitted = safeBNNullable(flow.amount);
  const maxFee = safeBNNullable(flow.maxFeeUsdc);
  if (arrived === null || submitted === null || maxFee === null) return false;
  if (flow.routeId === "legacy-bridge" || flow.routeId === "hyperevm") {
    return arrived.eq(submitted.minus(maxFee));
  }
  return arrived.lte(submitted) && arrived.gte(submitted.minus(maxFee));
}
