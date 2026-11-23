import { useLingui } from "@lingui/react/macro";

import { Header, Screen, StatePanel } from "../../ui";

export function PublicUserLinkErrorScreen() {
  const { t } = useLingui();
  return (
    <Screen surface="plain">
      <Header title={t`Public Profile`} />
      <StatePanel
        testID="public-user-environment-error"
        message={t`This profile link is invalid or unavailable in this environment.`}
        fill
      />
    </Screen>
  );
}
