// Earn 写动作 sheet 的纯视觉 body（SIGLA-1048）——Supply / Withdraw / Borrow / Repay 四个 borrowLend 动作同构：
// 资产 chip 行 → 金额框（右 MAX）→ 信息行 → 结果行 → 确认。版式按设计稿 explore-earn.jsx 的
// `MeActionSheet`（chip 选资产 + FloatField + MAX），字段与校验按 web 四个 Dialog（设计稿的 Segmented 切动作
// 与「→ 之后」预估行 web 都没有，不画）。数据装配与提交在 `EarnLendingSheets.tsx`，本件不碰业务。
import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button, Callout, Chip, Coin, Field, Row, SheetHeader } from "../../../ui";
import type { WriteNotice } from "../../trade/useWriteBlockNotice";
import { WriteResultRow } from "../../trade/WriteResultRow";

export interface EarnAssetChipGroup {
  readonly key: string;
  /** 组名（Supply 的 Supply to Earn / Supply to Borrow）；单组不出组名。 */
  readonly label?: string;
  readonly options: ReadonlyArray<{ readonly token: number; readonly asset: string }>;
}

export interface EarnInfoRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

/** 资产选择：分组 chip 行。 */
export interface EarnAssetPicker {
  readonly groups: ReadonlyArray<EarnAssetChipGroup>;
  readonly selected: number;
  readonly onSelect: (token: number) => void;
}

/** 金额框：浮动 label + 右侧单位与 MAX。 */
export interface EarnAmountField {
  readonly label: string;
  readonly asset: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  /** 无可用额（unknown / 0）⇒ undefined，MAX 置灰。 */
  readonly onMax: (() => void) | undefined;
}

/** 提交区：sheet 内结果行（留面的回执 / 门挡下提示）+ 确认键。 */
export interface EarnSubmitArea {
  readonly notice: WriteNotice | null;
  readonly pending: boolean;
  /**
   * 账户级写后回读挡板：上一笔已受理但余额没刷新成功（关面重开仍在），提交被挡住；给出说明 + Retry。
   * 缺省 = 未挡住。
   */
  readonly refreshBlocked?: { readonly onRetry: () => void };
  readonly confirm: {
    readonly label: string;
    readonly disabled: boolean;
    readonly onPress: () => void;
  };
}

interface EarnAmountSheetViewProps {
  /** 锚点前缀：`${testID}-sheet` / `-asset-<token>` / `-amount` / `-max` / `-<row.key>` / `-confirm`。 */
  readonly testID: string;
  readonly title: string;
  readonly description?: string;
  readonly picker: EarnAssetPicker;
  readonly field: EarnAmountField;
  readonly infoRows: ReadonlyArray<EarnInfoRow>;
  /** 信息行下的说明句（Withdraw Collateral 的「先还款才能取」）。 */
  readonly note?: string;
  readonly submit: EarnSubmitArea;
}

export function EarnAmountSheetView({
  testID,
  title,
  description,
  picker,
  field,
  infoRows,
  note,
  submit,
}: EarnAmountSheetViewProps) {
  const { t } = useLingui();
  const { pending } = submit;
  const maxEnabled = field.onMax !== undefined && !pending;
  return (
    <EarnSheetFrame testID={testID} title={title}>
      {description !== undefined && (
        <Text className="font-normal text-body leading-relaxed text-muted-foreground">
          {description}
        </Text>
      )}
      {picker.groups.map((group) => (
        <View key={group.key} testID={`${testID}-group-${group.key}`} className="gap-2">
          {group.label !== undefined && (
            <Text className="text-label font-semibold text-muted-foreground">{group.label}</Text>
          )}
          <EarnAssetChipRow
            testID={testID}
            options={group.options}
            selected={picker.selected}
            pending={pending}
            onSelect={picker.onSelect}
          />
        </View>
      ))}
      <Field
        testID={`${testID}-amount`}
        label={field.label}
        value={field.value}
        onChangeText={field.onChange}
        editable={!pending}
        inputMode="decimal"
        keyboardType="decimal-pad"
        right={
          <View className="flex-row items-center gap-2">
            <Text className="text-body font-bold text-foreground">{field.asset}</Text>
            <Button
              testID={`${testID}-max`}
              variant="link"
              size="regular"
              disabled={!maxEnabled}
              onPress={field.onMax}
            >
              {t`MAX`}
            </Button>
          </View>
        }
      />
      {infoRows.length > 0 && (
        <View className="px-[2px]">
          {infoRows.map((row) => (
            <Row
              key={row.key}
              size="sm"
              label={row.label}
              value={row.value}
              testID={`${testID}-${row.key}`}
            />
          ))}
        </View>
      )}
      {note !== undefined && (
        <Text className="font-normal text-label leading-relaxed text-muted-foreground">{note}</Text>
      )}
      <WriteResultRow notice={submit.notice} testIDPrefix={`${testID}-feedback`} />
      {submit.refreshBlocked !== undefined && (
        <RefreshBlockedCallout
          testID={`${testID}-refresh-blocked`}
          pending={pending}
          onRetry={submit.refreshBlocked.onRetry}
        />
      )}
      <Button
        testID={`${testID}-confirm`}
        size="large"
        full
        loading={pending}
        disabled={submit.confirm.disabled}
        onPress={submit.confirm.onPress}
      >
        {submit.confirm.label}
      </Button>
    </EarnSheetFrame>
  );
}

function RefreshBlockedCallout({
  testID,
  pending,
  onRetry,
}: {
  readonly testID: string;
  readonly pending: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  return (
    <Callout
      tone="warning"
      testID={testID}
      action={{ label: t`Retry`, onPress: onRetry, loading: pending, testID: `${testID}-retry` }}
    >
      {t`Balances could not be refreshed and may be out of date.`}
    </Callout>
  );
}

/** 资产 chip 单行横滚，贴边出血（-mx-5 抵消外层 px-5）。候选至多是 Earn 的 reserve 个位数，不需要虚拟化。 */
function EarnAssetChipRow({
  testID,
  options,
  selected,
  pending,
  onSelect,
}: {
  readonly testID: string;
  readonly options: EarnAssetChipGroup["options"];
  readonly selected: number;
  readonly pending: boolean;
  readonly onSelect: (token: number) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="-mx-5"
      contentContainerClassName="gap-1.5 px-5"
    >
      {/* react-doctor-disable-next-line rn-no-scrollview-mapped-list -- 有界 reserve chip 行（个位数），不是数据列表，虚拟化无收益（同 MarketListControls 先例） */}
      {options.map((option) => (
        <Chip
          key={option.token}
          testID={`${testID}-asset-${String(option.token)}`}
          on={option.token === selected}
          media={<Coin sym={option.asset} size={22} />}
          onPress={() => {
            if (!pending && option.token !== selected) onSelect(option.token);
          }}
        >
          {option.asset}
        </Chip>
      ))}
    </ScrollView>
  );
}

/** sheet 外壳：标题 + 左右留白；PM 卖币还款不走上面的金额版式，但共用这一层。 */
export function EarnSheetFrame({
  testID,
  title,
  children,
}: {
  readonly testID: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <View testID={`${testID}-sheet`}>
      <SheetHeader title={title} titleTestID={`${testID}-title`} />
      <View className="gap-3.5 px-5 pb-2">{children}</View>
    </View>
  );
}
