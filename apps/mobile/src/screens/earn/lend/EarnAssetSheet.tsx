// Explore › Earn 的 Asset 详情 sheet（SIGLA-1419，照 explore-earn.jsx `MeAssetSheet`）——点 Supply / Borrow
// 紧凑行弹出：原大卡的全部字段（列集即 `projectEarnTables` 的 `columns`，Portfolio Margin 已隐藏利息列）
// + 底部两枚动作按钮（Supply/Withdraw 或 Borrow/Repay）。spot 市场链接落在标题上（BASE/USDC 现货市场存在才可点，
// USDC 自身恒不可点，同官方）。N/A 的说明（Quote 的 LTV / Collateral 的利息）稿式内联在该行下方，
// 不再叠一层 InfoSheet。
//
// sheet 归 Earn 子 tab 持有（ADR-0233，`EarnTab` 的 `useSheetWith`），行数据随权威读回实时重算（`useEarnTables`，与
// Earn 子 tab 同参、React Query 去重），不吃打开那一刻的快照；行消失（reserve 下线）显示说明。
// 出口（点动作 / 点市场名）只交给持有者 `onExit`：持有者在原生关闭完成后再过签名门开写动作 sheet / 进现货交易页，
// 不与关闭动画抢。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  BorrowTableColumn,
  EarnBorrowDisplayRow,
  EarnSupplyDisplayRow,
  SupplyTableColumn,
} from "@sigla/lending";
import {
  EARN_NOT_APPLICABLE,
  earnBorrowDisplayRows,
  earnSupplyDisplayRows,
  formatEarnLiquidationPrice,
  formatEarnOraclePrice,
  formatEarnRate,
} from "@sigla/lending/shell";
import { useHideBalances } from "@sigla/trade-settings";

import { currentSpotAssetLogoIdentity } from "../../../platform/asset-branding/identity";
import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { maskBalance } from "../../../platform/format/maskPnl";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Coin, Row, type RowTone } from "../../../ui";
import { disabledReasonMessage } from "./earnActionCopy";
import { EarnActionButton } from "./EarnOverview";
import {
  BORROW_COLUMN_LABEL,
  fieldColumns,
  SUPPLY_COLUMN_LABEL,
  type EarnSide,
  type FieldColumn,
} from "./earnReserveColumns";
import type { EarnActionRequest, EarnReserveDeps } from "./EarnReserveRows";
import { useEarnTables } from "./useEarnTables";

/** Asset sheet 的出口：开写动作 / 进现货市场（关闭完成后由持有者执行）。 */
export type EarnAssetExit =
  | { readonly kind: "action"; readonly request: EarnActionRequest }
  | { readonly kind: "openMarket"; readonly pair: string };

/** Asset sheet 的主体：哪一侧的哪个 token（打开时冻结，行数据现读）。 */
export interface EarnAssetSubject {
  readonly side: EarnSide;
  readonly token: number;
}

interface AssetField {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly tone?: RowTone;
  /** N/A 的说明：给了就在该行下方内联展示。 */
  readonly hint?: string;
}

