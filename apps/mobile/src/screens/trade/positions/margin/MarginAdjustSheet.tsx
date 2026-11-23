// 逐仓调整保证金 sheet body（mobile-margin-adjust）—— 渲染 @sigla/perps 的逐仓保证金票，由
// PositionMarginAdjustSheet 在持仓面板的原生 sheet 内渲染（ADR-0233）。
//
// 加/减双 tab（LineTabs 下划线）→ 金额输入/滑块联动 → 看「持仓保证金」「预估强平价」现值→新值 → 一点确认。
// 上限、预览、可提交裁决与写动作全在票（useAdjustMarginAction，两壳同源）；mark 由 sheet 打开时快照冻结
// （编辑期不跟价）。回执由内核分类（ADR-0311），本组件经 `useWriteReceiptPresenter`（sheet 面）呈现：受理 ⇒
// 请持有者关 sheet、toast 在 sheet 退场后露面；被拒 / 未发出 ⇒ 结果行留在 sheet 内可改可重提；结果不明 ⇒
// 结果行 + 票锁提交（同一 delta 不发第二遍）。触觉按 finality。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useAdjustMarginAction,
  type MarginAdjustTab,
  type PerpMarket,
  type Position,
} from "@sigla/perps";
import { formatMarginAdjustFeedback } from "@sigla/perps/shell";
import { formatCapacityQuote, formatOfficialQuote } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  Button,
  Field,
  FieldError,
  LineTabs,
  PercentSlider,
  Row,
  toneClass,
  type RowTone,
} from "../../../../ui";
import { useWriteReceiptPresenter } from "../../useWriteReceiptPresenter";
import { WriteResultRow } from "../../WriteResultRow";

const onlyDecimal = (text: string) => text.replace(/[^0-9.]/g, "");

/** 现值 → 新值行：有新值时现值弱化、新值按 `afterTone` 着色；没新值只印现值。 */
function DeltaRow({
  label,
  before,
  after,
  afterTone,
}: {
  label: string;
  before: string;
  after: string | undefined;
  afterTone?: RowTone;
}) {
  return (
    <Row
      mono={false}
      label={label}
      tone={after === undefined ? undefined : afterTone}
      value={
        after === undefined ? (
          before
        ) : (
          <>
            <Text className="text-text-3">{`${before} → `}</Text>
            {after}
          </>
        )
      }
    />
  );
}

