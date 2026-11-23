// 回测配置 sheet（SIGLA-1883，钉稿 `mobile-strategy-sheet-run-config`；2026-11-18 策略 UI 评审第 2 批）：策略页「Run backtest」拉起，
// 由策略页持有（ADR-0233）。Market（币 / 周期）→ Position（杠杆 / 初始资金）→ Parameters（版本声明的 `input.*`，缺省取声明的默认值；
// 改它不产生新版本）→ Range（1M / 3M / 6M / 1Y / All，按可回测区间显示实际时段）→ Advanced（HL 费率档 / 滑点，默认收起、收起时一行
// 摘要；滑点填错时自动展开）→ 剩余配额 + Run。分组标题用 kit SectionTitle，ⓘ 只留 Advanced 一个。
// 运行配置直接给内容（`POST /backtests` 的 config 形状）：同一个脚本下按内容复用，不会每跑一次多一份。跑完确认 sheet、交回回测 id。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { usePerpMarkets } from "@sigla/perps";
import {
  formatDate,
  formatRatioPercent,
  safeBN,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  useBacktestableRange,
  useRunBacktest,
  useStrategyQuota,
  type ParamDeclaration,
  type RunConfig,
  type RunConfigOptions,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
  type Timeframe,
} from "@sigla/strategy";
import { readStrategyError, RUN_CONFIG_OPTIONS } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Button,
  Callout,
  Card,
  Field,
  FieldError,
  Icon,
  Segmented,
  SettingsRow,
  Sheet,
  SheetHeader,
  SheetScrollView,
  Toggle,
  useSheetWith,
  type SubjectSheet,
} from "../../../ui";
import {
  InfoButton,
  SectionHeader,
  StrategyInfoSheet,
  type StrategyInfoTopic,
} from "../StrategyInfo";

export interface RunBacktestSubject {
  readonly scriptName: string;
  readonly version: StrategyVersionSummary;
  /** 上次用的运行配置（最近一次回测的快照）；没跑过为 null。 */
  readonly lastConfig: RunConfig | null;
}

const RANGES = ["1M", "3M", "6M", "1Y", "All"] as const;
type RangeChoice = (typeof RANGES)[number];

const LOOKBACK: Readonly<
  Record<Exclude<RangeChoice, "All">, { amount: number; unit: "months" | "years" }>
> = {
  "1M": { amount: 1, unit: "months" },
  "3M": { amount: 3, unit: "months" },
  "6M": { amount: 6, unit: "months" },
  "1Y": { amount: 1, unit: "years" },
};

/** 期段的粗略起点（只用于显示；真正的区间服务端按 UTC 日历换算）。 */
const LOOKBACK_MS: Readonly<Record<Exclude<RangeChoice, "All">, number>> = {
  "1M": 30 * 86_400_000,
  "3M": 91 * 86_400_000,
  "6M": 182 * 86_400_000,
  "1Y": 365 * 86_400_000,
};

/** 常用币放前面，其余按字母序（主 DEX perp）。 */
const PREFERRED_COINS = ["BTC", "ETH", "SOL", "HYPE"];

const DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
const INTEGER = /^[1-9]\d*$/;

type ParamDraft = Readonly<Record<string, string | boolean>>;

/** 费率是比率（0.00045）：换成百分数（0.045%）再展示，换算走 `formatRatioPercent`（ADR-0331 §4）。 */
function feeRatePct(rate: string): string {
  return `${formatRatioPercent(rate, 3)}%`;
}

/** 费率比率对应的 HL 费率档；不在档位表里（老配置）为 undefined。 */
function tierOf(tiers: RunConfigOptions["feeTiers"], rate: string) {
  return tiers.find((tier) => tier.takerFeeRate === rate);
}

function paramDefaults(params: readonly ParamDeclaration[], last: RunConfig | null): ParamDraft {
  return Object.fromEntries(
    params.map((param): [string, string | boolean] => {
      const lastValue = last?.params[param.title];
      if (param.kind === "bool")
        return [param.title, typeof lastValue === "boolean" ? lastValue : param.defval];
      return [param.title, String(typeof lastValue === "number" ? lastValue : param.defval)];
    }),
  );
}

