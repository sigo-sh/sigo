// 回测页左栏的「Advanced」（2026-11-18 策略 UI 评审第 2 批，稿 `web-strategy-backtest`）：手续费档与滑点对多数人是高级项，默认收起，
// 收起时标题栏右侧一行摘要（如「Tier 0 · 5 bps slippage」）；滑点填错时强制展开，免得错误藏在收起的组里。本页第二个 ⓘ 挂在 Fee tier 上。
import { useRef, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import { formatRatioPercent, withThousands } from "@sigla/shared-kernel";
import { perpTakerFeeTierOf, RUN_CONFIG_OPTIONS } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { InfoTip } from "@/platform/strategy/StrategyBadges";
import { feeTierLabel } from "@/platform/strategy/strategyDisplay";

/** 费率是比率（0.00045）：换成百分数（0.045%）再展示，换算留在 BigNumber 里。 */
function feeRatePct(rate: string): string {
  return `${withThousands(formatRatioPercent(rate, 3))}%`;
}

export function BacktestAdvanced({
  feeRate,
  onFeeRate,
  slippage,
  onSlippage,
  slippageError,
}: {
  readonly feeRate: string;
  readonly onFeeRate: (rate: string) => void;
  /** 草稿里的滑点（bps，字符串）。 */
  readonly slippage: string;
  readonly onSlippage: (bps: string) => void;
  readonly slippageError: string | null;
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  // 展开时把两个字段滚进左栏可视区（它在左栏底部，展开的部分常落在 Run 区上沿以下）
  const toggle = (next: boolean) => {
    setOpen(next);
    if (next) requestAnimationFrame(() => content.current?.scrollIntoView({ block: "nearest" }));
  };
  const tier = feeTierLabel(feeRate, perpTakerFeeTierOf(feeRate));
  const fee =
    "tier" in tier ? i18n._(msg({ message: `Tier ${ph({ tier: tier.tier })}` })) : tier.pct;
  const expanded = open || slippageError !== null;
  return (
    <Collapsible open={expanded} onOpenChange={toggle} className="flex flex-col gap-2">
      <CollapsibleTrigger
        className="flex min-h-6.5 w-full items-center gap-2 text-left"
        data-testid="strategy-backtest-advanced"
      >
        <span className="text-body font-semibold">{t`Advanced`}</span>
        <span className="text-muted-foreground text-label min-w-0 flex-1 truncate text-right">
          {i18n._(msg({ message: `${ph({ fee })} · ${ph({ bps: slippage })} bps slippage` }))}
        </span>
        <ChevronDown
          className={cn(
            "text-muted-foreground size-3.5 shrink-0 transition-transform",
            expanded && "rotate-180",
          )}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div ref={content} className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-2.5">
          <Field>
            <span className="flex items-center gap-1.5">
              <FieldLabel htmlFor="bt-fee">{t`Fee tier`}</FieldLabel>
              <InfoTip
                label={t`About fees and slippage`}
                title={t`Fees and slippage`}
                points={[
                  t`Each fill pays this tier’s Hyperliquid taker rate, plus the slippage you set.`,
                  t`Sigla’s builder fee is added on top and listed separately.`,
                ]}
              />
            </span>
            <Select value={feeRate} onValueChange={onFeeRate}>
              <SelectTrigger id="bt-fee" data-testid="strategy-backtest-fee">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {RUN_CONFIG_OPTIONS.feeTiers.map((item) => (
                    <SelectItem key={item.tier} value={item.takerFeeRate}>
                      {i18n._(
                        msg({
                          message: `Tier ${ph({ tier: item.tier })} · ${ph({ rate: feeRatePct(item.takerFeeRate) })}`,
                        }),
                      )}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field data-invalid={slippageError !== null}>
            <FieldLabel htmlFor="bt-slippage">{t`Slippage`}</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="bt-slippage"
                inputMode="numeric"
                value={slippage}
                onChange={(event) => onSlippage(event.target.value)}
                aria-invalid={slippageError !== null}
              />
              <InputGroupAddon align="inline-end">{t`bps`}</InputGroupAddon>
            </InputGroup>
            {slippageError === null ? null : <FieldError>{slippageError}</FieldError>}
          </Field>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
