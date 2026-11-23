// Routine「允许自动下单」+ 预算（SIGLA-1835，ADR-0218 §5）：开关 + 预算输入；编辑已开的 Routine 时显示已用 / 预算。
// 开了也只在所有者档位是「闸内自动」、该 venue 授权在效、Run 没读过第三方文本时才自动下单——其余照样进确认卡。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { RoutineAutoTradeView } from "@sigla/routines";
import { withThousands } from "@sigla/shared-kernel";
import type { AutoTradeDraft } from "@sigla/trade-execution";
import {
  autoTradeBudgetError,
  ROUTINE_AUTO_TRADE_BUDGET_BOUNDS,
} from "@sigla/trade-execution/shell";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { Switch } from "@sigla/uikit/ui/switch";

export function AutoTradeFields({
  draft,
  current,
  webhook = false,
  unavailable = false,
  onChange,
}: {
  readonly draft: AutoTradeDraft;
  /** 编辑已开的 Routine：服务端现值（已用 / 预算）。 */
  readonly current: RoutineAutoTradeView | null;
  /** webhook Routine（ADR-0305 §6）：明示「持有地址的人可以在预算内让它下单」；web 上只能关、调低。 */
  readonly webhook?: boolean;
  /** 执行环境此刻读不到授权（SIG-47）：不知道开没开，开关禁用、只提示稍后再看。 */
  readonly unavailable?: boolean;
  readonly onChange: (draft: AutoTradeDraft) => void;
}) {
  const { t, i18n } = useLingui();
  const error = autoTradeBudgetError(draft);
  // 刚打开开关、还没输入时不报错，只禁用提交
  const showError = error !== null && draft.budget.trim() !== "";
  const min = withThousands(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.min);
  const max = withThousands(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.max);
  const spent = current === null ? null : withThousands(current.spentUsd);
  const budget = current === null ? null : withThousands(current.budgetUsd);

  return (
    <div data-testid="routine-auto-trade" className="flex flex-col gap-4">
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="routine-auto-trade-toggle">{t`Allow automatic orders`}</FieldLabel>
          <FieldDescription>
            {t`Only when bot trading is set to Auto within limits. Otherwise each order waits for your confirmation.`}
          </FieldDescription>
          {unavailable && (
            <FieldDescription data-testid="routine-auto-trade-unavailable" className="text-warning">
              {t`Couldn’t load the automatic order setting right now. Try again later.`}
            </FieldDescription>
          )}
          {webhook && (
            <FieldDescription
              data-testid="routine-auto-trade-webhook-warning"
              className="text-warning"
            >
              {t`Anyone with this routine’s address can make it place orders within the budget. Here you can only turn it off or lower the budget; turn it on or raise it in the Sigla app on your phone.`}
            </FieldDescription>
          )}
        </FieldContent>
        <Switch
          id="routine-auto-trade-toggle"
          data-testid="routine-auto-trade-toggle"
          checked={draft.enabled}
          disabled={unavailable}
          onCheckedChange={(enabled) => onChange({ ...draft, enabled })}
        />
      </Field>
      {draft.enabled && (
        <Field data-invalid={showError}>
          <FieldLabel htmlFor="routine-auto-trade-budget">{t`Budget`}</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="routine-auto-trade-budget"
              data-testid="routine-auto-trade-budget"
              inputMode="decimal"
              aria-invalid={showError}
              value={draft.budget}
              onChange={(event) => onChange({ ...draft, budget: event.target.value })}
            />
            <InputGroupAddon align="inline-end">{"USD"}</InputGroupAddon>
          </InputGroup>
          <FieldDescription>
            {t`Total for this routine’s automatic orders. When it runs out, its orders wait for your confirmation. Changing it starts a new count.`}
          </FieldDescription>
          {spent !== null && budget !== null && (
            <FieldDescription data-testid="routine-auto-trade-usage">
              {current?.exhausted
                ? i18n._(msg({ message: `Used $${ph({ spent })} of $${ph({ budget })} · used up` }))
                : i18n._(msg({ message: `Used $${ph({ spent })} of $${ph({ budget })}` }))}
            </FieldDescription>
          )}
          {showError && (
            <FieldError data-testid="routine-auto-trade-error">
              {error === "invalid"
                ? t`Enter an amount in USD.`
                : i18n._(msg({ message: `Enter between $${ph({ min })} and $${ph({ max })}.` }))}
            </FieldError>
          )}
        </Field>
      )}
    </div>
  );
}
