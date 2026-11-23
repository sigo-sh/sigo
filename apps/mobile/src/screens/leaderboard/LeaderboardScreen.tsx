// Leaderboard 一级屏（SIG-159）：root Stack 的 push 页 `/leaderboard`，与 web `/leaderboard` 同名同构。
// 原是 Explore 的子 tab；Explore 解散后单独成屏，列表体仍是 `LeaderboardTab`。
import { useLingui } from "@lingui/react/macro";

import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { Header, Screen } from "../../ui";
import { LeaderboardTab } from "./LeaderboardTab";

export function LeaderboardScreen() {
  // 边界包调用点、屏体零 hook（同 EarnScreen / SIGLA-713）。
  return (
    <ScreenErrorBoundary scope="leaderboard">
      <LeaderboardScreenBody />
    </ScreenErrorBoundary>
  );
}

function LeaderboardScreenBody() {
  const { t } = useLingui();
  return (
    <ScreenDemandBoundary>
      <Screen surface="plain">
        <Header title={t`Leaderboard`} />
        <LeaderboardTab />
      </Screen>
    </ScreenDemandBoundary>
  );
}
