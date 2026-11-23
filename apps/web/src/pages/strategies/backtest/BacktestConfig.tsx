// 回测页左栏运行配置（SIGLA-1881，稿 `web-strategy-backtest`；2026-11-18 策略 UI 评审第 2 批重分组）：版本 → Market（币 / 周期）→
// Position（杠杆 / 初始资金）→ Parameters（脚本的 input.*，改它不产生新版本）→ Range（1M / 3M / 6M / 1Y / All / Custom，按可回测区间
// 显示实际时段）→ Advanced（手续费档 / 滑点，默认收起）→ Run + 今天还剩几次（一行小字，不挂 ⓘ）。运行配置直接给内容（`POST /backtests`
// 的 config 形状），同内容同区间复用结果、不计额度。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { usePerpMarkets } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, safeBN } from "@sigla/shared-kernel";
import {
  useBacktestableRange,
  useRunBacktest,
  useStrategyQuota,
  type RunBacktestInput,
  type RunConfig,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
  type Timeframe,
} from "@sigla/strategy";
import { readStrategyError, RUN_CONFIG_OPTIONS } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import type { DateRange } from "@sigla/uikit/ui/date-picker";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";
import { Switch } from "@sigla/uikit/ui/switch";

import { BacktestAdvanced } from "./BacktestAdvanced";
import {
  DECIMAL,
  declaredDefaults,
  INTEGER,
  LOOKBACK,
  LOOKBACK_MS,
  orderedCoins,
  paramDefaults,
  paramValues,
  SIGNED_NUMBER,
  type ParamDraft,
  type RangeChoice,
} from "./backtestForm";
import { BacktestRange } from "./BacktestRange";
import { ConfigSection as Section } from "./ConfigSection";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

/** 发起中的回测，给右栏「Running backtest」那张卡（版本 + 区间；市场与参数就在左栏）。 */
export interface RunningSummary {
  readonly versionNumber: number;
  readonly from: number | null;
  readonly to: number | null;
}

