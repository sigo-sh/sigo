// Edit Order 面 body —— 纯 presentational，由 PerpOrderModifySheet 在挂单区的原生 sheet 内渲染
// （ADR-0233）。照设计稿 `screen-positions.jsx` OrderCard 的 Edit Order sheet 还原：
// 市场 + 方向/类型 tag ｜ Price / Size 两格同屏 ｜ Price / Size / Order Value 摘要 ｜ Confirm Changes。
//
// 面内只渲染可改的格（容器按 `canModifyOrderField` 交出 `inputs`）；摘要三行恒在。
// 摘要新值不是壳自己算的——取自内核计划器**将要提交的那份 body**，于是「摘要上看到的」与
// 「签名发出去的」逐字同源，tick / lot 规整也一并看得见。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { OpenOrderModifyField, Order } from "@sigla/perps";

import { Button, Field, FieldError, Row, Tag } from "../../../../ui";

export interface OrderModifyInput {
  readonly field: OpenOrderModifyField;
  readonly draft: string;
  readonly onChange: (text: string) => void;
}

/** 摘要一行：原值恒在；`next` 只在该格真的会变时给（草稿非法 / 未改 / noop 时为 undefined）。 */
export interface OrderModifySummaryValue {
  readonly current: string;
  readonly next: string | undefined;
}

export type OrderModifySummaryRow = OpenOrderModifyField | "value";

export function OrderModifySheet({
  order,
  marketName,
  inputs,
  summary,
  error,
  confirm,
}: {
  order: Order;
  marketName: string;
  inputs: ReadonlyArray<OrderModifyInput>;
  summary: Readonly<Record<OrderModifySummaryRow, OrderModifySummaryValue>>;
  /** 计划器拦截、门挡下或提交未确认时的行内说明；草稿一律保留供改正。 */
  error: string | null;
  confirm: {
    readonly disabled: boolean;
    readonly submitting: boolean;
    readonly onPress: () => void;
  };
}) {
  const { t } = useLingui();
  const label: Record<OrderModifySummaryRow, string> = {
    price: t`Price`,
    size: t`Size`,
    value: t`Order Value`,
  };
  const rows: ReadonlyArray<OrderModifySummaryRow> = ["price", "size", "value"];

  return (
    <View>
      <View className="-mt-1.5 mb-3.5 flex-row items-center gap-1.5">
        <Text className="text-label font-bold text-foreground">{marketName}</Text>
        {/* 方向 tag 与挂单卡同源（`directionLabel`，含 Close Long / Close Short），色按 isBuy。 */}
        <Tag tone={order.isBuy ? "up" : "down"}>{order.directionLabel}</Tag>
        <Tag>{order.orderType}</Tag>
      </View>

      {inputs.map(({ field, draft, onChange }, i) => (
        <Field
          key={field}
          className={i === inputs.length - 1 ? "mb-3.5" : "mb-2.5"}
          value={draft}
          onChangeText={onChange}
          onClear={() => onChange("")}
          // 提交期冻结：草稿一变，摘要就不再描述「已经签出去的那份 body」。
          editable={!confirm.submitting}
          inputMode="decimal"
          unit={field === "price" ? "USDC" : order.coin}
          label={label[field]}
          testID={`order-modify-input-${field}`}
        />
      ))}

      {/* 原值 → 规整后新值：改的是哪一格、从多少改到多少，签名前一眼看全。 */}
      <View className="mb-3 px-0.5">
        {rows.map((row) => {
          const { current, next } = summary[row];
          return (
            <Row
              key={row}
              size="sm"
              label={label[row]}
              value={
                next === undefined ? (
                  <Text testID={`order-modify-current-${row}`}>{current}</Text>
                ) : (
                  <>
                    <Text className="text-text-3" testID={`order-modify-current-${row}`}>
                      {current}
                    </Text>
                    <Text className="text-text-3"> → </Text>
                    <Text testID={`order-modify-next-${row}`}>{next}</Text>
                  </>
                )
              }
            />
          );
        })}
      </View>

      {error !== null && (
        <FieldError testID="order-modify-error" className="mb-2">
          {error}
        </FieldError>
      )}

      <Button
        loading={confirm.submitting}
        size="large"
        full
        disabled={confirm.disabled}
        onPress={confirm.onPress}
        testID="order-modify-confirm"
        accessibilityLabel={t`Confirm Changes`}
      >
        <Trans>Confirm Changes</Trans>
      </Button>
    </View>
  );
}
