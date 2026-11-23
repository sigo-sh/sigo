// 持仓止盈止损 sheet（mobile-position-tpsl）—— 照设计稿 sheets-position.jsx PositionTpSlSheet 真功能还原：
// 两档模式 tab（整仓 Entire / 固定数量 Fixed）+ 每腿 Market/Limit
// 触发类型选择 + 限价输入。纯 presentational，草稿/换算/评估/提交编排全走 headless usePositionTpslDraft
// （@sigla/perps，与 web 同源，内核零改）：触发价⇄ROE%⇄$ 双向绑定 + 现有整仓 TP/SL 预填 + 合法性(只 vs
// mark)；Fixed 用 positionTpslFixedSizeFromPercent / positionTpslFixedSizeToPercent 换算数量（金融算术留内核）。
// 提交把 draft 交回 Route → useMobileOrderSubmit.submitPositionTpsl（Entire 先撤后建 / Fixed 纯追加、中文 toast）。
//
// %/$ 单位 + Market/Limit 类型两个选择器 = 叠放在本 sheet 上的原生子 sheet（ADR-0233，SIGLA-1913）：子 sheet
// 声明在本组件树内，选中直接调 binding.setUnit/setOrderType 后关闭，返回时 TP/SL 草稿原样保留；取消（✕ / 下拉 /
// 遮罩）不改值。picker 是 sheet 级单一子 sheet（主体 = 哪条腿 × 哪个选择器）。
// ROE 滑块走 kit `PercentSlider`（0–100）。内核 slider 是 0..max 的整数 ROE，壳只做几何映射；
// SL 方向由 kind 编码，滑块不取负。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import {
  usePositionTpslAction,
  usePositionTpslDraft,
  type Order,
  type PerpMarket,
  type Position,
  type PositionTpslDraftController,
  type PositionTpslLegBinding,
  type PositionTpslMode,
  type PositionTpslOrderType,
  type TpslAmountUnit,
} from "@sigla/perps";
import {
  positionTpslFixedSizeFromPercent,
  positionTpslFixedSizeToPercent,
  roeFromSliderPercent,
  roeSliderPercent,
} from "@sigla/perps/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  Button,
  Divider,
  Field,
  Icon,
  LineTabs,
  PercentSlider,
  Sheet,
  SheetHeader,
  Stat,
  toneClass,
  useSheetWith,
} from "../../../../ui";
import { useOrderTypeLabels } from "../../orderTypeLabels";
import { useMobilePositionTpslFeedback } from "./useMobilePositionTpslFeedback";

// 逗号先归一成小数点再清洗（de-DE 等 locale 的小数键发 `,`，直接 strip 会把 `1,5` 变成 `15`）
const onlyDecimal = (text: string) => text.replace(/,/g, ".").replace(/[^0-9.]/g, "");
const onlyDigits = (text: string) => text.replace(/[^0-9]/g, "");

const ORDER_TYPES: readonly PositionTpslOrderType[] = ["market", "limit"];
const AMOUNT_UNITS: readonly TpslAmountUnit[] = ["$", "%"];

/** 子 sheet 的主体：picker=选哪个（单位/类型），leg=哪条腿。 */
interface PickerRequest {
  readonly picker: "unit" | "type";
  readonly leg: "tp" | "sl";
}

// fixedSize（绝对数量）→ slider 百分比 [0,100]（对齐 web percentToSliderValue；换算本身在内核纯函数）。

function sliderPercent(pct: BigNumber): number {
  if (!pct.isFinite() || pct.isNegative()) return 0;
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- slider 档位是整数百分比（喂 UI 控件的 number），不是金额展示
  return BigNumber.min(100, pct).integerValue(BigNumber.ROUND_HALF_UP).toNumber();
}

// 模式 tab 栏：下划线激活（照设计稿底部 accent 下划线）。
function ModeTabs({
  mode,
  onChange,
}: {
  mode: PositionTpslMode;
  onChange: (mode: PositionTpslMode) => void;
}) {
  const { t } = useLingui();
  return (
    <View className="mb-4">
      <LineTabs
        options={[
          { value: "entire", label: t`Entire position` },
          { value: "fixed", label: t`Fixed size` },
        ]}
        value={mode}
        onChange={onChange}
        testID="position-tpsl-mode"
      />
    </View>
  );
}

