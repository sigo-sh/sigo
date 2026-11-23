import { HIP3_DISCLAIMER_STORAGE_KEY } from "@sigla/perps/shell";

import { createDisclaimerAcknowledgement } from "../createDisclaimerAcknowledgement";

/** HIP-3 Deployer Disclaimer 的确认状态；记忆粒度（全局一次，不按 dex）与失败降级见 `createDisclaimerAcknowledgement`。 */
const hip3 = createDisclaimerAcknowledgement(HIP3_DISCLAIMER_STORAGE_KEY);

export const useHip3DisclaimerAcknowledgement = hip3.useAcknowledgement;

/** 仅供测试：清掉模块级会话记忆。 */
export const resetHip3DisclaimerSessionForTest = hip3.resetSessionForTest;
