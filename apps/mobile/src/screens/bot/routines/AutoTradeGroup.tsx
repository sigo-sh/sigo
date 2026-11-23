// Routine「允许自动下单」+ 预算（SIGLA-1835，ADR-0218 §5）：开关行 + 预算输入；编辑已开的 Routine 时页脚带已用 / 预算。
// 开了也只在所有者档位是「限额内自动下单」、授权在效、Run 没读过第三方文本时才自动下单——其余照样进确认卡。
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { RoutineAutoTradeView } from "@sigla/routines";
import { withThousands } from "@sigla/shared-kernel";
import type { AutoTradeDraft } from "@sigla/trade-execution";
import {
  autoTradeBudgetError,
  ROUTINE_AUTO_TRADE_BUDGET_BOUNDS,
} from "@sigla/trade-execution/shell";

import { Field, FieldError, SettingsGroup, SettingsRow, Toggle } from "../../../ui";

export function AutoTradeGroup({
  draft,
  current,
  webhook = false,
  unavailable = false,
  onChange,
}: {
  draft: AutoTradeDraft;
  /** 编辑已开的 Routine：服务端现值（已用 / 预算）。 */
  current: RoutineAutoTradeView | null;
  /** webhook Routine（ADR-0305 §6）：明示「持有地址的人可以在预算内让它下单」（打开 / 调高只在手机上）。 */
  webhook?: boolean;
  /** 执行环境此刻读不到授权（SIG-47）：不知道开没开，开关禁用、页脚只提示稍后再看。 */
  unavailable?: boolean;
  onChange: (draft: AutoTradeDraft) => void;
}) {
  const { t, i18n } = useLingui();
  const error = autoTradeBudgetError(draft);
  // 刚打开开关、还没输入时不报错，只禁用提交
  const showError = error !== null && draft.budget.trim() !== "";
  const min = withThousands(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.min);
  const max = withThousands(ROUTINE_AUTO_TRADE_BUDGET_BOUNDS.max);
  const spent = current === null ? null : withThousands(current.spentUsd);
  const budget = current === null ? null : withThousands(current.budgetUsd);
  const usage =
    spent === null || budget === null
      ? null
      : current?.exhausted
        ? i18n._(msg({ message: `Used $${ph({ spent })} of $${ph({ budget })} · used up` }))
        : i18n._(msg({ message: `Used $${ph({ spent })} of $${ph({ budget })}` }));
  const webhookWarning = webhook
    ? t`Anyone with this routine’s address can make it place orders within the budget.`
    : null;
  const footer = unavailable
    ? t`Couldn’t load the automatic order setting right now. Try again later.`
    : draft.enabled
      ? [
          webhookWarning,
          t`Total for this routine’s automatic orders. When it runs out, its orders wait for your confirmation. Changing it starts a new count.`,
          usage,
        ]
          .filter((line) => line !== null)
          .join("\n")
      : [
          t`Only when bot trading is set to Auto-place within limits. Otherwise each order waits for your confirmation.`,
          webhookWarning,
        ]
          .filter((line) => line !== null)
          .join("\n");

  return (
    <SettingsGroup footer={footer}>
      <SettingsRow
        testID="bot-routine-form-auto-trade"
        label={t`Allow automatic orders`}
        control={
          <Toggle
            testID="bot-routine-form-auto-trade-toggle"
            on={draft.enabled}
            disabled={unavailable}
            accessibilityLabel={t`Allow automatic orders`}
            onChange={(enabled) => onChange({ ...draft, enabled })}
          />
        }
      />
      {draft.enabled && (
        <View className="gap-3 py-3">
          <Field
            testID="bot-routine-form-auto-trade-budget"
            label={t`Budget`}
            unit="USD"
            inputMode="decimal"
            value={draft.budget}
            onChangeText={(budget) => onChange({ ...draft, budget })}
          />
          {showError && (
            <FieldError testID="bot-routine-form-auto-trade-error">
              {error === "invalid"
                ? t`Enter an amount in USD.`
                : i18n._(msg({ message: `Enter between $${ph({ min })} and $${ph({ max })}.` }))}
            </FieldError>
          )}
        </View>
      )}
    </SettingsGroup>
  );
}
