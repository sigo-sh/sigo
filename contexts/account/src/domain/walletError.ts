import { UserRejectedRequestError } from "viem";

import { KeyVaultError } from "@sigla/wallet/server";

export type WalletErrorKind =
  | "userRejected"
  | "chainSwitchFailed"
  | "needsDeposit"
  | "builderApprovalLimit"
  | "extraAgentAlreadyUsed"
  | "agentLimitReached"
  | "nonceConflict"
  | "agentInvalid"
  | "contractWalletUnsupported"
  | "unknown";

/** 切链最终失败（用户拒绝 / 钱包加链失败）。 */
export class ChainSwitchError extends Error {
  readonly targetChainId: number;

  constructor(targetChainId: number, options?: { cause?: unknown }) {
    super(`Failed to switch wallet to chain ${targetChainId}`, options);
    this.name = "ChainSwitchError";
    this.targetChainId = targetChainId;
  }
}

/** 签名器无法满足 HL 纯 ecrecover master 鉴权（签名恢复出的地址不是 master）。 */
export class ContractWalletUnsupportedError extends Error {
  constructor() {
    super("Contract wallet is not supported");
    this.name = "ContractWalletUnsupportedError";
  }
}

/**
 * 钱包 provider 回了非 hex 的签名值。失败确定发生在 POST 之前——下游（funds 提现落地口径）按
 * `name` 把它标成「确定没发出去」而不是「结果未知」。
 */
export class NonHexSignatureError extends Error {
  constructor() {
    super("createWalletSigner: provider returned non-hex signature");
    this.name = "NonHexSignatureError";
  }
}

/**
 * 本地钱包金库的签名策略拒签（父票 SIGLA-1492 决策 8）：整批里有一步不在策略表内 / 字段不符（builder、目的地址、
 * gas…），原生不亮确认面、一签不出。正常流程不会产出——出现即说明要签的内容被篡改或构建有误，不可重试成功。
 * `reason` = 原生 `PolicyRejection` 名（`BuilderNotAllowed` / `FieldNotAllowed` …），供诊断。失败确定发生在签名之前。
 */
export class SigningPolicyRejectedError extends Error {
  readonly reason: string | undefined;

  constructor(reason: string | undefined, options?: { cause?: unknown }) {
    super(
      `Signing request rejected by the wallet's signing policy (${reason ?? "unknown"})`,
      options,
    );
    this.name = "SigningPolicyRejectedError";
    this.reason = reason;
  }
}

function hasCause(error: unknown, matches: (current: Error) => boolean): boolean {
  let current = error;
  while (current instanceof Error) {
    if (matches(current)) return true;
    current = current.cause;
  }
  return false;
}

/**
 * 设备没设锁屏密码，密钥金库拒建 key（ADR-0177 决策 7：无锁屏连静默档 agent 也建不了）。只有 mobile 会产出，
 * 理由同上不进 `WalletErrorKind` 闭合集；壳据此引导「先设锁屏」，而不是落到通用失败文案。
 */
export function isDeviceWithoutPasscode(error: unknown): boolean {
  return hasCause(
    error,
    (cause) => cause instanceof KeyVaultError && cause.code === "ERR_VAULT_DEVICE_NOT_SECURE",
  );
}

/**
 * 签名策略拒签（含 cause 链）。只有 mobile 本地钱包腿会产出，理由同上不进 `WalletErrorKind` 闭合集；壳据此给
 * 「请求被钱包安全策略拦下」的固定文案，而不是落到「请重试」——重试必然再被拒。
 */
export function isSigningPolicyRejected(error: unknown): boolean {
  return hasCause(error, (cause) => cause instanceof SigningPolicyRejectedError);
}

/**
 * 金库的系统认证面没过（认错脸 / 指纹、连错锁定、当前不允许弹认证；含 cause 链）。用户主动取消不算（那是 `userRejected`）。
 * 只有 mobile 本地钱包腿会产出，理由同上不进 `WalletErrorKind` 闭合集；壳据此提示「重新验证身份再试」，而不是落到
 * 「检查网络」——失败确定发生在签名之前，什么都没签出去（SIGLA-1829）。
 */
export function isVaultAuthenticationFailed(error: unknown): boolean {
  return hasCause(
    error,
    (cause) => cause instanceof KeyVaultError && cause.code === "ERR_VAULT_AUTH_FAILED",
  );
}

/** viem、密钥金库与 HL 钱包/签名错误的唯一闭合分类点。 */
export function classifyWalletError(error: unknown): WalletErrorKind {
  if (hasCause(error, (cause) => cause instanceof ChainSwitchError)) return "chainSwitchFailed";
  if (hasCause(error, (cause) => cause instanceof UserRejectedRequestError)) return "userRejected";
  // 密钥金库的系统认证面被用户取消（生物识别 / 设备密码面点了取消，ADR-0177）。
  if (
    hasCause(
      error,
      (cause) => cause instanceof KeyVaultError && cause.code === "ERR_VAULT_USER_CANCELED",
    )
  ) {
    return "userRejected";
  }
  if (hasCause(error, (cause) => cause instanceof ContractWalletUnsupportedError)) {
    return "contractWalletUnsupported";
  }

  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const normalized = message.toLowerCase();
  if (normalized.includes("deposit")) return "needsDeposit";
  // 生效 builder 授权满额（testnet 实测第 12 个被拒，文档写 10；报错原文见
  // docs/spikes/hl-builder-approval-limit/FINDINGS.md）——须先把某个旧授权的 maxFeeRate 设 0 撤掉。
  if (normalized.includes("too many builders approved")) return "builderApprovalLimit";
  if (normalized.includes("extra agent already used")) return "extraAgentAlreadyUsed";
  // named agent 名额满额（SIGLA-1700 mainnet 实测，上限随累计交易量上调）——须先撤掉一把（API Wallets，SIGLA-1394）。
  if (normalized.includes("too many extra agents")) return "agentLimitReached";
  if (normalized.includes("nonce")) return "nonceConflict";
  if (normalized.includes("agent") && normalized.includes("invalid")) return "agentInvalid";
  if (normalized.includes("contract wallet") && normalized.includes("not supported")) {
    return "contractWalletUnsupported";
  }
  return "unknown";
}
