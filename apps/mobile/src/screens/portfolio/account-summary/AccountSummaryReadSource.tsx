// 账户摘要读的屏级唯一来源（SIGLA-506 → SIGLA-1060）—— Portfolio 与 Perps 两个子视图消费**同一份**
// `AccountSummaryRead`：价值区与账户模式摘要必须说同一句话，且 Retry 单飞状态跨子 tab 一致
// （在 Portfolio 点了 Retry、切到 Perps 不该又能再点一发）。
// 下拉刷新通道也从这里一并交出（SIGLA-909）：子视图再自己接一遍就是同屏双份订阅、每帧两份投影。
//
// dev-client 故障注入（`?summaryFixture=`）在这里替换来源：夹具喂的是同一契约形状，下游呈现路径不变。
import { useLocalSearchParams } from "expo-router";

import { useAccountSummarySource } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  AccountSummaryFailureFixture,
  type AccountSummaryFixtureScenario,
  type RenderAccountSummaryRead as RenderRead,
} from "./AccountSummaryFailureFixture";

/** dev-client 故障注入：只认 `__DEV__` + deeplink 显式带参（release 恒 undefined）。 */
function useAccountSummaryFixture(): AccountSummaryFixtureScenario | undefined {
  const params = useLocalSearchParams<{ summaryFixture?: string }>();
  if (!__DEV__) return undefined;
  if (params.summaryFixture === "failed-recovery") return "failed-recovery";
  if (params.summaryFixture === "stale-degraded") return "stale-degraded";
  return undefined;
}

function LiveAccountSummaryRead({ address, children }: { address: Address; children: RenderRead }) {
  const { read, refresh } = useAccountSummarySource(address, useScreenDemand());
  return children(read, refresh);
}

export function AccountSummaryReadSource({
  address,
  children,
}: {
  address: Address;
  children: RenderRead;
}) {
  const fixture = useAccountSummaryFixture();
  if (fixture !== undefined) {
    return (
      <AccountSummaryFailureFixture address={address} scenario={fixture}>
        {children}
      </AccountSummaryFailureFixture>
    );
  }
  return <LiveAccountSummaryRead address={address}>{children}</LiveAccountSummaryRead>;
}
