// Vault 详情 overlay 路由（mobile-earn-tab issue 03）。
// 薄 wrapper：从 Explore › Vaults 列表行 push 进来，屏内 Header 提供 back。
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams } from "expo-router";

import { Header, Screen } from "../../../../ui";
import { VaultDetailScreen } from "./VaultDetailScreen";

export function VaultDetailRoute() {
  const { t } = useLingui();
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <Screen surface="plain">
      <Header title={t`Vault`} />
      <VaultDetailScreen id={id ?? ""} />
    </Screen>
  );
}
