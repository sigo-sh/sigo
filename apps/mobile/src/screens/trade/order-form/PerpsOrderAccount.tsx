// 账户额度与当前市场持仓的展示切片。
import { useHideBalances, useOrderEntryMode } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { formatCapacityUsd } from "../../../platform/format/usd";
import { DepositShortcut } from "../DepositShortcut";
import { usePerpsOrderFields } from "../PerpsOrderTicketContext";
import { TicketAvailableRow } from "../TicketRows";
import { formatSidesByEntryMode } from "./orderSidePresentation";

export function PerpsOrderAccount({ coin }: { readonly coin: string }) {
  const orderEntryMode = useOrderEntryMode();
  const draft = usePerpsOrderFields(["side", "available"]);
  // 可用额是余额，属 Hide balances 辖域（ADR-0137，同 web OrderAccountLines）；`--` 占位不遮。
  const hideBalances = useHideBalances();
  return (
    <TicketAvailableRow
      testID="order-available"
      // 逐侧容量任一侧未到（首帧 / 未连钱包）就整格 `--`，不印半行——口径逐字取自 web PerpsOrderForm。
      value={
        draft.available.buy !== undefined && draft.available.sell !== undefined
          ? maskBalance(
              formatSidesByEntryMode(orderEntryMode, draft.side, (side) =>
                formatCapacityUsd(draft.available[side]),
              ),
              hideBalances,
            )
          : "--"
      }
      adornment={<DepositShortcut testID="order-available-deposit" coin={coin} />}
    />
  );
}