function AssetFields({
  fields,
  testID,
}: {
  readonly fields: ReadonlyArray<AssetField>;
  readonly testID: string;
}) {
  return (
    <View className="px-[22px]">
      {fields.map(({ hint, ...field }) => (
        <View key={field.key}>
          <Row
            size="sm"
            label={field.label}
            value={field.value}
            tone={field.tone}
            testID={`${testID}-${field.key}`}
          />
          {hint !== undefined && (
            <Text
              testID={`${testID}-${field.key}-hint`}
              className="pb-1.5 pt-0.5 text-label leading-[18px] text-muted-foreground"
            >
              {hint}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

function useSupplyFields(
  row: EarnSupplyDisplayRow,
  columns: ReadonlyArray<SupplyTableColumn>,
): AssetField[] {
  const { t, i18n } = useLingui();
  const hideBalances = useHideBalances();
  const field = (column: FieldColumn<SupplyTableColumn>): AssetField => {
    const label = i18n._(SUPPLY_COLUMN_LABEL[column]);
    switch (column) {
      case "ltv":
        return row.role === "quote"
          ? {
              key: column,
              label,
              value: EARN_NOT_APPLICABLE,
              hint: t`This asset is only borrowable`,
            }
          : { key: column, label, value: formatEarnRate(row.ltv) };
      case "apy":
        return { key: column, label, value: formatEarnRate(row.apy), tone: "long" };
      case "oraclePrice":
        return { key: column, label, value: formatEarnOraclePrice(row.oraclePrice) };
      case "liquidationPrice":
        return {
          key: column,
          label,
          value: formatEarnLiquidationPrice(row.liquidationPrice, row.szDecimals),
        };
      case "yourSupplied":
        return {
          key: column,
          label,
          // 未到时数量串是 `--`，不是「真有值」，不遮。
          value: maskBalance(
            row.quantityText.yourSupplied,
            hideBalances && row.yourSupplied !== undefined,
          ),
        };
      case "yourInterestEarned":
        return row.quantityText.yourInterestEarned === undefined
          ? {
              key: column,
              label,
              value: EARN_NOT_APPLICABLE,
              hint: t`This asset does not earn interest`,
            }
          : {
              key: column,
              label,
              value: maskBalance(
                row.quantityText.yourInterestEarned,
                hideBalances && row.yourInterestEarned !== undefined,
              ),
            };
      // Total Supplied 是全市场公开量，非个人余额，不入 Hide balances 辖域。
      case "totalSupplied":
        return { key: column, label, value: row.quantityText.totalSupplied };
    }
  };
  return fieldColumns(columns).map(field);
}

function useBorrowFields(
  row: EarnBorrowDisplayRow,
  columns: ReadonlyArray<BorrowTableColumn>,
): AssetField[] {
  const { i18n } = useLingui();
  const hideBalances = useHideBalances();
  const field = (column: FieldColumn<BorrowTableColumn>): AssetField => {
    const label = i18n._(BORROW_COLUMN_LABEL[column]);
    switch (column) {
      // Quote Reserve 不贡献可借额度，官方纯 N/A（无说明）。
      case "ltv":
        return {
          key: column,
          label,
          value: row.role === "quote" ? EARN_NOT_APPLICABLE : formatEarnRate(row.ltv),
        };
      case "apy":
        return { key: column, label, value: formatEarnRate(row.apy), tone: "long" };
      case "oraclePrice":
        return { key: column, label, value: formatEarnOraclePrice(row.oraclePrice) };
      case "yourBorrowed":
        return {
          key: column,
          label,
          // 未到时数量串是 `--`，不是「真有值」，不遮。
          value: maskBalance(
            row.quantityText.yourBorrowed,
            hideBalances && row.yourBorrowed !== undefined,
          ),
        };
      case "yourInterestOwed":
        return {
          key: column,
          label,
          value: maskBalance(
            row.quantityText.yourInterestOwed,
            hideBalances && row.yourInterestOwed !== undefined,
          ),
        };
      // Total Borrowed 是全市场公开量，非个人余额，不入 Hide balances 辖域。
      case "totalBorrowed":
        return { key: column, label, value: row.quantityText.totalBorrowed };
    }
  };
  return fieldColumns(columns).map(field);
}

/** sheet 标题：Coin + 资产名；有现货市场则整体可点（关 sheet 后进现货交易页）。 */
function AssetSheetTitle({
  side,
  row,
  deps,
  onExit,
}: {
  readonly side: EarnSide;
  readonly row: { readonly token: number; readonly asset: string };
  readonly deps: EarnReserveDeps;
  readonly onExit: (exit: EarnAssetExit) => void;
}) {
  const { i18n } = useLingui();
  const tokenId = deps.tokenIdFor(row.token);
  const pair = deps.tradeCoinFor(row.token);
  const testID = `earn-${side}-asset-${String(row.token)}`;
  const coin = (
    <Coin
      sym={row.asset}
      size={26}
      identity={tokenId === undefined ? undefined : currentSpotAssetLogoIdentity(tokenId)}
    />
  );
  return (
    <View className="flex-row items-center gap-2.5 px-5 pb-2 pt-3">
      {coin}
      {pair === undefined ? (
        <Text
          testID={testID}
          accessibilityRole="header"
          className="text-title font-bold text-foreground"
        >
          {row.asset}
        </Text>
      ) : (
        <Pressable
          testID={testID}
          accessibilityRole="link"
          accessibilityLabel={i18n._(msg({ message: `Trade ${ph({ pair })}` }))}
          hitSlop={8}
          onPress={() => onExit({ kind: "openMarket", pair })}
        >
          <Text className="text-title font-bold text-long">{row.asset}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** 动作按钮：交出动作意图，持有者收起本 sheet 后再过签名门开写动作 sheet。 */
function SheetActions({
  primary,
  secondary,
  onExit,
}: {
  readonly primary: ActionSpec;
  readonly secondary: ActionSpec;
  readonly onExit: (exit: EarnAssetExit) => void;
}) {
  return (
    <View className="mt-3 flex-row gap-2.5 px-5">
      {[primary, secondary].map((action, index) => (
        <View key={action.testID} className="flex-1">
          <EarnActionButton
            label={action.label}
            testID={action.testID}
            enabled={action.enabled}
            reason={action.reason}
            onPress={() => onExit({ kind: "action", request: action.request })}
            primary={index === 0}
          />
        </View>
      ))}
    </View>
  );
}

interface ActionSpec {
  readonly label: string;
  readonly testID: string;
  readonly enabled: boolean;
  readonly reason: ReturnType<typeof disabledReasonMessage>;
  readonly request: EarnActionRequest;
}

function SupplyAssetBody({
  row,
  columns,
  deps,
  onExit,
}: {
  readonly row: EarnSupplyDisplayRow;
  readonly columns: ReadonlyArray<SupplyTableColumn>;
  readonly deps: EarnReserveDeps;
  readonly onExit: (exit: EarnAssetExit) => void;
}) {
  const { t } = useLingui();
  const fields = useSupplyFields(row, columns);
  const token = String(row.token);
  return (
    <>
      <AssetFields fields={fields} testID={`earn-supply-${token}`} />
      <SheetActions
        onExit={onExit}
        primary={{
          label: t`Supply`,
          testID: `supply-action-${token}`,
          enabled: deps.promptLogin || (deps.actionsEnabled && row.actions.supply.enabled),
          reason: disabledReasonMessage(row.disabledReason.supply),
          request: { kind: "supply", token: row.supplyIntent.token },
        }}
        secondary={{
          label: t`Withdraw`,
          testID: `withdraw-action-${token}`,
          enabled: deps.promptLogin || (deps.actionsEnabled && row.actions.withdraw.enabled),
          reason: disabledReasonMessage(row.disabledReason.withdraw),
          request: { kind: "withdraw", token: row.withdrawIntent.token },
        }}
      />
    </>
  );
}

function BorrowAssetBody({
  row,
  columns,
  deps,
  onExit,
}: {
  readonly row: EarnBorrowDisplayRow;
  readonly columns: ReadonlyArray<BorrowTableColumn>;
  readonly deps: EarnReserveDeps;
  readonly onExit: (exit: EarnAssetExit) => void;
}) {
  const { t } = useLingui();
  const fields = useBorrowFields(row, columns);
  const token = String(row.token);
  return (
    <>
      <AssetFields fields={fields} testID={`earn-borrow-${token}`} />
      <SheetActions
        onExit={onExit}
        primary={{
          label: t`Borrow`,
          testID: `borrow-action-${token}`,
          enabled: deps.promptLogin || (deps.actionsEnabled && row.actions.borrow.enabled),
          reason: disabledReasonMessage(row.disabledReason.borrow),
          request: { kind: "borrow", token: row.token },
        }}
        secondary={{
          label: t`Repay`,
          testID: `repay-action-${token}`,
          enabled: deps.promptLogin || (deps.actionsEnabled && row.actions.repay.enabled),
          reason: disabledReasonMessage(row.disabledReason.repay),
          request: { kind: deps.repayKind, token: row.token },
        }}
      />
    </>
  );
}

export function EarnAssetSheet({
  subject,
  deps,
  onExit,
}: {
  readonly subject: EarnAssetSubject;
  readonly deps: EarnReserveDeps;
  readonly onExit: (exit: EarnAssetExit) => void;
}) {
  const { side, token } = subject;
  const { t } = useLingui();
  const address = useAuthedAddress();
  const { tables } = useEarnTables(address, useScreenDemand());
  // 展示行（数量串 + 禁用原因）与 Earn 子 tab 同一读模型；只取本 sheet 那一侧。
  const supplyRows = earnSupplyDisplayRows(side === "supply" ? (tables?.supply.rows ?? []) : []);
  const borrowRows = earnBorrowDisplayRows(side === "borrow" ? (tables?.borrow.rows ?? []) : []);
  const supplyRow = supplyRows.find((r) => r.token === token);
  const borrowRow = borrowRows.find((r) => r.token === token);

  if (tables === undefined) return null;
  // 行消失（reserve 下线）：不在读回途中静默关 sheet，给一句说明，用户自行下滑关闭。
  if (supplyRow === undefined && borrowRow === undefined) {
    return (
      <Text
        testID={`earn-${side}-asset-gone`}
        className="px-5 py-10 text-center text-body text-muted-foreground"
      >
        {t`No assets available`}
      </Text>
    );
  }
  return (
    <View testID={`earn-${side}-asset-sheet`} className="pb-4">
      {supplyRow !== undefined && (
        <>
          <AssetSheetTitle side={side} row={supplyRow} deps={deps} onExit={onExit} />
          <SupplyAssetBody
            row={supplyRow}
            columns={tables.supply.columns}
            deps={deps}
            onExit={onExit}
          />
        </>
      )}
      {borrowRow !== undefined && (
        <>
          <AssetSheetTitle side={side} row={borrowRow} deps={deps} onExit={onExit} />
          <BorrowAssetBody
            row={borrowRow}
            columns={tables.borrow.columns}
            deps={deps}
            onExit={onExit}
          />
        </>
      )}
    </View>
  );
}