export function BacktestConfig({
  session,
  versions,
  versionId,
  onVersionChange,
  last,
  initialRange,
  onRunning,
  onDone,
}: {
  readonly session: StrategyOwnerSession;
  /** 先旧后新。 */
  readonly versions: readonly StrategyVersionSummary[];
  readonly versionId: string;
  readonly onVersionChange: (versionId: string) => void;
  /** 上次的运行配置（打开的那次回测，或这个版本最近一次）；没有为 null。 */
  readonly last: RunConfig | null;
  /** 打开某次回测时沿用它请求的区间。 */
  readonly initialRange: { readonly from: number; readonly to: number } | null;
  readonly onRunning: (summary: RunningSummary | null) => void;
  readonly onDone: (backtestId: string, reused: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const version = versions.find((item) => item.id === versionId) ?? versions.at(-1);
  const [coin, setCoin] = useState(last?.coin ?? "BTC");
  const [interval, setInterval] = useState<Timeframe>(last?.interval ?? "4h");
  const [leverage, setLeverage] = useState(String(last?.leverage ?? 1));
  const [capital, setCapital] = useState(
    last?.initialCapital ?? RUN_CONFIG_OPTIONS.defaultInitialCapital,
  );
  const [params, setParams] = useState<ParamDraft>(() =>
    paramDefaults(version?.params ?? [], last),
  );
  const [feeRate, setFeeRate] = useState<string>(
    last?.costs.hlFeeRate ?? RUN_CONFIG_OPTIONS.defaultFeeRate,
  );
  const [slippage, setSlippage] = useState(
    String(last?.costs.slippageBps ?? RUN_CONFIG_OPTIONS.defaultSlippageBps),
  );
  const [range, setRange] = useState<RangeChoice>(initialRange === null ? "1Y" : "Custom");
  const [custom, setCustom] = useState<DateRange | undefined>(
    initialRange === null
      ? undefined
      : { from: new Date(initialRange.from), to: new Date(initialRange.to) },
  );
  const [failure, setFailure] = useState<string | null>(null);
  const markets = usePerpMarkets().markets;
  const backtestable = useBacktestableRange(session, coin, interval, DEMAND);
  const quota = useStrategyQuota(session, DEMAND);
  const run = useRunBacktest(session);
  if (version === undefined) return null;

  const market = markets.find((item) => item.coin === coin);
  const available = backtestable.data;
  const backtests = quota.data?.backtests;
  const outOfQuota = backtests !== undefined && backtests.used >= backtests.limit;
  const span: { from: number; to: number } | null =
    range === "Custom"
      ? custom?.from === undefined || custom.to === undefined
        ? null
        : { from: custom.from.getTime(), to: custom.to.getTime() }
      : available === undefined
        ? null
        : range === "All"
          ? { from: available.from, to: available.to }
          : { from: Math.max(available.from, available.to - LOOKBACK_MS[range]), to: available.to };
  const cutOff =
    available !== undefined && range === "Custom" && span !== null && span.from < available.from;

  const leverageValue = INTEGER.test(leverage) ? Number.parseInt(leverage, 10) : null;
  const leverageError =
    leverageValue === null || leverageValue < 1
      ? t`Enter a whole number`
      : market !== undefined && leverageValue > market.maxLeverage
        ? i18n._(msg({ message: `At most ${ph({ max: market.maxLeverage })}x on ${ph({ coin })}` }))
        : null;
  const capitalError = DECIMAL.test(capital) && safeBN(capital).gt(0) ? null : t`Enter an amount`;
  const slippageError =
    /^\d{1,3}$/.test(slippage) && Number.parseInt(slippage, 10) <= 500 ? null : t`0–500 bps`;
  const paramErrors = version.params.filter((param) => {
    const value = params[param.title];
    return param.kind !== "bool" && !(typeof value === "string" && SIGNED_NUMBER.test(value));
  });
  const invalid =
    leverageError !== null ||
    capitalError !== null ||
    slippageError !== null ||
    paramErrors.length > 0 ||
    (range === "Custom" && span === null) ||
    (range === "All" && available === undefined);
  const disabled = invalid || run.isPending || outOfQuota || backtestable.isError;

  const submit = () => {
    if (disabled || leverageValue === null) return;
    setFailure(null);
    const config: RunConfig = {
      coin,
      interval,
      leverage: leverageValue,
      initialCapital: capital,
      params: paramValues(version.params, params),
      costs: { slippageBps: Number.parseInt(slippage, 10), hlFeeRate: feeRate },
    };
    const input: RunBacktestInput =
      range === "1M" || range === "3M" || range === "6M" || range === "1Y"
        ? { versionId: version.id, config, lookback: LOOKBACK[range] }
        : { versionId: version.id, config, from: span?.from ?? 0, to: span?.to ?? 0 };
    onRunning({
      versionNumber: version.number,
      from: span?.from ?? null,
      to: span?.to ?? null,
    });
    void run
      .mutateAsync(input)
      .then(({ backtest, reused }) => onDone(backtest.id, reused))
      .catch((error: unknown) => {
        onRunning(null);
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

  return (
    <div
      data-testid="strategy-backtest-config"
      className="rounded-container ring-border sticky top-18 flex max-h-[calc(100vh-92px)] flex-col overflow-hidden ring-1 ring-inset"
    >
      {/* 子块 shrink-0：可滚动的 flex 列里，展开 Advanced 时别把上面的组压扁、压到底部 Run 区下面 */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 *:shrink-0">
        <Section title={t`Version`}>
          <Select value={version.id} onValueChange={onVersionChange}>
            <SelectTrigger aria-label={t`Version`} data-testid="strategy-backtest-version">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {[...versions].reverse().map((item, index) => (
                  <SelectItem key={item.id} value={item.id}>
                    {index === 0
                      ? i18n._(msg({ message: `v${ph({ number: item.number })} · Current` }))
                      : `v${item.number}`}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Section>

        <Section title={t`Market`}>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-2.5">
            <Field>
              <FieldLabel htmlFor="bt-coin">{t`Coin`}</FieldLabel>
              <Select value={coin} onValueChange={setCoin}>
                <SelectTrigger id="bt-coin" data-testid="strategy-backtest-coin">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {orderedCoins(markets.map((item) => item.coin)).map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>{t`Interval`}</FieldLabel>
              <SegmentedToggleGroup
                type="single"
                value={interval}
                onValueChange={(next) => {
                  const picked = RUN_CONFIG_OPTIONS.timeframes.find((item) => item === next);
                  if (picked !== undefined) setInterval(picked);
                }}
                aria-label={t`Interval`}
              >
                {RUN_CONFIG_OPTIONS.timeframes.map((item) => (
                  <SegmentedToggleGroupItem key={item} value={item}>
                    {item}
                  </SegmentedToggleGroupItem>
                ))}
              </SegmentedToggleGroup>
            </Field>
          </div>
        </Section>

        <Section title={t`Position`}>
          <div className="grid grid-cols-2 gap-2.5">
            <Field data-invalid={leverageError !== null}>
              <FieldLabel htmlFor="bt-leverage">{t`Leverage`}</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id="bt-leverage"
                  inputMode="numeric"
                  value={leverage}
                  onChange={(event) => setLeverage(event.target.value)}
                  aria-invalid={leverageError !== null}
                />
                <InputGroupAddon align="inline-end">{"x"}</InputGroupAddon>
              </InputGroup>
              {leverageError === null ? null : <FieldError>{leverageError}</FieldError>}
            </Field>
            <Field data-invalid={capitalError !== null}>
              <FieldLabel htmlFor="bt-capital">{t`Initial capital`}</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id="bt-capital"
                  inputMode="decimal"
                  value={capital}
                  onChange={(event) => setCapital(event.target.value)}
                  aria-invalid={capitalError !== null}
                />
                <InputGroupAddon align="inline-end">{"USDC"}</InputGroupAddon>
              </InputGroup>
              {capitalError === null ? null : <FieldError>{capitalError}</FieldError>}
            </Field>
          </div>
          <span className="text-muted-foreground text-label">{t`Isolated margin, the same as live trading.`}</span>
        </Section>

        {version.params.length === 0 ? null : (
          <Section
            title={t`Parameters`}
            trailing={
              <Button
                variant="ghost"
                size="small"
                onClick={() => setParams(declaredDefaults(version.params))}
              >
                {t`Reset to defaults`}
              </Button>
            }
          >
            {version.params.map((param) => (
              <div key={param.title} className="flex items-center gap-2.5">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body truncate">{param.title}</span>
                  <span className="text-muted-foreground text-caption">
                    {param.kind === "bool"
                      ? i18n._(
                          msg({
                            message: `Default ${ph({ value: param.defval ? t`On` : t({ message: "Off", context: "toggle-state" }) })}`,
                          }),
                        )
                      : param.minval === undefined || param.maxval === undefined
                        ? i18n._(msg({ message: `Default ${ph({ value: param.defval })}` }))
                        : i18n._(
                            msg({
                              message: `Default ${ph({ value: param.defval })} · ${ph({ min: param.minval })} to ${ph({ max: param.maxval })}`,
                            }),
                          )}
                  </span>
                </span>
                {param.kind === "bool" ? (
                  <Switch
                    checked={params[param.title] === true}
                    onCheckedChange={(checked) => setParams({ ...params, [param.title]: checked })}
                    aria-label={param.title}
                  />
                ) : (
                  <InputGroup className="w-24">
                    <InputGroupInput
                      inputMode="decimal"
                      value={String(params[param.title] ?? "")}
                      onChange={(event) =>
                        setParams({ ...params, [param.title]: event.target.value })
                      }
                      aria-label={param.title}
                      aria-invalid={paramErrors.includes(param)}
                    />
                  </InputGroup>
                )}
              </div>
            ))}
            {paramErrors.length === 0 ? (
              <span className="text-muted-foreground text-label">{t`From the script’s inputs. Changing them doesn’t create a new version.`}</span>
            ) : (
              <FieldError>{t`Enter a number for each parameter`}</FieldError>
            )}
          </Section>
        )}

        <BacktestRange
          coin={coin}
          interval={interval}
          range={range}
          onRange={setRange}
          custom={custom}
          onCustom={setCustom}
          available={available}
          rangeError={backtestable.isError ? backtestable.error : null}
          span={span}
          cutOff={cutOff}
        />

        <BacktestAdvanced
          feeRate={feeRate}
          onFeeRate={setFeeRate}
          slippage={slippage}
          onSlippage={setSlippage}
          slippageError={slippageError}
        />
      </div>

      <div className="border-hair flex flex-col gap-2 border-t px-4 py-3">
        <Button
          variant="primary"
          className="w-full"
          disabled={disabled}
          loading={run.isPending}
          onClick={submit}
          data-testid="strategy-backtest-run"
        >
          {run.isPending ? t`Running…` : outOfQuota ? t`Daily limit reached` : t`Run backtest`}
        </Button>
        {failure === null ? null : <FieldError>{failure}</FieldError>}
        {backtests === undefined ? null : (
          <span
            className={cn(
              "text-label flex items-center gap-2",
              outOfQuota ? "text-warning" : "text-muted-foreground",
            )}
            data-testid="strategy-backtest-quota"
          >
            <span className="flex-1">
              {outOfQuota
                ? i18n._(
                    msg({
                      message: `You’ve used all ${ph({ limit: backtests.limit })} backtests for today`,
                    }),
                  )
                : i18n._(
                    msg({
                      message: `${ph({ left: backtests.limit - backtests.used })} of ${ph({ limit: backtests.limit })} backtests left today`,
                    }),
                  )}
            </span>
            <span className="text-muted-foreground">{t`Resets 00:00 UTC`}</span>
          </span>
        )}
        <span className="text-muted-foreground text-label">{t`Rerunning the same setup reuses the result and doesn’t count.`}</span>
      </div>
    </div>
  );
}
