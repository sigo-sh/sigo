/**
 * 测试用 Referral runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/referrals")`，而是把它绑到
 * `referralRuntimeSlot`，让**真** `useReferral` 跑在假 `/info referral` 上。
 *
 * 装配与生产同一个 `createReferralRuntime`，只把 HL `InfoClient` 换成替身：摆 raw wire（与
 * `/info type:referral` 同形），读模型投影走真 mapper。
 */
import type { Address } from "@sigla/shared-kernel";

import type { RawReferralResponse } from "../application/referralMappers";
import { createReferralRuntime, type ReferralRuntime } from "../headless/providers/referralRuntime";

export interface TestReferralRuntimeOptions {
  /**
   * `/info referral` 的 raw 应答：给值 = 每个地址都回它；给函数 = 按地址回；
   * 不给 = 永不返回（`useReferral` 停在 pending）。
   */
  readonly referral?:
    RawReferralResponse | ((user: Address) => Promise<RawReferralResponse>) | undefined;
  /** 读失败（`useReferral().isError`）；优先于 `referral`。 */
  readonly error?: Error | undefined;
}

export function createTestReferralRuntime(
  options: TestReferralRuntimeOptions = {},
): ReferralRuntime {
  const { referral, error } = options;
  return createReferralRuntime({
    infoClient: {
      referral: ({ user }) => {
        if (error !== undefined) return Promise.reject(error);
        if (referral === undefined) return new Promise<never>(() => undefined);
        return typeof referral === "function" ? referral(user) : Promise.resolve(referral);
      },
    },
  });
}