// 固定数量字段：数量输入 + 百分比 slider（换算走内核 positionTpslFixedSizeFromPercent / positionTpslFixedSizeToPercent）。
function FixedSizeField({
  ctl,
  position,
  market,
}: {
  ctl: PositionTpslDraftController;
  position: Position;
  market: PerpMarket;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const pct = sliderPercent(positionTpslFixedSizeToPercent(ctl.draft.fixedSize, position));
  return (
    <View className="mb-4">
      {/* Fixed Size 框照设计稿走 md（SizeField，h-52），区别于下方腿的 sm 紧凑框；框名走浮动 label */}
      <Field
        className="mb-3"
        label={t`Size`}
        value={ctl.draft.fixedSize}
        onChangeText={(t) => ctl.setFixedSize(onlyDecimal(t))}
        inputMode="decimal"
        unit={market.coin}
      />
      <PercentSlider
        value={pct}
        color={colors.foreground}
        onChange={(p) =>
          ctl.setFixedSize(positionTpslFixedSizeFromPercent(p, { position, market }))
        }
      />
    </View>
  );
}

function TpslLeg({
  kind,
  binding,
  market,
  markPrice,
  exitSide,
  onOpenPicker,
}: {
  kind: "tp" | "sl";
  binding: PositionTpslLegBinding;
  market: PerpMarket;
  markPrice: string | undefined;
  /** 本仓的退出方向——触发价回填与提交共用的量化方向（多仓卖出平、空仓买入平）。 */
  exitSide: "buy" | "sell";
  /** 打开单位 / 类型选择器（面板在 sheet 级渲染，选中直接改本腿 binding）。 */
  onOpenPicker: (picker: "unit" | "type") => void;
}) {
  const colors = useThemeColors();
  const { t, i18n } = useLingui();
  const orderTypeLabels = useOrderTypeLabels();
  const isTp = kind === "tp";
  const legWord = isTp ? t`Take profit` : t`Stop loss`;
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  const { leg, unit, view, setTriggerPrice, setAmount, setRoe, setLimitPrice } = binding;
  const { sliderValue, sliderMax, amountValue, estimate, validity } = view;
  const isLimit = leg.orderType === "limit";
  const orderTypeLabel = orderTypeLabels[leg.orderType];

  const markDisplay = markPrice !== undefined ? market.formatOfficialPriceFormatted(markPrice) : "";
  // 触发价会真挂上链：与提交共用「协议量化」门、同取持仓的退出方向（内核同一条规则见
  // `positionTpslExitSide`，写侧见 `PositionTpsl.buildOrder`）——ADR-0134 决策 1。
  const triggerDisplay =
    leg.triggerPrice === ""
      ? "—"
      : `${market.formatOfficialPriceFormatted(market.roundToValidTick(leg.triggerPrice, exitSide))} USDC`;

  return (
    <View>
      {/* 触发类型标题=选择器触发（照设计稿「Market Take Profit ▾」；标签色=白，tone 仅落面板选中项/估算） */}
      <Pressable
        onPress={() => onOpenPicker("type")}
        testID={`position-tpsl-${kind}-type`}
        hitSlop={8}
        className="mb-2.5 flex-row items-center gap-1 self-start"
      >
        <Text className="text-body font-bold text-foreground">{`${orderTypeLabel} ${legWord}`}</Text>
        <Icon name="chevron-down" size={13} color={colors.text3} />
      </Pressable>

      {/* 触发价 + amount（%/$ 选择器触发）——腿双列走 sm 紧凑框 */}
      <View className="mb-3 flex-row gap-2">
        <Field
          size="sm"
          className="flex-[1.5]"
          label={t`Trigger price`}
          value={leg.triggerPrice}
          onChangeText={(t) => setTriggerPrice(onlyDecimal(t))}
          inputMode="decimal"
        />
        <Field
          size="sm"
          className="flex-1"
          label={unit === "%" ? t`ROE` : t`Amount`}
          value={amountDraft ?? amountValue}
          onFocus={() => setAmountDraft(amountValue)}
          onBlur={() => setAmountDraft(null)}
          onChangeText={(t) => {
            const v = unit === "%" ? onlyDigits(t) : onlyDecimal(t);
            setAmountDraft(v);
            setAmount(v);
          }}
          inputMode={unit === "%" ? "numeric" : "decimal"}
          left={
            !isTp ? (
              <Text className="font-mono-bold text-body text-muted-foreground">−</Text>
            ) : undefined
          }
          right={
            // 单位触发：透明无底 + foreground 白字（照设计稿 color T.text，字段内不叠填充 chip）
            <Pressable
              onPress={() => onOpenPicker("unit")}
              testID={`position-tpsl-${kind}-unit`}
              hitSlop={8}
              className="h-[34px] flex-row items-center gap-1 px-2"
            >
              <Text className="text-body font-bold text-foreground">
                {unit === "%" ? "%" : "$"}
              </Text>
              <Icon name="chevron-down" size={13} color={colors.mutedForeground} />
            </Pressable>
          }
        />
      </View>

      {/* 限价输入（仅 Limit 触发类型，对齐设计稿 type==='Limit' 时冒出的 Price 框） */}
      {isLimit && (
        <Field
          size="sm"
          className="mb-3"
          label={t`Limit price`}
          value={leg.limitPrice}
          onChangeText={(t) => setLimitPrice(onlyDecimal(t))}
          inputMode="decimal"
        />
      )}

      <PercentSlider
        value={roeSliderPercent(sliderValue, sliderMax)}
        color={isTp ? colors.long : colors.short}
        onChange={(percent) => setRoe(roeFromSliderPercent(percent, sliderMax))}
      />

      {validity ? (
        <Text className="mt-2 text-label font-medium text-warning">
          {i18n._(
            msg({
              message: `The trigger price must be ${ph({ relation: validity.needAbove ? t`above` : t`below` })} the current mark price ${ph({ markDisplay })}; otherwise it will execute immediately.`,
            }),
          )}
        </Text>
      ) : leg.enabled && estimate ? (
        <Text className="mt-2 text-label font-medium text-muted-foreground">
          {i18n._(
            msg({
              message: `Mark price ${ph({ comparator: estimate.comparator })} ${ph({ triggerDisplay })} triggers a ${ph({ orderTypeLabel })} close. Estimated ${ph({ result: estimate.isGain ? t`profit` : t`loss` })}: ${ph({ pnl: estimate.pnlText })} USDC (${ph({ roe: estimate.roeText })}).`,
            }),
          )}
        </Text>
      ) : (
        <Text className="mt-2 text-label font-medium text-muted-foreground">
          {i18n._(msg({ message: `${ph({ leg: legWord })} is disabled` }))}
        </Text>
      )}
    </View>
  );
}

// 单位 / 类型选择器子 sheet 体（照设计稿：标题 + 选项行 title/desc/勾）。选中直接调本腿 binding setter，
// 再请持有者关闭（`onDone`）；✕ 由 `SheetHeader` 在原生 sheet 内自带（取消，不改值）。
function TpslPickerBody({
  request,
  ctl,
  onDone,
}: {
  request: PickerRequest;
  ctl: PositionTpslDraftController;
  onDone: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const orderTypeLabels = useOrderTypeLabels();
  const binding = request.leg === "tp" ? ctl.tp : ctl.sl;
  const legWord = request.leg === "tp" ? t`Take profit` : t`Stop loss`;
  const tone = request.leg === "tp" ? colors.long : colors.short;
  const isUnit = request.picker === "unit";
  const title = isUnit ? t`TP/SL settings` : legWord;
  const unitDescriptions: Record<TpslAmountUnit, string> = {
    $: t`Set the trigger price by estimated PnL.`,
    "%": t`Set the trigger price by estimated return on equity (ROE).`,
  };
  const typeDescriptions: Record<PositionTpslOrderType, string> = {
    market: t`Close at market after the trigger. More likely to fill, but may have slippage.`,
    limit: t`Place a close at your limit price after the trigger. Price is controlled, but it may not fill.`,
  };

  // 单位选中项照设计稿=白字（P&L/ROE% picker）；类型选中项=tone 色（Market/Limit picker）。勾均 accent。
  const rows = isUnit
    ? AMOUNT_UNITS.map((unit) => ({
        key: unit,
        label: unit === "$" ? "PnL" : "ROE %",
        desc: unitDescriptions[unit],
        on: binding.unit === unit,
        selColor: colors.foreground,
        apply: () => binding.setUnit(unit),
      }))
    : ORDER_TYPES.map((orderType) => ({
        key: orderType,
        label: `${orderTypeLabels[orderType]} ${legWord}`,
        desc: typeDescriptions[orderType],
        on: binding.leg.orderType === orderType,
        selColor: tone,
        apply: () => binding.setOrderType(orderType),
      }));

  return (
    <>
      <SheetHeader title={title} />
      <View className="px-5" testID="position-tpsl-picker">
        {rows.map((r, i) => (
          <Pressable
            key={r.key}
            testID={`position-tpsl-picker-${r.key}`}
            onPress={() => {
              r.apply();
              onDone();
            }}
            className={`flex-row items-start justify-between gap-3 py-3.5 ${i < rows.length - 1 ? "border-b border-hair" : ""}`}
          >
            <View className="min-w-0 flex-1">
              <Text
                className="text-title font-bold"
                style={{ color: r.on ? r.selColor : colors.foreground }}
              >
                {r.label}
              </Text>
              <Text className="mt-1 text-label font-medium leading-5 text-text-3">{r.desc}</Text>
            </View>
            {r.on && <Icon name="checkmark" size={20} color={colors.primary} />}
          </Pressable>
        ))}
      </View>
    </>
  );
}

export function PositionTpslSheetView({
  position,
  market,
  markPrice,
  existingOrders,
  onClose,
}: {
  position: Position;
  market: PerpMarket;
  markPrice: string | undefined;
  existingOrders: ReadonlyArray<Order>;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const feedback = useMobilePositionTpslFeedback();
  const isLong = position.isLong;
  // TP/SL 是平仓腿，方向恒与持仓相反：规则归 entity（写侧 `positionTpslExitSide` 取的同一条），
  // 壳只取结果，不在这里重写三元。
  const exitSide = position.exitSide;
  const ctl = usePositionTpslDraft({ position, market, markPrice, existingOrders });
  // 门 × 裁决 × in-flight 全在成品写动作里（ADR-0108）——与下单、平仓同一处判定。
  const tpslAction = usePositionTpslAction({
    assessment: ctl.assessment,
    plan: { position, market, draft: ctl.draft, markPrice, existingOrders },
  });
  const sizeText = market.formatSizeFormatted(position.absSize.toString());
  const isEntire = ctl.draft.mode === "entire";
  const pickerSheet = useSheetWith<PickerRequest>();

  return (
    <>
      <SheetHeader title={<Trans>Take profit / Stop loss</Trans>} />
      <View className="mx-5">
        {/* 头部 meta：币对 · 逐仓/全仓 · 多/空 · 杠杆 */}
        <View className="mb-4 flex-row flex-wrap items-center gap-1.5">
          <Text className="text-body font-semibold text-foreground">{market.displayName}</Text>
          <Text className="font-normal text-body text-text-3">·</Text>
          <Text className="text-body font-semibold text-muted-foreground">
            {position.isIsolated ? t`Isolated` : t`Cross`}
          </Text>
          <Text className="font-normal text-body text-text-3">·</Text>
          <Text className={`text-body font-semibold ${toneClass(isLong ? "long" : "short")}`}>
            {isLong ? t`Long` : t`Short`}
          </Text>
          <Text className="font-normal text-body text-text-3">·</Text>
          <Text className="text-body font-semibold text-muted-foreground">
            {position.leverage}×
          </Text>
        </View>

        {/* 三格摘要：数量 / 开仓价 / 标记价 */}
        <View className="mb-3.5 flex-row gap-2.5">
          <Stat
            size="sm"
            className="min-w-0 flex-1"
            label={t`Size`}
            value={`${sizeText} ${market.coin}`}
          />
          <Stat
            size="sm"
            className="min-w-0 flex-1"
            label={t`Entry price`}
            value={market.formatOfficialPriceFormatted(position.entryPrice.toString())}
          />
          <Stat
            size="sm"
            className="min-w-0 flex-1"
            label={t`Mark price`}
            value={markPrice ? market.formatOfficialPriceFormatted(markPrice) : "—"}
          />
        </View>

        {/* 模式 tab（整仓 / 固定数量） */}
        <ModeTabs mode={ctl.draft.mode} onChange={ctl.setMode} />

        {/* 整仓 → 说明行；固定数量 → 数量字段 */}
        {isEntire ? (
          <Text className="mb-4 text-body text-muted-foreground">
            <Trans>
              Close the entire{" "}
              <Text className="font-semibold text-foreground">
                {sizeText} {market.coin}
              </Text>{" "}
              position after the trigger.
            </Trans>
          </Text>
        ) : (
          <FixedSizeField ctl={ctl} position={position} market={market} />
        )}

        <TpslLeg
          kind="tp"
          binding={ctl.tp}
          market={market}
          markPrice={markPrice}
          exitSide={exitSide}
          onOpenPicker={(p) => void pickerSheet.present({ picker: p, leg: "tp" })}
        />
        <Divider className="my-4" />
        <TpslLeg
          kind="sl"
          binding={ctl.sl}
          market={market}
          markPrice={markPrice}
          exitSide={exitSide}
          onOpenPicker={(p) => void pickerSheet.present({ picker: p, leg: "sl" })}
        />

        <View className="mt-5">
          <Button
            loading={tpslAction.isPending}
            variant="primary"
            size="large"
            full
            disabled={tpslAction.disabled}
            onPress={() => {
              void tpslAction.run().then((outcome) => {
                if (outcome.ran && feedback.resolve(outcome.result)) onClose();
              }, feedback.reject);
            }}
          >
            <Trans>Confirm TP/SL</Trans>
          </Button>
        </View>

        {/* 选择器子 sheet：叠放在 TP/SL sheet 上，关闭后回到原表单（草稿是本组件的 local state）。 */}
        <Sheet controller={pickerSheet.controller} testID="position-tpsl-picker-sheet">
          {pickerSheet.subject !== null && (
            <TpslPickerBody
              request={pickerSheet.subject}
              ctl={ctl}
              onDone={pickerSheet.controller.confirm}
            />
          )}
        </Sheet>
      </View>
    </>
  );
}
