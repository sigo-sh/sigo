/**
 * 测试用 Portfolio runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/portfolio")` 替身 portfolio 自有的读，
 * 而是把它绑到 `portfolioRuntimeSlot`，让真 hook（`usePortfolioHistory` / 账本流水）跑在假 `/info` 上。
 *
 * 装配与生产同一个 `createPortfolioRuntime`，只把 HL `InfoClient` 换成替身：摆 raw wire（`portfolio` /
 * `userNonFundingLedgerUpdates` 同形）。⚠️ 账户摘要 / 账户活动等聚合 hook 还会读 perps / spot / outcome /
 * account 等 context，那几条由各自的 `/testing` 门摆。
 */
import type { Address } from "@sigla/shared-kernel";

import {
  createPortfolioRuntime,
  type PortfolioRuntime,
} from "../headless/providers/portfolioRuntime";
import type {
  RawNonFundingLedgerResponse,
  RawPortfolioHistoryResponse,
} from "../infrastructure/PortfolioInfoRepository";

export interface TestPortfolioRuntimeOptions {
  /** `/info portfolio` 应答（每个地址同一份）；不给 = 空历史。给函数 = 按地址回。 */
  readonly history?:
    | RawPortfolioHistoryResponse
    | ((user: Address) => Promise<RawPortfolioHistoryResponse>)
    | undefined;
  /** `/info portfolio` 读失败；优先于 `history`。 */
  readonly historyError?: Error | undefined;
  /** `/info userNonFundingLedgerUpdates` 应答；不给 = 空账本。 */
  readonly ledger?: RawNonFundingLedgerResponse | undefined;
}

export function createTestPortfolioRuntime(
  options: TestPortfolioRuntimeOptions = {},
): PortfolioRuntime {
  const { history = [], historyError, ledger = [] } = options;
  return createPortfolioRuntime({
    infoClient: {
      portfolio: ({ user }) => {
        if (historyError !== undefined) return Promise.reject(historyError);
        return typeof history === "function" ? history(user) : Promise.resolve(history);
      },
      userNonFundingLedgerUpdates: () => Promise.resolve(ledger),
    },
  });
}
