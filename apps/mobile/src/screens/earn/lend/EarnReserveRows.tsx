// Explore › Earn 的 Supply / Borrow 紧凑行（SIGLA-1419，照 explore-earn.jsx `MeMarket`）：
// 分区标题 + 三列可点列头（Asset / APY / Your Supplied|Borrowed）+ 一行一资产。
// 排序：列头点击同列翻转、换列从升序起（同 web 列头语义，不照稿「换列从降序起」——属行为非视觉）；
// 分区标题右侧 `Chip` 打开 `Sort by` 选择 sheet（Earn 子 tab 自持，`onOpenSort`），保留全部排序键（LTV / Oracle /
// Liquidation / Interest / Total）。
// 整行点击 ⇒ `onOpenAsset`（Asset 详情 sheet，`EarnAssetSheet`）；行内只留四项摘要，其余字段与动作都在 sheet 里。
import { Pressable, Text, View } from "react-native";
import type { MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  EarnActionKind,
  EarnBorrowDisplayRow,
  EarnSupplyDisplayRow,
  EarnTableOrdering,
} from "@sigla/lending";
import { formatEarnOraclePrice, formatEarnRate } from "@sigla/lending/shell";
import { useHideBalances } from "@sigla/trade-settings";

import { currentSpotAssetLogoIdentity } from "../../../platform/asset-branding/identity";
import { maskBalance } from "../../../platform/format/maskPnl";
import { formatOfficialUsd } from "../../../platform/format/usd";
import { Chip, ChoiceSheet, Coin, SortHeader, toneClass } from "../../../ui";
import {
  BORROW_COLUMN_LABEL,
  nextOrdering,
  sortableColumns,
  SUPPLY_COLUMN_LABEL,
  type EarnSide,
} from "./earnReserveColumns";

/** 行内动作意图：kind 按账户模式已分派（Repay 在 PM 下是 `portfolioMarginRepay`）。 */
export interface EarnActionRequest {
  readonly kind: EarnActionKind;
  readonly token: number;
}

/** 行与 Asset sheet 共用的外部能力：token → 现货交易对 / logo 身份，签名门与动作资格口径。 */
export interface EarnReserveDeps {
  readonly tradeCoinFor: (token: number) => string | undefined;
  readonly tokenIdFor: (token: number) => string | undefined;
  /** 签名门（`useLendingWriteEntryAction().disabled` 取反）；逐行资格另由 `row.actions` 裁定。 */
  readonly actionsEnabled: boolean;
  /** 访客：sheet 内动作一律可点，点了只过签名门（拉起登录 sheet），不看逐行资格。 */
  readonly promptLogin: boolean;
  readonly repayKind: "repay" | "portfolioMarginRepay";
}

/** 该侧列头文案表（supply / borrow 两套列集）。 */
function columnLabels<Column extends string>(side: EarnSide): Record<Column, MessageDescriptor> {
  return (side === "supply" ? SUPPLY_COLUMN_LABEL : BORROW_COLUMN_LABEL) as Record<
    Column,
    MessageDescriptor
  >;
}

/** 三列列头对应的排序键：Asset / APY / 「我的数量」（supply = yourSupplied，borrow = yourBorrowed）。 */
const MINE_COLUMN = { supply: "yourSupplied", borrow: "yourBorrowed" } as const;

const APY_WIDTH_CLASS = "w-16";
const MINE_WIDTH_CLASS = "w-[118px]";

export function EarnSectionHeader<Column extends string>({
  side,
  columns,
  ordering,
  onOrderingChange,
  onOpenSort,
}: {
  readonly side: EarnSide;
  readonly columns: ReadonlyArray<Column>;
  readonly ordering: EarnTableOrdering<Column>;
  readonly onOrderingChange: (ordering: EarnTableOrdering<Column>) => void;
  /** 打开全部排序键的选择 sheet（持有者是 Earn 子 tab：列表行会被回收，sheet 不挂在行里）。 */
  readonly onOpenSort: () => void;
}) {
  const { t, i18n } = useLingui();
  const labels = columnLabels<Column>(side);
  const label = (column: Column) => i18n._(labels[column]);
  const title = side === "supply" ? t`Supply` : t`Borrow`;
  const sortLabel = t`Sort by`;
  // 三列列头各自固定的排序键；列集里没有（理论上不会）就不渲染该头。
  const heads: ReadonlyArray<{
    readonly column: Column;
    readonly testKey: string;
    readonly right: boolean;
    readonly widthClass?: string;
  }> = [
    { column: "asset" as Column, testKey: "asset", right: false },
    { column: "apy" as Column, testKey: "apy", right: true, widthClass: APY_WIDTH_CLASS },
    {
      column: MINE_COLUMN[side] as Column,
      testKey: "mine",
      right: true,
      widthClass: MINE_WIDTH_CLASS,
    },
  ];
  return (
    <View className="pb-1 pt-1">
      <View className="flex-row items-center justify-between px-1 pb-2.5">
        <Text accessibilityRole="header" className="text-title font-bold text-foreground">
          {title}
        </Text>
        <Chip
          testID={`earn-${side}-sort-trigger`}
          accessibilityLabel={`${sortLabel} ${label(ordering.key)}`}
          rightIcon="chevron-down"
          onPress={onOpenSort}
        >
          {label(ordering.key)}
        </Chip>
      </View>
      <View className="flex-row items-center px-1 pb-1.5">
        {heads.map(({ column, testKey, right, widthClass }) =>
          columns.includes(column) ? (
            <SortHeader
              key={testKey}
              testID={`earn-${side}-head-${testKey}`}
              label={label(column)}
              direction={ordering.key === column ? ordering.direction : null}
              onPress={() => onOrderingChange(nextOrdering(ordering, column))}
              align={right ? "end" : "start"}
              className={widthClass ?? "flex-1"}
            />
          ) : null,
        )}
      </View>
    </View>
  );
}

