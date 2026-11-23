import { useState } from "react";

import type { ChaseBoundaryPlatform, StoredChaseBoundaryPreference } from "@sigla/perps";

/** 最多两位小数的十进制串（空串放行，由 `resolveChaseBoundary` 判 invalid）。 */
const CHASE_DISTANCE_INPUT_PATTERN = /^\d*(?:\.\d{0,2})?$/;

/**
 * Chase 距离偏好刻意**不持久化**：Chase 会话本身就不跨进程存活（0103-chase-order-client-resident-trading-process），距离偏好没有比会话更长的
 * 生命周期；web 那份 localStorage 偏好是浏览器标签页语义的产物，原生壳没有对应物。
 * 现货面首次挂载按绝对单位（USDC 计价），其余面同共用默认。
 */
export const mobileChaseBoundaryPlatform: ChaseBoundaryPlatform = {
  usePreferenceState: (_surface, defaultValue) => {
    const [preference, setPreference] = useState<StoredChaseBoundaryPreference>(defaultValue);
    return [preference, (update) => setPreference(update)] as const;
  },
  defaultUnits: { "spot-order": "absolute" },
  acceptsInput: (next) => CHASE_DISTANCE_INPUT_PATTERN.test(next),
};
