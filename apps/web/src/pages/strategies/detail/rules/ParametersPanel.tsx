// 右栏「参数」（SIG-210）：阈值、长度、动作数值都是参数，这里一处调齐，改的是全局默认值（用到它的地方一起变）。没人用的参数可以删；
// 起草时就有的参数删掉后，沿用旧运行配置（带这个参数标题）的回测会失败，删前确认。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Trash2 } from "lucide-react";

import type { ParameterView, RuleEditorAction } from "@sigla/strategy";
import { Button } from "@sigla/uikit/ui/button";

import { NumberInputField } from "./EditorFields";

function parameterHint(
  i18n: ReturnType<typeof useLingui>["i18n"],
  parameter: ParameterView,
): string {
  const { min, max, uses } = parameter;
  const range =
    min !== null && max !== null
      ? i18n._(msg({ message: `Allowed ${ph({ min })}–${ph({ max })}` }))
      : min !== null
        ? i18n._(msg({ message: `At least ${ph({ min })}` }))
        : max !== null
          ? i18n._(msg({ message: `At most ${ph({ max })}` }))
          : null;
  const used =
    uses === 0
      ? i18n._(msg`Not used`)
      : uses === 1
        ? i18n._(msg`Used once`)
        : i18n._(msg({ message: `Used ${ph({ uses })} times` }));
  return range === null ? used : `${range} · ${used}`;
}

export function ParametersPanel({
  parameters,
  errorOf,
  dispatch,
}: {
  readonly parameters: readonly ParameterView[];
  /** 挂在这个参数上的问题（人话）；没有为 null。 */
  readonly errorOf: (parameterId: string) => string | null;
  readonly dispatch: (action: RuleEditorAction) => void;
}) {
  const { t, i18n } = useLingui();
  if (parameters.length === 0) {
    return <span className="text-muted-foreground text-body">{t`No parameters yet`}</span>;
  }
  const remove = (parameter: ParameterView) => {
    if (
      parameter.removeConsequence === "breaks_existing_run_configs" &&
      !window.confirm(
        i18n._(
          msg({
            message: `Remove ${ph({ title: parameter.title })}? Backtests that reuse an older setup with this parameter will need a new setup.`,
          }),
        ),
      )
    ) {
      return;
    }
    dispatch({ type: "removeParameter", parameterId: parameter.id });
  };
  return (
    <div className="flex flex-col gap-4" data-testid="rule-parameters">
      {parameters.map((parameter) => (
        <div key={parameter.id} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <NumberInputField
              label={parameter.title}
              value={parameter.text}
              hint={parameterHint(i18n, parameter)}
              error={errorOf(parameter.id)}
              onChange={(text) =>
                dispatch({ type: "setParameter", parameterId: parameter.id, text })
              }
              testId="rule-parameter-input"
            />
          </div>
          {parameter.removable ? (
            <Button
              variant="ghost"
              size="regular"
              iconOnly
              className="mb-6"
              aria-label={i18n._(msg({ message: `Remove ${ph({ title: parameter.title })}` }))}
              title={t`Remove`}
              onClick={() => remove(parameter)}
              data-testid="rule-parameter-remove"
            >
              <Trash2 aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
