// 匿名地址交易员页的「收藏交易员」开关（SIGLA-2107，ADR-0251）：Watch / Watching。
// 逐项收藏、对方不可见、跨设备同步；地址属于 Sigla 用户时交易员页会 replace 到个人主页，那里仍是 Follow。
import { useLingui } from "@lingui/react/macro";

import type { Address } from "@sigla/shared-kernel";
import { useIsWatchedTrader } from "@sigla/users";
import { toggleWatchedTrader } from "@sigla/users/shell";

import { Button } from "../../../ui";

export function TraderWatchButton({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const watched = useIsWatchedTrader(address);
  return (
    <Button
      testID="trader-watch"
      size="small"
      variant={watched ? "secondary" : "primary"}
      leftIcon="star"
      accessibilityLabel={watched ? t`Remove from watched traders` : t`Watch this trader`}
      onPress={() => toggleWatchedTrader(address)}
    >
      {watched ? t`Watching` : t`Watch`}
    </Button>
  );
}
