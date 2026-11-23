// vault Account State 各 tab 共用的列表件（SIGLA-989）：分批渲染、「筛没了 / 本来就空 / 卡片」三态、加载骨架。
import { useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { Button } from "../../../../../ui";
import {
  HistoryCardListSkeleton,
  type HistoryCardShape,
} from "../../../../portfolio/activity/historyCards";
import { FilteredEmptyNote } from "../../../../portfolio/activity/HistoryTableState";

/** 每批渲染的卡数。 */
export const VAULT_ACCOUNT_PAGE_SIZE = 20;

export function EmptyNote({ text, testID }: { text: string; testID?: string }) {
  return (
    <Text testID={testID} className="font-normal py-10 text-center text-body text-text-3">
      {text}
    </Text>
  );
}

/** 卡在列表里的位置：History 卡画顶分隔线（首卡不画），交易页卡画底分隔线（末卡不画）。 */
export interface CardEdge {
  readonly first: boolean;
  readonly last: boolean;
}

/** 卡片分批：先渲一批，「Show more」逐批追加。父级按 tab + 筛选给 `key`，换表即回到第一批。 */
export function PagedCards<T>({
  rows,
  keyOf,
  renderCard,
  testID,
}: {
  rows: ReadonlyArray<T>;
  keyOf: (row: T) => string;
  renderCard: (row: T, edge: CardEdge) => ReactElement;
  testID: string;
}) {
  const { i18n } = useLingui();
  const [limit, setLimit] = useState(VAULT_ACCOUNT_PAGE_SIZE);
  const shown = rows.slice(0, limit);
  const remaining = rows.length - shown.length;
  return (
    <View testID={testID}>
      {shown.map((row, index) => (
        <View key={keyOf(row)}>
          {renderCard(row, { first: index === 0, last: index === shown.length - 1 })}
        </View>
      ))}
      {remaining > 0 && (
        <Button
          testID={`${testID}-more`}
          variant="secondary"
          size="regular"
          full
          onPress={() => setLimit((current) => current + VAULT_ACCOUNT_PAGE_SIZE)}
          className="mt-1"
        >
          {i18n._(msg({ message: `Show more (${ph({ remaining })})` }))}
        </Button>
      )}
    </View>
  );
}

/** 一张筛选表的「筛没了 / 本来就空 / 卡片」三态。 */
export function FilteredCards<T>({
  rows,
  isFilteredEmpty,
  emptyText,
  prefix,
  onClear,
  keyOf,
  renderCard,
}: {
  rows: ReadonlyArray<T>;
  isFilteredEmpty: boolean;
  emptyText: string;
  prefix: string;
  onClear: () => void;
  keyOf: (row: T) => string;
  renderCard: (row: T, edge: CardEdge) => ReactElement;
}) {
  const { t } = useLingui();
  if (isFilteredEmpty) {
    return (
      <FilteredEmptyNote
        prefix={prefix}
        text={t`No records match these filters`}
        onClear={onClear}
      />
    );
  }
  if (rows.length === 0) return <EmptyNote text={emptyText} testID={`${prefix}-empty`} />;
  return <PagedCards rows={rows} keyOf={keyOf} renderCard={renderCard} testID={`${prefix}-list`} />;
}

export function VaultCardsLoading({ shape }: { shape: HistoryCardShape }) {
  const { t } = useLingui();
  return <HistoryCardListSkeleton {...shape} label={t`Loading…`} testID="vault-account-loading" />;
}
