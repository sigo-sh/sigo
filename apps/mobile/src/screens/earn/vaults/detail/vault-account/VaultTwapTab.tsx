// vault Account State 的 TWAP tab（SIGLA-989）：Active / History / Fill History 三子表共用一条 Type / Side / Market
// 筛选（谓词与 filtered-empty 判据取自 `@sigla/portfolio` 的 `projectAccountTwap`）。卡片复用交易页 TWAP 卡的
// 只读形态（无 Terminate）与 History 屏的 TWAP 历史 / 成交卡。
import { useState, type ReactElement } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  AccountTwapProjection,
  PortfolioTwapActiveRow,
  PortfolioTwapFillActivityRow,
  PortfolioTwapHistoryActivityRow,
} from "@sigla/portfolio";
import type { VaultTwapActivityRead } from "@sigla/vaults";

import { Segmented } from "../../../../../ui";
import {
  HISTORY_CARD_SHAPE,
  TradeCard,
  TwapHistoryCard,
} from "../../../../portfolio/activity/historyCards";
import { TwapCard } from "../../../../trade/positions/TwapCard";
import { FilteredCards, VaultCardsLoading } from "./vaultAccountLists";
import { rowId } from "./vaultAccountRows";

type TwapSub = "active" | "history" | "fills";

const TWAP_SUBS: readonly TwapSub[] = ["active", "history", "fills"];

function isTwapSub(value: string): value is TwapSub {
  return (TWAP_SUBS as readonly string[]).includes(value);
}

export function VaultTwapTab({
  filterBar,
  filterFingerprint,
  projection,
  read,
  isMarketsLoading,
  onClearFilters,
}: {
  filterBar: ReactElement;
  /** 筛选值指纹：变了就让卡片回到第一批。 */
  filterFingerprint: string;
  projection: AccountTwapProjection<
    PortfolioTwapActiveRow,
    PortfolioTwapHistoryActivityRow,
    PortfolioTwapFillActivityRow
  >;
  read: VaultTwapActivityRead;
  isMarketsLoading: boolean;
  onClearFilters: () => void;
}) {
  const { t } = useLingui();
  const [sub, setSub] = useState<TwapSub>("active");
  const subRead =
    sub === "active" ? read.active : sub === "history" ? read.history : read.sliceFills;

  function renderSub(): ReactElement {
    if (subRead.isLoading || isMarketsLoading) {
      return (
        <VaultCardsLoading
          shape={sub === "history" ? HISTORY_CARD_SHAPE.twapHistory : HISTORY_CARD_SHAPE.twapFills}
        />
      );
    }
    if (sub === "active") {
      return (
        <FilteredCards
          key={`active-${filterFingerprint}`}
          rows={projection.active.visibleRows}
          isFilteredEmpty={projection.active.isFilteredEmpty}
          emptyText={t`No active TWAP orders`}
          prefix="vault-twap-active"
          onClear={onClearFilters}
          keyOf={rowId}
          renderCard={(row, { last }) => (
            <TwapCard twap={row.twap} market={row.market} last={last} />
          )}
        />
      );
    }
    if (sub === "history") {
      return (
        <FilteredCards
          key={`history-${filterFingerprint}`}
          rows={projection.history.visibleRows}
          isFilteredEmpty={projection.history.isFilteredEmpty}
          emptyText={t`No TWAP history`}
          prefix="vault-twap-history"
          onClear={onClearFilters}
          keyOf={rowId}
          renderCard={(row, { first }) => <TwapHistoryCard row={row} first={first} />}
        />
      );
    }
    return (
      <FilteredCards
        key={`fills-${filterFingerprint}`}
        rows={projection.fills.visibleRows}
        isFilteredEmpty={projection.fills.isFilteredEmpty}
        emptyText={t`No TWAP fills`}
        prefix="vault-twap-fills"
        onClear={onClearFilters}
        keyOf={rowId}
        renderCard={(row, { first }) => <TradeCard row={row} first={first} />}
      />
    );
  }

  return (
    <View>
      {filterBar}
      <View className="mb-2">
        <Segmented
          small
          accessibilityRole="tab"
          testID="vault-twap-sub"
          value={sub}
          onChange={(value) => {
            if (isTwapSub(value)) setSub(value);
          }}
          options={[
            { value: "active", label: t`Active` },
            { value: "history", label: t`History` },
            { value: "fills", label: t`Fill History` },
          ]}
        />
      </View>
      {renderSub()}
    </View>
  );
}
