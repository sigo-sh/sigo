// Withdraw 屏——`/withdraw` push 路由（ADR-0147 决策 1，SIGLA-887；此前是 `/transfer?mode=withdraw`
// modal 里的一档 tab）。可选 `?asset=` 预选资产，capability 不支持则回落 USDC。
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams } from "expo-router";

import { Header, Screen } from "../../../ui";
import { WithdrawPanel } from "./WithdrawPanel";

export function WithdrawScreen() {
  const { t } = useLingui();
  const { asset } = useLocalSearchParams<{ asset?: string }>();
  return (
    <Screen surface="plain">
      <Header title={t`Withdraw`} />
      <WithdrawPanel requestedCoin={asset ?? null} />
    </Screen>
  );
}