export function RunBacktestSheet({
  sheet,
  session,
  demand,
}: {
  readonly sheet: SubjectSheet<RunBacktestSubject, string>;
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  return (
    <Sheet controller={sheet.controller} size="large" testID="run-backtest-native-sheet">
      {sheet.subject !== null && (
        <RunBacktestForm
          subject={sheet.subject}
          session={session}
          demand={demand}
          onDone={(backtestId) => sheet.controller.confirm(backtestId)}
          onCancel={sheet.controller.cancel}
        />
      )}
    </Sheet>
  );
}

function RunBacktestForm({
  subject,
  session,
  demand,
  onDone,
  onCancel,
}: {
  readonly subject: RunBacktestSubject;
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
  readonly onDone: (backtestId: string) => void;
  readonly onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const info = useSheetWith<StrategyInfoTopic>();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const last = subject.lastConfig;
  const [coin, setCoin] = useState(last?.coin ?? "BTC");
  const [interval, setInterval] = useState<Timeframe>(last?.interval ?? "4h");
  const [leverage, setLeverage] = useState(String(last?.leverage ?? 1));
  const [capital, setCapital] = useState(
    last?.initialCapital ?? RUN_CONFIG_OPTIONS.defaultInitialCapital,
  );
  const [params, setParams] = useState<ParamDraft>(() =>
    paramDefaults(subject.version.params, last),
  );
  const [feeRate, setFeeRate] = useState<string>(
    last?.costs.hlFeeRate ?? RUN_CONFIG_OPTIONS.defaultFeeRate,
  );
  const [slippage, setSlippage] = useState(
    String(last?.costs.slippageBps ?? RUN_CONFIG_OPTIONS.defaultSlippageBps),
  );
  const [range, setRange] = useState<RangeChoice>("1Y");
  const markets = usePerpMarkets().markets;
  const backtestable = useBacktestableRange(session, coin, interval, demand);
  const quota = useStrategyQuota(session, demand);
  const run = useRunBacktest(session);
  const [failure, setFailure] = useState<string | null>(null);

  const market = markets.find((item) => item.coin === coin);
  const coinOptions = [...markets.map((item) => item.coin)]
    .sort((a, b) => {
      const pa = PREFERRED_COINS.indexOf(a);
      const pb = PREFERRED_COINS.indexOf(b);
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
      return a.localeCompare(b);
    })
    .map((value) => ({ value, label: value }));
  const left =
    quota.data === undefined
      ? null
      : Math.max(0, quota.data.backtests.limit - quota.data.backtests.used);
  const available = backtestable.data;
  const periodFrom =
    available === undefined
      ? null
      : range === "All"
        ? available.from
        : Math.max(available.from, available.to - LOOKBACK_MS[range]);

  const leverageValue = INTEGER.test(leverage) ? Number.parseInt(leverage, 10) : null;
  const leverageError =
    leverageValue === null || leverageValue < 1
      ? t`Enter a whole number`
      : market !== undefined && leverageValue > market.maxLeverage
        ? i18n._(msg({ message: `At most ${ph({ max: market.maxLeverage })}× on ${ph({ coin })}` }))
        : null;
  // 同 web：BigNumber 判大于 0（「0.00」也拦下）
  const capitalError = DECIMAL.test(capital) && safeBN(capital).gt(0) ? null : t`Enter an amount`;
  const slippageError =
    /^\d{1,3}$/.test(slippage) && Number.parseInt(slippage, 10) <= 500 ? null : t`0–500 bps`;
  const paramErrors = subject.version.params.filter((param) => {
    const value = params[param.title];
    return param.kind !== "bool" && !(typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value));
  });
  const invalid =
    leverageError !== null ||
    capitalError !== null ||
    slippageError !== null ||
    paramErrors.length > 0 ||
    // 选 All 要等可回测区间回来（同 web），不能拿 1Y 顶替
    (range === "All" && available === undefined);

  const submit = () => {
    if (invalid || leverageValue === null) return;
    const span =
      range !== "All"
        ? { lookback: LOOKBACK[range] }
        : available === undefined
          ? null
          : { from: available.from, to: available.to };
    if (span === null) return;
    setFailure(null);
    const config: RunConfig = {
      coin,
      interval,
      leverage: leverageValue,
      initialCapital: capital,
      params: Object.fromEntries(
        subject.version.params.map((param) => {
          const value = params[param.title];
          // 脚本参数是普通数值（周期长度、阈值），不是金额
          return [
            param.title,
            typeof value === "boolean" ? value : Number.parseFloat(value ?? "0"),
          ];
        }),
      ),
      costs: { slippageBps: Number.parseInt(slippage, 10), hlFeeRate: feeRate },
    };
    void run
      .mutateAsync({ versionId: subject.version.id, config, ...span })
      .then(({ backtest }) => onDone(backtest.id))
      .catch((error: unknown) => {
        const { code } = readStrategyError(error);
        setFailure(
          code === "BACKTEST_QUOTA_EXCEEDED"
            ? t`No backtests left today.`
            : code === "UNKNOWN_MARKET"
              ? t`This market has no history yet.`
              : t`Couldn’t run the backtest. Please try again.`,
        );
      });
  };

  // 费率档统一写「Tier N · 比率」（同 web，HL 官方叫法）；收起时的摘要只写档位与滑点
  const tierLabel = (rate: string) => {
    const tier = tierOf(RUN_CONFIG_OPTIONS.feeTiers, rate);
    return tier === undefined
      ? feeRatePct(rate)
      : i18n._(
          msg({
            message: `Tier ${ph({ tier: tier.tier })} · ${ph({ rate: feeRatePct(tier.takerFeeRate) })}`,
          }),
        );
  };
  const currentTier = tierOf(RUN_CONFIG_OPTIONS.feeTiers, feeRate);
  const advancedSummary =
    currentTier === undefined
      ? i18n._(
          msg({ message: `${ph({ rate: feeRatePct(feeRate) })} · ${ph({ bps: slippage })} bps` }),
        )
      : i18n._(
          msg({ message: `Tier ${ph({ tier: currentTier.tier })} · ${ph({ bps: slippage })} bps` }),
        );
  // 滑点填错时展开，免得错误藏在收起的区里
  const advancedShown = advancedOpen || slippageError !== null;
  const hint = (text: string, tone: "muted" | "warning" = "muted") => (
    <Text
      className={`mt-[7px] px-gutter text-label ${tone === "warning" ? "text-warning" : "text-text-3"}`}
    >
      {text}
    </Text>
  );

  return (
    <View className="flex-1">
      <SheetHeader title={t`Run backtest`} cancel={{ label: t`Cancel`, onPress: onCancel }} />
      <Text className="text-center text-label text-muted-foreground">
        {i18n._(
          msg({
            message: `${ph({ name: subject.scriptName })} · v${ph({ number: subject.version.number })}`,
          }),
        )}
      </Text>
      <SheetScrollView
        contentContainerClassName="px-gutter pb-10"
        showsVerticalScrollIndicator={false}
      >
        <View>
          <SectionHeader title={t`Market`} />
          <Card pad="none" className="overflow-hidden">
            <SettingsRow
              label={t`Coin`}
              menu={{
                title: t`Coin`,
                options: coinOptions,
                value: coin,
                onSelect: setCoin,
                testID: "run-backtest-coin",
              }}
            />
            <View className="flex-row items-center gap-[12px] px-[14px] py-[9px]">
              <Text className="flex-1 text-body font-semibold text-foreground">{t`Interval`}</Text>
              <View className="w-[200px]">
                <Segmented
                  options={RUN_CONFIG_OPTIONS.timeframes}
                  value={interval}
                  onChange={setInterval}
                  small
                  testID="run-backtest-interval"
                />
              </View>
            </View>
          </Card>
        </View>

        <View>
          <SectionHeader title={t`Position`} />
          <Card pad="none" className="overflow-hidden">
            <View className="gap-[12px] px-[16px] py-[12px]">
              <Field
                label={t`Leverage`}
                value={leverage}
                onChangeText={setLeverage}
                inputMode="numeric"
                unit="×"
                testID="run-backtest-leverage"
              />
              {leverageError === null ? null : <FieldError>{leverageError}</FieldError>}
              <Field
                label={t`Initial capital`}
                value={capital}
                onChangeText={setCapital}
                inputMode="decimal"
                unit="USDC"
                testID="run-backtest-capital"
              />
              {capitalError === null ? null : <FieldError>{capitalError}</FieldError>}
            </View>
          </Card>
          {hint(t`Isolated margin, same as paper and live`)}
        </View>

        {subject.version.params.length === 0 ? null : (
          <View>
            <SectionHeader title={t`Parameters`} />
            <Card pad="none" className="overflow-hidden">
              <View className="gap-[12px] px-[16px] py-[12px]">
                {subject.version.params.map((param) =>
                  param.kind === "bool" ? (
                    <View key={param.title} className="flex-row items-center justify-between">
                      <Text className="text-body text-foreground">{param.title}</Text>
                      <Toggle
                        on={params[param.title] === true}
                        onChange={(value) => setParams({ ...params, [param.title]: value })}
                        accessibilityLabel={param.title}
                      />
                    </View>
                  ) : (
                    <Field
                      key={param.title}
                      label={param.title}
                      value={String(params[param.title] ?? "")}
                      onChangeText={(value) => setParams({ ...params, [param.title]: value })}
                      inputMode="decimal"
                    />
                  ),
                )}
                {paramErrors.length === 0 ? null : (
                  <FieldError>{t`Enter a number for each parameter`}</FieldError>
                )}
              </View>
            </Card>
            {hint(
              i18n._(
                msg({
                  message: `Defaults from v${ph({ number: subject.version.number })} · changes aren’t saved as a version`,
                }),
              ),
            )}
          </View>
        )}

        <View>
          <SectionHeader title={t`Range`} />
          <Card pad="none" className="overflow-hidden">
            <View className="gap-[12px] px-[14px] py-[12px]">
              <Segmented
                options={RANGES}
                value={range}
                onChange={setRange}
                testID="run-backtest-range"
              />
              <View className="flex-row items-center justify-between gap-[12px]">
                <Text className="text-body text-muted-foreground">{t`Period (UTC)`}</Text>
                <Text className="font-mono-semibold text-body text-foreground">
                  {available === undefined || periodFrom === null
                    ? "—"
                    : `${formatDate(periodFrom, i18n.locale)} – ${formatDate(available.to, i18n.locale)}`}
                </Text>
              </View>
            </View>
          </Card>
          {backtestable.isError
            ? hint(t`No history for this market and interval yet.`, "warning")
            : hint(t`Runs on archived Hyperliquid candles`)}
        </View>

        <View className="mb-[24px]">
          <SectionHeader
            title={t`Advanced`}
            info={
              <InfoButton
                label={t`About fees and slippage`}
                onPress={() =>
                  void info.present({
                    title: t`Fees and slippage`,
                    description: t`Fee tier is your Hyperliquid taker rate; check your tier on Hyperliquid. Sigla’s builder fee is added on top and listed separately in the report. Slippage is how far each market order fills from the next candle’s open, in basis points (5 bps = 0.05%).`,
                  })
                }
              />
            }
          />
          <Card pad="none" className="overflow-hidden">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: advancedShown }}
              onPress={() => setAdvancedOpen(!advancedShown)}
              className="min-h-[52px] flex-row items-center gap-[8px] px-[14px]"
              testID="run-backtest-advanced"
            >
              <Text className="flex-1 text-body font-semibold text-foreground">{t`Fees & slippage`}</Text>
              {advancedShown ? null : (
                <Text className="text-body text-muted-foreground">{advancedSummary}</Text>
              )}
              <Icon
                name={advancedShown ? "chevron-up" : "chevron-down"}
                size={14}
                color={colors.text3}
              />
            </Pressable>
            {advancedShown ? (
              <View className="border-t border-hair">
                <SettingsRow
                  label={t`Fee tier`}
                  menu={{
                    title: t`Fee tier`,
                    options: RUN_CONFIG_OPTIONS.feeTiers.map((tier) => ({
                      value: tier.takerFeeRate,
                      label: tierLabel(tier.takerFeeRate),
                    })),
                    value: feeRate,
                    onSelect: setFeeRate,
                    testID: "run-backtest-fee-tier",
                  }}
                />
                <View className="px-[16px] py-[12px]">
                  <Field
                    label={t`Slippage`}
                    value={slippage}
                    onChangeText={setSlippage}
                    inputMode="numeric"
                    unit="bps"
                    testID="run-backtest-slippage"
                  />
                  {slippageError === null ? null : <FieldError>{slippageError}</FieldError>}
                </View>
              </View>
            ) : null}
          </Card>
        </View>

        <View className="gap-[10px]">
          {left === 0 ? (
            <Callout tone="warning" title={t`No backtests left today`}>
              {t`Resets at 00:00 UTC.`}
            </Callout>
          ) : left === null ? null : (
            <Text className="text-center text-label text-muted-foreground">
              {i18n._(
                msg({
                  message: `${ph({ left })} of ${ph({ limit: quota.data?.backtests.limit ?? 0 })} backtests left today`,
                }),
              )}
            </Text>
          )}
          {failure === null ? null : <FieldError>{failure}</FieldError>}
          <Button
            variant="primary"
            size="large"
            full
            loading={run.isPending}
            disabled={invalid || left === 0 || backtestable.isError}
            onPress={submit}
            testID="run-backtest-submit"
          >
            {t`Run backtest`}
          </Button>
          <Text className="px-[8px] text-center text-label text-text-3">{t`Repeat runs reuse the result and don’t count`}</Text>
        </View>
      </SheetScrollView>
      <StrategyInfoSheet sheet={info} />
    </View>
  );
}