/** `Sort by` 选择 sheet 的 body（全部可排序键）；选中即交出新排序，关不关归持有者。 */
export function EarnSortChoices<Column extends string>({
  side,
  columns,
  ordering,
  onSelect,
}: {
  readonly side: EarnSide;
  readonly columns: ReadonlyArray<Column>;
  readonly ordering: EarnTableOrdering<Column>;
  readonly onSelect: (ordering: EarnTableOrdering<Column>) => void;
}) {
  const { t, i18n } = useLingui();
  const labels = columnLabels<Column>(side);
  return (
    <ChoiceSheet
      title={t`Sort by`}
      testID={`earn-${side}-sort`}
      options={sortableColumns(columns).map((column) => ({
        value: column,
        label: i18n._(labels[column]),
      }))}
      value={ordering.key}
      onSelect={(column) => onSelect(nextOrdering(ordering, column))}
    />
  );
}

function ReserveRowFrame({
  testID,
  row,
  subline,
  mine,
  deps,
  onPress,
}: {
  readonly testID: string;
  readonly row: {
    readonly token: number;
    readonly asset: string;
    readonly apy: BigNumber;
  };
  readonly subline: string;
  /** 我的数量（含截断数量串）+ USD 值；`undefined` / 0 ⇒ 占位 `—`。 */
  readonly mine: {
    readonly quantity: BigNumber | undefined;
    readonly quantityText: string | undefined;
    readonly usd: BigNumber | undefined;
  };
  readonly deps: EarnReserveDeps;
  readonly onPress: () => void;
}) {
  const hideBalances = useHideBalances();
  const tokenId = deps.tokenIdFor(row.token);
  const quantity =
    mine.quantity !== undefined && mine.quantity.isGreaterThan(0) ? mine.quantity : undefined;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={row.asset}
      onPress={onPress}
      className="flex-row items-center border-t border-hair px-1 py-[11px]"
    >
      <Coin
        sym={row.asset}
        size={30}
        identity={tokenId === undefined ? undefined : currentSpotAssetLogoIdentity(tokenId)}
      />
      <View className="ml-2.5 min-w-0 flex-1">
        <Text className="text-title font-bold text-foreground">{row.asset}</Text>
        <Text testID={`${testID}-subline`} className="mt-px text-label text-muted-foreground">
          {subline}
        </Text>
      </View>
      <Text
        testID={`${testID}-apy`}
        className={`${APY_WIDTH_CLASS} text-right font-mono-bold text-body ${toneClass("long")}`}
      >
        {formatEarnRate(row.apy)}
      </Text>
      <View className={`${MINE_WIDTH_CLASS} items-end`}>
        {quantity !== undefined ? (
          <>
            <Text
              numberOfLines={1}
              testID={`${testID}-mine`}
              className="font-mono-bold text-body text-foreground"
            >
              {maskBalance(mine.quantityText ?? "", hideBalances)}
            </Text>
            <Text
              numberOfLines={1}
              testID={`${testID}-usd`}
              className="mt-px font-mono text-label text-muted-foreground"
            >
              {maskBalance(formatOfficialUsd(mine.usd), hideBalances)}
            </Text>
          </>
        ) : (
          <Text testID={`${testID}-mine`} className="font-mono text-body text-muted-foreground">
            —
          </Text>
        )}
      </View>
    </Pressable>
  );
}

export function SupplyReserveRow({
  row,
  deps,
  onPress,
}: {
  readonly row: EarnSupplyDisplayRow;
  readonly deps: EarnReserveDeps;
  readonly onPress: () => void;
}) {
  const { t, i18n } = useLingui();
  const subline =
    row.role === "quote"
      ? t`Not collateral`
      : `${i18n._(SUPPLY_COLUMN_LABEL.ltv)} ${formatEarnRate(row.ltv)}`;
  return (
    <ReserveRowFrame
      testID={`earn-supply-${String(row.token)}`}
      row={row}
      subline={subline}
      mine={{
        quantity: row.yourSupplied,
        quantityText: row.quantityText.yourSuppliedAmount,
        usd: row.yourSuppliedUsd,
      }}
      deps={deps}
      onPress={onPress}
    />
  );
}

export function BorrowReserveRow({
  row,
  deps,
  onPress,
}: {
  readonly row: EarnBorrowDisplayRow;
  readonly deps: EarnReserveDeps;
  readonly onPress: () => void;
}) {
  return (
    <ReserveRowFrame
      testID={`earn-borrow-${String(row.token)}`}
      row={row}
      subline={formatEarnOraclePrice(row.oraclePrice)}
      mine={{
        quantity: row.yourBorrowed,
        quantityText: row.quantityText.yourBorrowedAmount,
        usd: row.yourBorrowedUsd,
      }}
      deps={deps}
      onPress={onPress}
    />
  );
}