export function MarginAdjustSheet({
  position,
  market,
  markPrice,
  maxAddable,
  collateralSymbol,
  onDismiss,
}: {
  position: Position;
  market: PerpMarket;
  /** 点击瞬间 mark 快照（导航 param，不可变）；缺省时上限 0、预览禁用、提交禁用（同 web）。 */
  markPrice: string | undefined;
  /** 加保证金上限（SIGLA-1311 按账户 abstraction × dex 抵押币四分支裁决）；输入未齐时 undefined（按 0）。 */
  maxAddable: BigNumber | undefined;
  /** 该市场所属 dex 的抵押币符号；未就绪时按 USDC 兜底（历史口径，HIP-3 非 USDC 抵押市场极少数）。 */
  collateralSymbol: string | undefined;
  /** 已受理：请持有者关闭 sheet。 */
  onDismiss: () => void;
}) {
  const colors = useThemeColors();
  const { t, i18n } = useLingui();
  const unit = collateralSymbol ?? "USDC";
  const isLong = position.isLong;
  const { fields, dispatch, action } = useAdjustMarginAction({
    target: { position, market },
    markPrice,
    maxAddable,
  });
  const { tab, amount, max, percent, preview } = fields;
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });

  const onConfirm = () => {
    presenter.clear();
    void action.run().then((outcome) => {
      if (!outcome.ran) {
        presenter.presentBlocked(outcome.reason);
        return;
      }
      const receipt = outcome.result;
      if (presenter.present(receipt, formatMarginAdjustFeedback(receipt, i18n)) === "close") {
        onDismiss();
      }
    });
  };

  const isAdd = tab === "add";
  // 切 tab 清金额由票内化；输入前先剥非数字字符（RN TextInput）。
  const onSwitchTab = (next: MarginAdjustTab) => dispatch({ type: "setTab", tab: next });
  const setAmount = (raw: string) => dispatch({ type: "setAmount", amount: raw });
  const setPercent = (next: number) => dispatch({ type: "setPercent", percent: next });

  const liqStr = position.liquidationPrice
    ? market.formatOfficialPriceFormatted(position.liquidationPrice)
    : "—";
  // liq 改善（更安全）绿、恶化红；HL liq 为 null（无现值可比）时中性。
  const liqTone: RowTone | undefined =
    preview && position.liquidationPrice
      ? preview.newLiquidationPrice.lt(position.liquidationPrice) === isLong
        ? "long"
        : "short"
      : undefined;

  return (
    <View>
      <Text className="mb-3.5 text-body font-semibold">
        <Text className="text-foreground">{market.displayName}</Text>
        <Text className="text-text-3"> · </Text>
        <Text className="text-muted-foreground">{t`Isolated`}</Text>
        <Text className="text-text-3"> · </Text>
        <Text className={toneClass(isLong ? "long" : "short")}>{isLong ? t`Long` : t`Short`}</Text>
        <Text className="text-text-3"> · </Text>
        <Text className="text-foreground">{`${position.leverage}×`}</Text>
      </Text>

      <View className="mb-1">
        <DeltaRow
          label={t`Position margin`}
          // 现值/新值并排比对，必须同向：都是持仓保证金这一个量的镜像展示
          //（新值是调整后的结果值，不是进 wire 的 delta），反向会让肉眼看到的差额少一分。
          before={`${formatOfficialQuote(position.marginUsed)} ${unit}`}
          after={preview ? `${formatOfficialQuote(preview.newMargin)} ${unit}` : undefined}
        />
        <DeltaRow
          label={t`Est. liquidation price`}
          before={liqStr}
          after={
            preview ? market.formatOfficialPriceFormatted(preview.newLiquidationPrice) : undefined
          }
          afterTone={liqTone}
        />
      </View>

      <View className="my-3">
        <MarginTabs value={tab} onChange={onSwitchTab} />
      </View>

      <Field
        className="mb-3"
        label={t`Enter amount`}
        value={amount}
        onChangeText={(raw) => setAmount(onlyDecimal(raw))}
        onClear={() => setAmount("")}
        inputMode="decimal"
        unit={unit}
      />

      <View className="mb-1">
        <PercentSlider
          value={Math.round(percent)}
          onChange={setPercent}
          color={colors.foreground}
        />
      </View>

      <View className="mb-3 mt-2 flex-row items-center justify-between">
        <Text className="text-label font-medium text-muted-foreground">
          {isAdd ? t`Maximum addable` : t`Maximum removable`}
        </Text>
        <Pressable onPress={() => setPercent(100)}>
          <Text className="font-mono-semibold text-label text-foreground">
            {formatCapacityQuote(max)} <Text className="font-normal text-text-3">{unit}</Text>
          </Text>
        </Pressable>
      </View>

      {fields.overMax ? (
        <FieldError className="mb-2">
          <Trans>Amount exceeds the maximum</Trans>
        </FieldError>
      ) : null}

      <WriteResultRow
        notice={presenter.notice}
        testIDPrefix="margin-adjust-result"
        className="mb-2"
      />

      <Button
        loading={action.isPending}
        size="large"
        full
        disabled={action.disabled}
        onPress={onConfirm}
      >
        <Trans>Confirm</Trans>
      </Button>
    </View>
  );
}

function MarginTabs({
  value,
  onChange,
}: {
  value: MarginAdjustTab;
  onChange: (v: MarginAdjustTab) => void;
}) {
  const { t } = useLingui();
  // 下划线 tab（照设计稿）；加/减保证金双 tab，无胶囊背景。
  const opts: { value: MarginAdjustTab; label: string }[] = [
    { value: "add", label: t`Add margin` },
    { value: "reduce", label: t`Remove margin` },
  ];
  return <LineTabs options={opts} value={value} onChange={onChange} />;
}
