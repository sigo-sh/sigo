// 开实盘（SIGLA-2053，钉稿 `mobile-live-start`）——overlay `/strategy-live-start`：`?from=<模拟部署 id>`（部署页「Go live」）
// 或 `?version=&runConfig=`（策略页「Go live」）。入口随服务端实盘开关（`STRATEGY_LIVE_ENABLED`）显隐，M2 开放前藏着
//（spec §11.9）。流程在 `LiveStartFlow`。
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams } from "expo-router";

import type { LiveStartSource } from "@sigla/strategy";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Header, LoadingPanel, Screen, StatePanel } from "../../../ui";
import { useBotOwnerSession } from "../../bot/useBotOwnerSession";
import { LiveStartFlow } from "./LiveStartFlow";

export function LiveStartScreen() {
  const { t } = useLingui();
  const { from, version, runConfig } = useLocalSearchParams<{
    from?: string;
    version?: string;
    runConfig?: string;
  }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const source: LiveStartSource | null =
    from !== undefined
      ? { fromDeploymentId: from }
      : version !== undefined && runConfig !== undefined
        ? { versionId: version, runConfigId: runConfig }
        : null;
  return (
    <Screen surface="grouped" underHeader testID="live-start-screen">
      {session === undefined ? (
        <>
          <Header title={t`Go live`} border={false} />
          <LoadingPanel />
        </>
      ) : session === null || source === null ? (
        <>
          <Header title={t`Go live`} border={false} />
          <StatePanel
            testID="live-start-unavailable"
            fill
            tone="neutral"
            message={
              session === null
                ? t`Log in to start a live deployment.`
                : t`Pick a strategy to start live.`
            }
          />
        </>
      ) : (
        <LiveStartFlow session={session} source={source} demand={demand} />
      )}
    </Screen>
  );
}
