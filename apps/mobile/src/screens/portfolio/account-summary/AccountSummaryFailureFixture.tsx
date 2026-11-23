// dev-client 专用账户摘要故障注入夹具（SIGLA-506）—— 同 `RecentTradesFailureFixture`（SIGLA-475）的做法。
//
// 为什么要夹具：模拟器上没有天然的失败路径（testnet /info 稳定可达），而 error → Retry → ready
// 与 stale/degraded 恰恰是本票的交付面。夹具喂的是**同一个** `AccountSummaryRead` 契约形状，
// 走的是同一条呈现路径，所以它验的是真呈现，不是一套平行 UI。
//
// 🔒 只在 `__DEV__` + deeplink 显式带参时挂载（见 `AccountSummaryReadSource`），不进 release 行为。
import { useEffect, useState, type ReactNode } from "react";
import BigNumber from "bignumber.js";

import type {
  AccountSummaryRead,
  AccountSummaryRefresh,
  AccountSummarySnapshot,
} from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";

export type AccountSummaryFixtureScenario = "failed-recovery" | "stale-degraded";

// Maestro 的 iOS tap settle + 一次层级 dump 要几秒；恢复延时留 10 秒，够断言看到「重试中」这一帧。
const RECOVERY_DELAY_MS = 10_000;

function fixtureSnapshot(address: Address): AccountSummarySnapshot {
  return {
    identity: address,
    mode: "unifiedAccount",
    modeSummary: {
      kind: "unified",
      portfolioValueUsdc: new BigNumber("1234.56"),
      unifiedAccountRatio: new BigNumber("0.1234"),
      unifiedAccountRiskLevel: "normal",
      unrealizedPnlUsdc: new BigNumber("12.34"),
      perpsMaintenanceMarginUsdc: new BigNumber("23.45"),
      unifiedAccountLeverage: new BigNumber("0.87"),
    },
    balances: {
      status: "ready",
      value: {
        totalEquityUsdc: new BigNumber("1234.56"),
        availableMarginUsdc: new BigNumber("1000.11"),
        marginInUseUsdc: new BigNumber("234.45"),
      },
    },
    history: { status: "ready", value: [] },
  };
}

/** 失败 → Retry → loading → ready 的确定性时序（Retry 单飞由 `isRetrying` 表达）。 */
function useFailureRecoveryRead(address: Address): AccountSummaryRead {
  const [status, setStatus] = useState<"error" | "retrying" | "ready">("error");

  useEffect(() => {
    if (status !== "retrying") return undefined;
    const timeout = setTimeout(() => setStatus("ready"), RECOVERY_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [status]);

  if (status === "ready") return { kind: "ready", snapshot: fixtureSnapshot(address) };
  return {
    kind: "error",
    isRetrying: status === "retrying",
    retry: () => setStatus((current) => (current === "error" ? "retrying" : current)),
  };
}

/** 后台刷新失败：整份上次成功快照保留 + stale 标记 + Retry，重试后回到 ready。 */
function useStaleDegradedRead(address: Address): AccountSummaryRead {
  const [status, setStatus] = useState<"stale" | "retrying" | "ready">("stale");
  const snapshot = fixtureSnapshot(address);

  useEffect(() => {
    if (status !== "retrying") return undefined;
    const timeout = setTimeout(() => setStatus("ready"), RECOVERY_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [status]);

  if (status === "ready") return { kind: "ready", snapshot };
  return {
    kind: "degraded",
    snapshot,
    unavailableSlices: [],
    isStale: true,
    isRetrying: status === "retrying",
    retry: () => setStatus((current) => (current === "stale" ? "retrying" : current)),
  };
}

/** 读的消费方：Portfolio / Perps 两个子视图（见 `AccountSummaryReadSource`）。 */
export type RenderAccountSummaryRead = (
  read: AccountSummaryRead,
  refresh: AccountSummaryRefresh,
) => ReactNode;
type RenderRead = RenderAccountSummaryRead;

/** 夹具只演读状态；下拉刷新不接真实来源（接了就又是一份完整订阅），拉了即落地。 */
const FIXTURE_REFRESH: AccountSummaryRefresh = {
  refresh: () => Promise.resolve(),
  isRefreshing: false,
};

function FailureRecoveryFixture({ address, children }: { address: Address; children: RenderRead }) {
  return children(useFailureRecoveryRead(address), FIXTURE_REFRESH);
}

function StaleDegradedFixture({ address, children }: { address: Address; children: RenderRead }) {
  return children(useStaleDegradedRead(address), FIXTURE_REFRESH);
}

export function AccountSummaryFailureFixture({
  address,
  scenario,
  children,
}: {
  address: Address;
  scenario: AccountSummaryFixtureScenario;
  children: RenderRead;
}) {
  if (scenario === "stale-degraded") {
    return <StaleDegradedFixture address={address}>{children}</StaleDegradedFixture>;
  }
  return <FailureRecoveryFixture address={address}>{children}</FailureRecoveryFixture>;
}
