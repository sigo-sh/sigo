import { useLingui } from "@lingui/react/macro";

import { Header, Screen, StatePanel } from "../../ui";

/** `/traders/<address>` 的地址不合法：与 `/users/<id>` 的链接错误页对称。 */
export function TraderLinkErrorScreen() {
  const { t } = useLingui();
  return (
    <Screen surface="plain">
      <Header title={t`Trader`} />
      <StatePanel testID="trader-link-error" message={t`This trader link is invalid.`} fill />
    </Screen>
  );
}
