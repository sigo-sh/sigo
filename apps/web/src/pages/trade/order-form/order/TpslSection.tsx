/**
 * `TpslSection` —— 下单区止盈止损：勾选 + 两列（触发价 | 预期 gain/loss[%/$]）。
 *
 * 按设计稿排布：止盈触发价 ｜ 预期收益（ROE% 或 USD），止损触发价 ｜ 预期亏损。
 * 触发价 ⇄ gain/loss 双向换算（HL：«%»=价格变动×杠杆 ROE、«$»=绝对 PnL）、入场参考价、
 * 开关与单位偏好全归 ticket（`editTpslLeg` / `setTpslUnit` / `toggleAttachedTpsl`，SIGLA-968）；
 * 本组件只发 intent + 渲染。本段在 reduceOnly 下**照常渲染**（对齐 HL 官方：两个勾选框恒可见）；
 * 勾上本段的 TP/SL 会自动取消「只减仓」——互斥由 ticket reducer 施加。
 *
 * 触发价/gain/loss 会随 limit/market 父单以 `normalTpsl` OCO 子单提交。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { useOrderTicketSelection, type TpslAmountUnit, type TpslKind } from "@sigla/perps";
import { FIELD_SUFFIX_TRIGGER_CLASS } from "@sigla/uikit/lib/field-shell";
import { rejectEdit, type NumberInputRejection } from "@sigla/uikit/lib/number-input";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent, FlatNumberField } from "@sigla/uikit/ui/flat";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

export interface TpslSectionProps {
  /** 止盈腿的错误（腿级 + 区块级：没填 / 数量太小 …不指认腿，落第一条腿）。 */
  readonly tpError?: string | undefined;
  /** 止损腿的错误。 */
  readonly slError?: string | undefined;
}

const UNITS: readonly TpslAmountUnit[] = ["$", "%"];

/** %/$ 单位下拉，复用 uikit DropdownMenu（同 OptionsRow 的 TIF 风格）。 */
function UnitDropdown({
  unit,
  onPick,
  testid,
}: {
  unit: TpslAmountUnit;
  onPick: (u: TpslAmountUnit) => void;
  testid: string;
}): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger data-testid={testid} className={FIELD_SUFFIX_TRIGGER_CLASS}>
        {unit} {"▾"}
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent align="end" className="min-w-(--radix-dropdown-menu-trigger-width)">
        {UNITS.map((u) => (
          <DropdownMenuItem
            key={u}
            data-testid={u === "%" ? "tpsl-unit-percent" : "tpsl-unit-usd"}
            onSelect={() => {
              onPick(u);
            }}
          >
            {u}
          </DropdownMenuItem>
        ))}
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}

export function TpslSection({ tpError, slError }: TpslSectionProps): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  // 区块级问题聚焦第一条腿：TP 触发价同时登记区块级与腿级两个字段。
  const tpRef = useOrderFieldFocusRef(["attachedTpsl", "attachedTp"]);
  const slRef = useOrderFieldFocusRef("attachedSl");
  const { tpsl, size } = useOrderTicketSelection(ticket, (view) => ({
    tpsl: view.fields.tpsl,
    size: view.fields.size,
  }));

  // «$» 是绝对 USD PnL，需仓位数量才能换算；未填数量时禁用收益/亏损框并提示，避免「切到 $ 不动」的困惑。
  const sizeReady = new BigNumber(size).gt(0);
  const usdNoSize = tpsl.amountUnit === "$" && !sizeReady;

  // ── 编辑触发价 / gain/loss / 单位只发 intent；对端回填与换算归 ticket ──
  const onPrice = (kind: TpslKind, v: string): void | NumberInputRejection =>
    ticket.dispatch({ type: "editTpslLeg", kind, field: "price", value: v }).status === "accepted"
      ? undefined
      : rejectEdit();

  const onAmount = (kind: TpslKind, v: string): void | NumberInputRejection =>
    ticket.dispatch({ type: "editTpslLeg", kind, field: "amount", value: v }).status === "accepted"
      ? undefined
      : rejectEdit();

  const onUnit = (unit: TpslAmountUnit): void => {
    ticket.dispatch({ type: "setTpslUnit", unit });
  };

  return (
    <div className="flex flex-col gap-2">
      <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
        <Checkbox
          data-testid="tpsl-checkbox"
          checked={tpsl.enabled}
          onCheckedChange={(c) => {
            ticket.dispatch({ type: "toggleAttachedTpsl", enabled: c === true });
          }}
        />
        <span>
          <Trans>Take Profit / Stop Loss</Trans>
        </span>
      </label>

      {/* 稿 Trade.dc.html:594-608：两列行内标签井（触发价 5fr ｜ 收益/亏损 6fr） */}
      {tpsl.enabled && (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-2">
            <FlatNumberField
              parse="strict-decimal"
              layout="inline"
              size="md"
              label={t`TP Price`}
              placeholder="0.00"
              testid="tp-trigger-input"
              inputRef={tpRef}
              value={tpsl.tpTriggerPrice}
              clearable={false}
              error={tpError}
              onChange={(v) => onPrice("tp", v)}
            />
            <FlatNumberField
              parse="strict-decimal"
              layout="inline"
              size="md"
              label={t`Gain`}
              placeholder={usdNoSize ? t`Enter size first` : "0.00"}
              disabled={usdNoSize}
              testid="tp-gain-input"
              value={tpsl.tpGain}
              clearable={false}
              allowNegative
              onChange={(v) => onAmount("tp", v)}
              suffix={
                <UnitDropdown
                  unit={tpsl.amountUnit}
                  testid="tp-gain-unit"
                  onPick={(u) => {
                    onUnit(u);
                  }}
                />
              }
            />
          </div>

          <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-2">
            <FlatNumberField
              parse="strict-decimal"
              layout="inline"
              size="md"
              label={t`SL Price`}
              placeholder="0.00"
              testid="sl-trigger-input"
              inputRef={slRef}
              value={tpsl.slTriggerPrice}
              clearable={false}
              error={slError}
              onChange={(v) => onPrice("sl", v)}
            />
            <FlatNumberField
              parse="strict-decimal"
              layout="inline"
              size="md"
              label={t`Loss`}
              placeholder={usdNoSize ? t`Enter size first` : "0.00"}
              disabled={usdNoSize}
              testid="sl-loss-input"
              value={tpsl.slLoss}
              clearable={false}
              allowNegative
              onChange={(v) => onAmount("sl", v)}
              suffix={
                <UnitDropdown
                  unit={tpsl.amountUnit}
                  testid="sl-loss-unit"
                  onPick={(u) => {
                    onUnit(u);
                  }}
                />
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
