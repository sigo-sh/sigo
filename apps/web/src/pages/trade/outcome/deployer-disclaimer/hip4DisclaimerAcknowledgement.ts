import { createDisclaimerAcknowledgement } from "../../createDisclaimerAcknowledgement";

/**
 * HIP-4 Deployer Disclaimer 的确认状态；记忆粒度与失败降级见 `createDisclaimerAcknowledgement`。
 * 对齐官方 `hyperliquid.discard_hip4_disclaimer`（`.scratch/outcomes-hl-parity/FINDINGS.md` §2）。
 */
export const HIP4_DISCLAIMER_STORAGE_KEY = "sigla.outcome.hip4-disclaimer-acknowledged.v1";

const hip4 = createDisclaimerAcknowledgement(HIP4_DISCLAIMER_STORAGE_KEY);

export const useHip4DisclaimerAcknowledgement = hip4.useAcknowledgement;

/** 仅供测试：清掉模块级会话记忆。 */
export const resetHip4DisclaimerSessionForTest = hip4.resetSessionForTest;
